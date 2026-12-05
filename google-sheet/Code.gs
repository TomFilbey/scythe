/**
 * Iron Almanac · a Scythe game-night tracker: Google Sheet connector
 *
 * Paste this whole file into the sheet's Apps Script editor (Extensions → Apps Script), set a
 * PASSPHRASE under Project Settings → Script properties, then Deploy → New deployment → Web app
 * (Execute as: Me, Who has access: Anyone). Full steps are in the README ("Google Sheet layout").
 *
 * The sheet itself stays private: the website never opens it, it only talks to this script.
 *   - Reading games is open to anyone with the script link (the stats page is public anyway).
 *     Set the script property PRIVATE_READS to true to require the passphrase for reads as well.
 *   - Saving games always requires the passphrase.
 *
 * Two tabs, which you can also edit by hand (columns are found by their header, so they can be moved):
 *   Games:   one row per game (Game, Date, Round, Ender, Ended on turn of, Expansions, Structure bonus,
 *            Airship tiles, Resolution, Fenris modules, Automa, Live, Partial record, Notes, ID, Minutes).
 *            "Ended on turn of" is blank unless the 6th star went down on someone else's turn.
 *   Results: one row per player (Game, Seat, Player, Faction, Mat, Coins, Stars, Popularity, Power,
 *            Star coins, Territory coins, Resource coins, Bonus coins, Hand coins, Star categories,
 *            Combat wins, Star log, Place, Bot). Seat 1 is the first player; rows are sorted by Game
 *            and Seat when read, so moving rows around doesn't change the turn order.
 *
 * Cell formats: lists are comma-separated ("ifa, wg"); airship tiles are "aggressive, passive";
 * the star log is "round category" pairs separated by "; " ("6 upgrades; 9 power"); Automa, Live and
 * Bot are TRUE or blank (yes, 1 and ✓ also read as true).
 */

var GAMES_TAB = "Games";
var RESULTS_TAB = "Results";
var GAME_COLS = ["Game", "Date", "Round", "Ender", "Ended on turn of", "Expansions", "Structure bonus", "Airship tiles", "Resolution",
                 "Fenris modules", "Automa", "Live", "Partial record", "Notes", "ID", "Minutes"];
var RESULT_COLS = ["Game", "Seat", "Player", "Faction", "Mat", "Coins", "Stars", "Popularity", "Power",
                   "Star coins", "Territory coins", "Resource coins", "Bonus coins", "Hand coins",
                   "Star categories", "Combat wins", "Star log", "Place", "Bot"];
var FACTIONS = ["Albion", "Crimea", "Fenris", "Nordic", "Polania", "Rusviet", "Saxony", "Togawa", "Vesna"];
var MATS = ["Industrial", "Engineering", "Innovative", "Patriotic", "Militant", "Mechanical", "Agricultural"];
var MAT_NUMS = { "1": "Industrial", "2": "Engineering", "2a": "Innovative", "3": "Patriotic", "3a": "Militant", "4": "Mechanical", "5": "Agricultural" };
var EXPANSIONS = { ifa: "invaders from afar", wg: "the wind gambit", rof: "the rise of fenris", mod: "modular board", enc: "encounters" };
var BONUS_TILES = ["tunnels", "lakes", "encounters", "tunnelsStr", "row", "farms"];
// how partial games read in the sheet
var PARTIAL_LABELS = { winnerOnly: "only the winner's coins", unknownOrder: "finishing order unknown" };
var MAX_GAMES = 2000, MAX_TEXT = 500, MAX_NAME = 100, MAX_PLAYERS = 7;

// Opening the link in a browser just says hello.
function doGet() {
  return reply_({ ok: true, app: "iron-almanac", message: "The Iron Almanac (Scythe) sheet connector is running. Use it from the website." });
}

// The website sends every request as a POST with a plain-text JSON body: { action, key, ... }.
function doPost(e) {
  var req;
  try { req = JSON.parse((e && e.postData && e.postData.contents) || ""); }
  catch (err) { return reply_({ ok: false, error: "bad-request", message: "The request wasn't valid JSON." }); }
  if (!req || typeof req !== "object") return reply_({ ok: false, error: "bad-request", message: "The request wasn't a JSON object." });

  var props = PropertiesService.getScriptProperties();
  var pass = props.getProperty("PASSPHRASE");
  if (!pass) return reply_({ ok: false, error: "setup", message: "The script has no PASSPHRASE yet. Add one under Project Settings → Script properties." });

  var action = String(req.action || "");
  var privateReads = String(props.getProperty("PRIVATE_READS") || "").toLowerCase() === "true";
  var needsKey = action !== "read" || privateReads;
  if (needsKey && String(req.key || "") !== pass) return reply_({ ok: false, error: "passphrase", message: "That passphrase isn't right." });

  try {
    if (action === "read") return reply_(withOk_(readGames_()));
    if (action === "check") return reply_({ ok: true, message: "Passphrase accepted." });
    if (action === "write") return reply_(writeGames_(req));
    return reply_({ ok: false, error: "bad-request", message: "Unknown action \"" + action + "\"." });
  } catch (err) {
    return reply_({ ok: false, error: "server", message: String(err && err.message || err) });
  }
}

// ---------- reading ----------
// Returns { games, version, warnings }. Games come back in the README's JSON shape, without "n"
// (the page numbers them by date), in Game-number order, each game's results in Seat order.
function readGames_() {
  var warnings = [];
  var gRows = tabRows_(GAMES_TAB), rRows = tabRows_(RESULTS_TAB);
  var byNum = {}, order = [];
  gRows.forEach(function (row, i) {
    var L = "Games row " + (i + 2) + ": ";
    var n = toInt_(row["game"]);
    if (n === null) { if (hasAny_(row)) warnings.push(L + "no game number, skipped."); return; }
    if (byNum[n]) { warnings.push(L + "game " + n + " is listed twice, skipped."); return; }
    var g = {};
    var id = textOf_(row["id"]); if (id) g.id = id;
    var date = dateOf_(row["date"]); if (date) g.date = date;
    var round = toInt_(row["round"]); if (round !== null) g.round = round;
    var minutes = toInt_(row["minutes"]); if (minutes !== null && minutes > 0) g.minutes = minutes;
    var ender = textOf_(row["ender"]); if (ender) g.ender = ender;
    var endTurn = textOf_(row["ended on turn of"]); if (endTurn && endTurn !== ender) g.endTurn = endTurn;
    g.exp = expansionsOf_(row["expansions"], L, warnings);
    var bonus = bonusOf_(row["structure bonus"]);
    if (bonus) g.bonus = bonus;
    else if (textOf_(row["structure bonus"])) warnings.push(L + "unknown structure bonus \"" + textOf_(row["structure bonus"]) + "\", left out.");
    var air = textOf_(row["airship tiles"]), res = textOf_(row["resolution"]);
    if (air || res) {
      g.wind = {};
      if (air) { var a = splitList_(air); g.wind.airship = [a[0] || "", a.slice(1).join(", ")]; }
      if (res) g.wind.res = res;
    }
    var fenris = splitList_(row["fenris modules"]); if (fenris.length) g.fenris = fenris;
    if (boolOf_(row["automa"])) g.automa = true;
    if (boolOf_(row["live"])) g.live = true;
    var partial = partialCode_(row["partial record"]);
    if (partial) g.partial = partial;
    else if (textOf_(row["partial record"])) warnings.push(L + "unknown partial record \"" + textOf_(row["partial record"]) + "\", left out.");
    var note = textOf_(row["notes"]); if (note) g.note = note;
    g.results = [];
    byNum[n] = { game: g, rows: [] }; order.push(n);
  });
  rRows.forEach(function (row, i) {
    var L = "Results row " + (i + 2) + ": ";
    var n = toInt_(row["game"]);
    if (n === null) { if (hasAny_(row)) warnings.push(L + "no game number, skipped."); return; }
    var name = textOf_(row["player"]);
    if (!name) { warnings.push(L + "no player name, skipped."); return; }
    if (!byNum[n]) { byNum[n] = { game: { exp: [], results: [] }, rows: [] }; order.push(n); }
    var r = { name: name };
    r.faction = nameOf_(row["faction"], FACTIONS, null);
    if (!r.faction && textOf_(row["faction"])) warnings.push(L + "unknown faction \"" + textOf_(row["faction"]) + "\".");
    r.mat = nameOf_(row["mat"], MATS, MAT_NUMS);
    if (!r.mat && textOf_(row["mat"])) warnings.push(L + "unknown mat \"" + textOf_(row["mat"]) + "\".");
    r.coins = toInt_(row["coins"]);
    r.stars = toInt_(row["stars"]);
    var pop = toInt_(row["popularity"]); if (pop !== null) r.pop = pop;
    var power = toInt_(row["power"]); if (power !== null) r.power = power;
    var parts = [toInt_(row["star coins"]), toInt_(row["territory coins"]), toInt_(row["resource coins"]),
                 toInt_(row["bonus coins"]), toInt_(row["hand coins"])];
    if (parts.some(function (p) { return p !== null; }))
      r.coinsFrom = { stars: parts[0] || 0, terr: parts[1] || 0, res: parts[2] || 0, bonus: parts[3] || 0, hand: parts[4] || 0 };
    var cats = splitList_(row["star categories"]).map(function (c) { return c.toLowerCase(); });
    if (cats.length) r.cats = cats;
    var combat = toInt_(row["combat wins"]); if (combat !== null) r.combat = combat;
    var log = starLogOf_(row["star log"], L, warnings); if (log.length) r.starLog = log;
    var place = toInt_(row["place"]); if (place !== null) r.place = place;
    if (boolOf_(row["bot"])) r.bot = true;
    byNum[n].rows.push({ seat: toInt_(row["seat"]), at: i, r: r });
  });
  order.sort(function (a, b) { return a - b; });
  var games = [];
  order.forEach(function (n) {
    var entry = byNum[n];
    if (!entry.rows.length) { warnings.push("Game " + n + " has no players on the Results tab, skipped."); return; }
    // turn order is Seat; rows without a seat go last, in the order they appear
    entry.rows.sort(function (a, b) {
      var sa = a.seat === null ? Infinity : a.seat, sb = b.seat === null ? Infinity : b.seat;
      return sa !== sb ? sa - sb : a.at - b.at;
    });
    entry.game.results = entry.rows.map(function (x) { return x.r; });
    games.push(entry.game);
  });
  return { games: games, version: versionOf_(games), warnings: warnings };
}

// ---------- writing ----------
// Replaces both tabs with the games sent. "baseVersion" is the version the page loaded; if the sheet
// has changed since (someone else saved, or it was edited by hand), the write is refused unless "force".
function writeGames_(req) {
  var games = req.games;
  var problem = checkGames_(games);
  if (problem) return { ok: false, error: "invalid", message: problem };
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    var current = readGames_();
    if (!req.force && String(req.baseVersion || "") !== current.version)
      return { ok: false, error: "conflict", message: "The sheet changed since this page loaded (someone else saved, or it was edited by hand).", version: current.version };
    var gOut = [], rOut = [];
    games.forEach(function (g, i) {
      var n = i + 1, w = g.wind || {};
      gOut.push([n, txt_(g.date), num_(g.round), txt_(g.ender), g.endTurn && g.endTurn !== g.ender ? txt_(g.endTurn) : "", txt_((g.exp || []).join(", ")), txt_(g.bonus),
                 txt_(w.airship ? w.airship.join(", ") : ""), txt_(w.res), txt_((g.fenris || []).join(", ")),
                 g.automa ? true : "", g.live ? true : "", g.partial ? PARTIAL_LABELS[g.partial] : "",
                 txt_(g.note), txt_(g.id), num_(g.minutes)]);
      g.results.forEach(function (r, s) {
        var cf = r.coinsFrom;
        rOut.push([n, s + 1, txt_(r.name), r.faction || "", r.mat || "", num_(r.coins), num_(r.stars),
                   num_(r.pop), num_(r.power),
                   cf ? num_(cf.stars) : "", cf ? num_(cf.terr) : "", cf ? num_(cf.res) : "",
                   cf ? num_(cf.bonus) : "", cf ? num_(cf.hand) : "",
                   txt_((r.cats || []).join(", ")), num_(r.combat),
                   txt_((r.starLog || []).map(function (e) { return e[0] + " " + e[1]; }).join("; ")),
                   num_(r.place), r.bot ? true : ""]);
      });
    });
    putTab_(GAMES_TAB, GAME_COLS, gOut);
    putTab_(RESULTS_TAB, RESULT_COLS, rOut);
    SpreadsheetApp.flush();
    var after = readGames_();
    return { ok: true, version: after.version, games: after.games.length };
  } finally {
    lock.releaseLock();
  }
}

// Structural checks only (types, sizes, known names), so a bad page can't write junk. The game rules
// (stars, coin sums, tiers) are checked by the page and tools/check.mjs.
function checkGames_(games) {
  if (!Array.isArray(games)) return "Expected a list of games.";
  if (games.length > MAX_GAMES) return "Too many games.";
  for (var i = 0; i < games.length; i++) {
    var g = games[i], L = "Game " + (i + 1) + ": ";
    if (!g || typeof g !== "object" || Array.isArray(g)) return L + "isn't a game.";
    if (!Array.isArray(g.results) || !g.results.length) return L + "has no players.";
    if (g.results.length > MAX_PLAYERS) return L + "has too many players.";
    if (g.partial != null && !PARTIAL_LABELS.hasOwnProperty(g.partial)) return L + "unknown partial value.";
    if (!isIntOrNull_(g.round)) return L + "the round isn't a whole number.";
    if (!isIntOrNull_(g.minutes)) return L + "the game length isn't a whole number of minutes.";
    if (g.bonus != null && BONUS_TILES.indexOf(g.bonus) < 0) return L + "unknown structure bonus.";
    if (g.exp != null && !isTextList_(g.exp, 20)) return L + "the expansions aren't a list of codes.";
    if (g.fenris != null && !isTextList_(g.fenris, MAX_TEXT)) return L + "the Fenris modules aren't a list of names.";
    if (g.wind != null) {
      if (typeof g.wind !== "object" || Array.isArray(g.wind)) return L + "the Wind Gambit tiles aren't valid.";
      if (g.wind.airship != null && (!isTextList_(g.wind.airship, MAX_TEXT) || g.wind.airship.length > 2)) return L + "the airship tiles aren't two names.";
      if (g.wind.res != null && (typeof g.wind.res !== "string" || g.wind.res.length > MAX_TEXT)) return L + "the resolution tile isn't a name.";
    }
    if (!isBoolOrNull_(g.automa) || !isBoolOrNull_(g.live)) return L + "Automa and Live must be true or false.";
    var texts = [g.date, g.note, g.id, g.ender, g.endTurn];
    for (var t = 0; t < texts.length; t++) if (texts[t] != null && (typeof texts[t] !== "string" || texts[t].length > MAX_TEXT)) return L + "a text value is too long or not text.";
    for (var j = 0; j < g.results.length; j++) {
      var r = g.results[j], R = L + "row " + (j + 1) + " ";
      if (!r || typeof r !== "object" || Array.isArray(r)) return R + "isn't a player.";
      if (typeof r.name !== "string" || !r.name.trim() || r.name.length > MAX_NAME) return R + "needs a player name (up to " + MAX_NAME + " characters).";
      R = L + r.name + " ";
      if (r.faction != null && FACTIONS.indexOf(r.faction) < 0) return R + "has an unknown faction.";
      if (r.mat != null && MATS.indexOf(r.mat) < 0) return R + "has an unknown mat.";
      var nums = ["coins", "stars", "pop", "power", "combat", "place"];
      for (var k = 0; k < nums.length; k++) if (!isIntOrNull_(r[nums[k]])) return R + "has an invalid " + nums[k] + " value.";
      if (r.coinsFrom != null) {
        if (typeof r.coinsFrom !== "object" || Array.isArray(r.coinsFrom)) return R + "has an invalid coin breakdown.";
        var parts = ["stars", "terr", "res", "bonus", "hand"];
        for (var p = 0; p < parts.length; p++) if (!isIntOrNull_(r.coinsFrom[parts[p]])) return R + "has an invalid coin breakdown.";
      }
      if (r.cats != null && (!isTextList_(r.cats, 20) || r.cats.length > 20)) return R + "has invalid star categories.";
      if (r.starLog != null) {
        if (!Array.isArray(r.starLog) || r.starLog.length > 20) return R + "has an invalid star log.";
        for (var s = 0; s < r.starLog.length; s++) {
          var e = r.starLog[s];
          if (!Array.isArray(e) || e.length !== 2 || !isIntOrNull_(e[0]) || e[0] === null || typeof e[1] !== "string" || !/^[a-z]{1,20}$/.test(e[1]))
            return R + "has an invalid star log entry.";
        }
      }
      if (!isBoolOrNull_(r.bot)) return R + "has an invalid bot value.";
    }
  }
  return "";
}

// ---------- sheet helpers ----------
function tab_(name) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  return ss.getSheetByName(name) || ss.insertSheet(name);
}
// rows as objects keyed by lower-case header, so columns can be reordered by hand
function tabRows_(name) {
  var values = tab_(name).getDataRange().getValues();
  if (values.length < 2) return [];
  var head = values[0].map(function (h) { return String(h).trim().toLowerCase(); });
  return values.slice(1).map(function (row) {
    var o = {}; head.forEach(function (h, c) { if (h) o[h] = row[c]; }); return o;
  });
}
function putTab_(name, cols, rows) {
  var sh = tab_(name);
  sh.clearContents();
  sh.getRange(1, 1, 1, cols.length).setValues([cols]).setFontWeight("bold");
  if (rows.length) sh.getRange(2, 1, rows.length, cols.length).setValues(rows);
  sh.setFrozenRows(1);
}
// a leading apostrophe keeps text as text (no surprise dates, numbers or formulas)
function txt_(v) { v = v == null ? "" : String(v); return v ? "'" + v : ""; }
function num_(v) { return typeof v === "number" && isFinite(v) ? v : ""; }

// ---------- value helpers ----------
function reply_(obj) { return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON); }
function withOk_(o) { o.ok = true; return o; }
function hasAny_(row) { for (var k in row) if (row[k] !== "" && row[k] !== null && row[k] !== undefined) return true; return false; }
function textOf_(v) {
  if (v instanceof Date) return Utilities.formatDate(v, Session.getScriptTimeZone(), "yyyy-MM-dd");
  return v == null ? "" : String(v).replace(/^'/, "").trim();
}
function dateOf_(v) { return textOf_(v); }   // a Date cell becomes yyyy-MM-dd, typed text is kept as is
function toInt_(v) {
  if (v === "" || v === null || v === undefined || typeof v === "boolean") return null;
  var n = typeof v === "number" ? v : Number(String(v).replace(/^'/, "").trim());
  return isFinite(n) && String(v).replace(/^'/, "").trim() !== "" ? Math.round(n) : null;
}
function boolOf_(v) {
  if (v === true) return true;
  if (typeof v === "number") return v === 1;
  return /^(true|yes|y|1|✓|✔)$/i.test(textOf_(v));
}
function splitList_(v) { return textOf_(v).split(",").map(function (s) { return s.trim(); }).filter(String); }
// canonical name for a faction or mat, matched case-insensitively ("industrial", "Industrial (1)" or "1")
function nameOf_(v, names, nums) {
  var s = textOf_(v).toLowerCase(); if (!s) return null;
  var bare = s.replace(/\s*\(.*\)\s*$/, "");
  for (var i = 0; i < names.length; i++) if (names[i].toLowerCase() === s || names[i].toLowerCase() === bare) return names[i];
  return nums && nums.hasOwnProperty(s) ? nums[s] : null;
}
function expansionsOf_(v, L, warnings) {
  var out = [];
  splitList_(v).forEach(function (s) {
    var k = s.toLowerCase(), code = null;
    for (var c in EXPANSIONS) if (k === c || k === EXPANSIONS[c] || "the " + k === EXPANSIONS[c]) code = c;
    if (!code) warnings.push(L + "unknown expansion \"" + s + "\", left out.");
    else if (out.indexOf(code) < 0) out.push(code);
  });
  return out;
}
function bonusOf_(v) {
  var s = textOf_(v).toLowerCase(); if (!s) return "";
  for (var i = 0; i < BONUS_TILES.length; i++) if (BONUS_TILES[i].toLowerCase() === s) return BONUS_TILES[i];
  return "";
}
// "6 upgrades; 9 power" → [[6,"upgrades"],[9,"power"]]
function starLogOf_(v, L, warnings) {
  var out = [];
  textOf_(v).split(";").forEach(function (part) {
    part = part.trim(); if (!part) return;
    var m = /^(\d+)\s*[:\-–]?\s*([A-Za-z]+)$/.exec(part);
    if (m) out.push([Number(m[1]), m[2].toLowerCase()]);
    else warnings.push(L + "couldn't read star log entry \"" + part + "\", left out.");
  });
  return out;
}
function partialCode_(v) {
  var s = textOf_(v).toLowerCase(); if (!s) return "";
  for (var code in PARTIAL_LABELS) if (s === code.toLowerCase() || s === PARTIAL_LABELS[code]) return code;
  if (s.indexOf("winner") >= 0) return "winnerOnly";
  if (s.indexOf("order") >= 0) return "unknownOrder";
  return "";
}
function isIntOrNull_(v) { return v == null || (typeof v === "number" && isFinite(v) && Math.floor(v) === v); }
function isBoolOrNull_(v) { return v == null || typeof v === "boolean"; }
function isTextList_(a, max) {
  if (!Array.isArray(a)) return false;
  for (var i = 0; i < a.length; i++) if (typeof a[i] !== "string" || a[i].length > max) return false;
  return true;
}
function versionOf_(games) {
  var bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.MD5, JSON.stringify(games));
  return Utilities.base64Encode(bytes);
}
