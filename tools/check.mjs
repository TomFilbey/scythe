// Quick health check for the app. No installs needed, just Node.
//   node tools/check.mjs                checks data/games.json, index.html and the app files
//   node tools/check.mjs games.json     checks a downloaded data file only
//
// It verifies:
//   1. the game data is valid JSON and follows the README "Validation" rules: PROBLEMs block saving
//      (bad names, factions, mats, stars, coin sums...), warnings are allowed (tier rates, star log,
//      the commonly banned combos...); a coin tie without a place is an error
//   2. every inline <script> in index.html compiles, and sw.js compiles
//   3. data/sheet.json holds only a valid script link (or ""), and google-sheet/Code.gs compiles if present
//   4. the manifest is valid and its icons exist
//   5. shared-domain safety: no localStorage.clear(), every literal storage key starts with "sy-",
//      and the service worker only deletes its own "sy-" caches
// Exit code 0 = all good, 1 = problems found.

import { readFileSync, existsSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "..");
const target = process.argv[2];
const problems = [], warnings = [];
const read = (p) => readFileSync(resolve(root, p), "utf8");

// ---- 1. the data ------------------------------------------------------------
const file = resolve(target || resolve(root, "data", "games.json"));
let games = [];
try { games = JSON.parse(readFileSync(file, "utf8")); }
catch (e) { problems.push(`${file} is not valid JSON: ${e.message}`); }
if (!Array.isArray(games)) { problems.push("The game data must be a JSON array of games."); games = []; }

// The README's lists. Labels live in the app; these are the stored codes.
const FACTIONS = ["Albion", "Crimea", "Fenris", "Nordic", "Polania", "Rusviet", "Saxony", "Togawa", "Vesna"];
const MATS = ["Industrial", "Engineering", "Innovative", "Patriotic", "Militant", "Mechanical", "Agricultural"];
const EXPANSIONS = ["ifa", "wg", "rof", "mod", "enc"];
const BONUS_TILES = ["tunnels", "lakes", "encounters", "tunnelsStr", "row", "farms"];
const CATS = ["upgrades", "mechs", "structures", "recruits", "workers", "objective", "combat", "pop", "power"];
const PARTIALS = ["winnerOnly", "unknownOrder"];
const BANNED = [["Rusviet", "Industrial"], ["Crimea", "Patriotic"]];   // suggested bans from Invaders from Afar
// coins per star / territory / resource pair, by popularity tier (0–6, 7–12, 13–18)
const tierRates = (pop) => (pop <= 6 ? [3, 2, 1] : pop <= 12 ? [4, 3, 2] : [5, 4, 3]);
const isInt = (v) => Number.isInteger(v);
const inRange = (v, lo, hi) => isInt(v) && v >= lo && v <= hi;
const isText = (v, max) => typeof v === "string" && v.length <= max;

function checkGame(g, i, err, warn) {
  const L = `Game ${i + 1}${g && g.date ? ` (${g.date})` : ""}: `;
  const E = (m) => err.push(L + m), W = (m) => warn.push(L + m);
  if (!g || typeof g !== "object" || Array.isArray(g)) return E("isn't a game object.");
  const res = Array.isArray(g.results) ? g.results : null;
  if (!res || !res.length) return E("has no results.");
  if (res.length > 7) E(`has ${res.length} players (at most 7).`);
  const partial = g.partial;
  if (partial != null && !PARTIALS.includes(partial)) E(`unknown partial value "${partial}".`);
  if (res.length < 2 && !g.automa && !partial) W("has only one player (and isn't an Automa or partial game).");

  // game fields
  if (g.n != null && g.n !== i + 1) W(`n is ${g.n} but the game is number ${i + 1} in the file.`);
  if (g.id != null && !isText(g.id, 100)) E("id must be text.");
  if (!g.date) E("has no date.");
  else if (typeof g.date !== "string") E("date must be text.");
  else if (!/^\d{4}-\d{2}-\d{2}$/.test(g.date) || isNaN(Date.parse(g.date + "T00:00:00Z")) || new Date(g.date + "T00:00:00Z").toISOString().slice(0, 10) !== g.date)
    W(`date "${g.date}" isn't YYYY-MM-DD.`);
  if (g.round != null && !inRange(g.round, 1, 60)) E(`round ${JSON.stringify(g.round)} isn't a whole number 1–60.`);
  if (!Array.isArray(g.exp)) E('exp must be a list (use [] for none).');
  else g.exp.forEach((x) => { if (!EXPANSIONS.includes(x)) E(`unknown expansion "${x}".`); });
  if (g.bonus != null && !BONUS_TILES.includes(g.bonus)) E(`unknown structure bonus "${g.bonus}".`);
  if (g.wind != null) {
    const w = g.wind;
    if (typeof w !== "object" || Array.isArray(w)) E("wind must be {airship:[aggressive, passive], res}.");
    else {
      if (w.airship != null && (!Array.isArray(w.airship) || w.airship.length !== 2 || !w.airship.every((a) => isText(a, 500)))) E("wind.airship must be two tile names.");
      if (w.res != null && !isText(w.res, 500)) E("wind.res must be a tile name.");
    }
  }
  if (g.fenris != null && (!Array.isArray(g.fenris) || !g.fenris.every((x) => isText(x, 500)))) E("fenris must be a list of module names.");
  if (g.minutes != null && !(Number.isInteger(g.minutes) && g.minutes >= 1 && g.minutes <= 1440)) E("minutes must be a whole number from 1 to 1440 (the game's length).");
  for (const k of ["automa", "live", "sample"]) if (g[k] != null && typeof g[k] !== "boolean") E(`${k} must be true or false.`);
  if (g.note != null && !isText(g.note, 500)) E("note must be text of at most 500 characters.");

  // players
  const names = res.map((r) => r && r.name);
  const seen = { name: new Set(), faction: new Set(), mat: new Set() };
  res.forEach((r, j) => {
    const R = (r && r.name ? r.name : `row ${j + 1}`) + " ";
    const RE = (m) => E(R + m), RW = (m) => W(R + m);
    if (!r || typeof r !== "object") return E(`row ${j + 1} isn't a result.`);
    if (!r.name || typeof r.name !== "string" || !r.name.trim()) RE("has no name.");
    else if (r.name.length > 100) RE("has a name longer than 100 characters.");
    else if (seen.name.has(r.name)) RE("is listed twice.");
    seen.name.add(r.name);
    for (const [k, list] of [["faction", FACTIONS], ["mat", MATS]]) {
      const v = r[k];
      if (v == null || v === "") RE(`has no ${k}.`);
      else if (!list.includes(v)) RE(`has an unknown ${k} "${v}".`);
      else if (seen[k].has(v)) RE(`uses the ${k} ${v}, which someone else in this game uses too.`);
      else seen[k].add(v);
    }
    if (r.coins === null || r.coins === undefined) { if (!partial) RE("has no coins (only partial games may leave them out)."); }
    else if (!isInt(r.coins) || r.coins < 0) RE(`coins ${JSON.stringify(r.coins)} must be a whole number ≥ 0.`);
    if (r.stars === null || r.stars === undefined) { if (!partial) RE("has no stars (only partial games may leave them out)."); }
    else if (!inRange(r.stars, 0, 6)) RE(`stars ${JSON.stringify(r.stars)} must be 0–6.`);
    if (r.pop != null && !inRange(r.pop, 0, 18)) RE(`popularity ${JSON.stringify(r.pop)} must be 0–18.`);
    if (r.power != null && !inRange(r.power, 0, 16)) RE(`power ${JSON.stringify(r.power)} must be 0–16.`);
    if (r.combat != null && !(isInt(r.combat) && r.combat >= 0)) RE("combat wins must be a whole number ≥ 0.");
    if (r.place != null && !inRange(r.place, 1, 7)) RE("place must be a whole number 1–7.");
    if (r.bot != null && typeof r.bot !== "boolean") RE("bot must be true or false.");
    if (r.bot && !g.automa) RE("is an Automa bot, but the game isn't marked automa:true.");

    // coin breakdown
    const cf = r.coinsFrom;
    if (cf != null) {
      const parts = ["stars", "terr", "res", "bonus", "hand"];
      if (typeof cf !== "object" || !parts.every((k) => isInt(cf[k]) && cf[k] >= 0)) RE("coinsFrom needs whole numbers ≥ 0 for stars, terr, res, bonus and hand.");
      else {
        const sum = parts.reduce((s, k) => s + cf[k], 0);
        if (isInt(r.coins) && sum !== r.coins) RE(`coinsFrom adds up to ${sum}, not ${r.coins} coins.`);
        if (inRange(r.pop, 0, 18)) {
          const [star, terr, rs] = tierRates(r.pop);
          if (inRange(r.stars, 0, 6) && cf.stars !== r.stars * star) RW(`star coins are ${cf.stars}, but ${r.stars} stars at popularity ${r.pop} pay ${r.stars * star}.`);
          if (cf.terr % terr) RW(`territory coins (${cf.terr}) aren't a multiple of ${terr} (popularity ${r.pop}).`);
          if (cf.res % rs) RW(`resource coins (${cf.res}) aren't a multiple of ${rs} (popularity ${r.pop}).`);
        }
      }
    }

    // star categories and the star log
    if (r.cats != null) {
      if (!Array.isArray(r.cats)) RE("cats must be a list.");
      else {
        r.cats.forEach((c) => { if (!CATS.includes(c)) RE(`unknown star category "${c}".`); });
        if (r.faction !== "Saxony") {
          const n = (c) => r.cats.filter((x) => x === c).length;
          if (n("combat") > 2) RW(`has ${n("combat")} combat stars (only Saxony may have more than 2).`);
          if (n("objective") > 1) RW(`has ${n("objective")} objective stars (only Saxony may have more than 1).`);
        }
      }
    }
    if (r.starLog != null) {
      if (!Array.isArray(r.starLog)) RE("starLog must be a list of [round, category].");
      else {
        r.starLog.forEach((e) => {
          if (!Array.isArray(e) || e.length !== 2 || !inRange(e[0], 1, 60) || !CATS.includes(e[1])) RE(`has an invalid star log entry ${JSON.stringify(e)}.`);
          else if (isInt(g.round) && e[0] > g.round) RW(`has a star in round ${e[0]}, after the last round (${g.round}).`);
        });
        if (isInt(r.stars) && r.starLog.length !== r.stars) RW(`has ${r.starLog.length} star log entries but ${r.stars} stars.`);
      }
    }
    for (const [f, m] of BANNED) if (r.faction === f && r.mat === m) RW(`note: ${f} + ${m} is a commonly banned combo.`);
  });

  // the ender, and whose turn the game ended on
  if (g.ender != null && g.ender !== "") {
    if (!names.includes(g.ender)) E(`ender "${g.ender}" doesn't match a player.`);
  } else if (g.round != null) E("has a round but no ender.");
  if (g.endTurn != null) {
    if (!names.includes(g.endTurn)) E(`endTurn "${g.endTurn}" doesn't match a player.`);
    else if (g.endTurn === g.ender) W("endTurn is the same as ender (leave it out).");
  }
  const ender = res.find((r) => r && r.name === g.ender);
  if (ender && isInt(ender.stars) && ender.stars !== 6) E(`the ender ${ender.name} has ${ender.stars} stars, not 6.`);
  res.forEach((r) => { if (r && r.stars === 6 && g.ender && r.name !== g.ender) E(`${r.name} has 6 stars but isn't the ender.`); });

  // partial games
  const withCoins = res.filter((r) => r && isInt(r.coins));
  if (partial === "winnerOnly" && !withCoins.length) E("is winnerOnly but nobody has coins (the winner is the row with coins).");
  if (g.automa && !res.some((r) => r && r.bot)) W("is an Automa game with no bot row.");

  // ties need a place (the app won't record a tie until someone picks who won the tiebreak)
  const byCoins = {};
  withCoins.forEach((r) => (byCoins[r.coins] = byCoins[r.coins] || []).push(r));
  Object.entries(byCoins).forEach(([c, rows]) => {
    if (!partial && rows.length > 1 && rows.some((r) => r.place == null)) E(`${rows.map((r) => r.name).join(" and ")} tie on ${c} coins with no place (who won the tiebreak?).`);
  });
}

const gameProblems = [], gameWarnings = [];
games.forEach((g, i) => checkGame(g, i, gameProblems, gameWarnings));
const ids = {};
games.forEach((g, i) => { if (g && g.id != null) (ids[g.id] = ids[g.id] || []).push(i + 1); });
Object.entries(ids).forEach(([id, at]) => { if (at.length > 1) gameProblems.push(`The id "${id}" is used by games ${at.join(", ")}.`); });
problems.push(...gameProblems); warnings.push(...gameWarnings);

let scripts = [];
if (!target) {
  // ---- 2. scripts compile -----------------------------------------------------
  const html = read("index.html");
  const withoutComments = html.replace(/<!--[\s\S]*?-->/g, "");
  scripts = [...withoutComments.matchAll(/<script(?![^>]*type="application\/json")([^>]*)>([\s\S]*?)<\/script>/g)].map((x) => ({ module: /type="module"/.test(x[1]), src: x[2] }));
  scripts.forEach(({ module, src }, i) => {
    // modules may use top-level await; the inner block makes function declarations block-scoped, as at a
    // module's top level, so a name declared twice (e.g. after a merge) is caught here too
    const code = module ? `(async () => { "use strict"; {\n${src}\n} })` : src;
    try { new vm.Script(code, { filename: `inline-script-${i + 1}.js` }); }
    catch (e) { problems.push(`Inline script ${i + 1} doesn't compile: ${e.message}`); }
  });
  const sw = read("sw.js");
  try { new vm.Script(sw, { filename: "sw.js" }); } catch (e) { problems.push(`sw.js doesn't compile: ${e.message}`); }

  // ---- 3. Google Sheet pieces ---------------------------------------------------
  try {
    const cfg = JSON.parse(read("data/sheet.json"));
    if (typeof cfg.url !== "string") problems.push('data/sheet.json needs a "url" (use "" for no sheet).');
    else if (cfg.url && !/^https:\/\/script\.google\.com\/macros\/s\/[\w-]+\/exec$/.test(cfg.url))
      problems.push("data/sheet.json: the url should look like https://script.google.com/macros/s/…/exec");
    if (Object.keys(cfg).some((k) => k !== "url")) problems.push("data/sheet.json may only contain \"url\" (never a passphrase: the repo is public).");
  } catch (e) { problems.push(`data/sheet.json is missing or not valid JSON: ${e.message}`); }
  if (existsSync(resolve(root, "google-sheet", "Code.gs"))) {
    try { new vm.Script(read("google-sheet/Code.gs"), { filename: "Code.gs" }); }
    catch (e) { problems.push(`google-sheet/Code.gs doesn't compile: ${e.message}`); }
  }

  // ---- 4. manifest and icons ----------------------------------------------------
  try {
    const m = JSON.parse(read("manifest.webmanifest"));
    for (const k of ["name", "short_name", "start_url", "scope", "display", "icons"]) if (!m[k]) problems.push(`manifest.webmanifest: missing "${k}".`);
    (m.icons || []).forEach((ic) => { if (!existsSync(resolve(root, ic.src))) problems.push(`manifest.webmanifest: icon ${ic.src} doesn't exist.`); });
    if (!(m.icons || []).some((ic) => /maskable/.test(ic.purpose || ""))) warnings.push("manifest.webmanifest: no maskable icon.");
  } catch (e) { problems.push(`manifest.webmanifest is not valid JSON: ${e.message}`); }
  for (const p of ["icons/icon.svg", "icons/icon-180.png", "icons/icon-192.png", "icons/icon-512.png"]) if (!existsSync(resolve(root, p))) problems.push(`${p} is missing (run node tools/render-icons.mjs).`);
  const core = [...sw.matchAll(/^\s*"([^"]+)",?\s*$/gm)].map((x) => x[1]).filter((p) => p !== "./");
  core.forEach((p) => { if (!existsSync(resolve(root, p))) problems.push(`sw.js precaches ${p}, which doesn't exist.`); });

  // ---- 5. shared-domain safety --------------------------------------------------
  const all = withoutComments + "\n" + sw;   // the page's file-map comment mentions clear() as a warning
  if (/localStorage\.clear\s*\(/.test(all)) problems.push("localStorage.clear() would wipe the other apps on this domain. Remove keys one by one.");
  for (const m of all.matchAll(/(?:local|session)Storage\.(?:getItem|setItem|removeItem)\(\s*["'`]([^"'`]+)["'`]/g))
    if (!m[1].startsWith("sy-")) problems.push(`Storage key "${m[1]}" doesn't start with "sy-".`);
  if (!/k\.startsWith\(PREFIX\)/.test(sw) || !/const PREFIX = "sy-"/.test(sw)) problems.push("sw.js must only delete caches that start with \"sy-\".");
  if (!/serviceWorker\.register\("sw\.js"/.test(html)) problems.push('index.html should register the service worker with the relative path "sw.js".');
}

// ---- report -------------------------------------------------------------------
console.log(`Checked ${file}${target ? "" : " and the app files"}`);
console.log(`  ${games.length} games, ${games.reduce((s, g) => s + ((g && g.results) || []).length, 0)} results${target ? "" : `, ${scripts.length} inline scripts`}`);
warnings.forEach((w) => console.log(`  warning: ${w}`));
if (problems.length) {
  problems.forEach((p) => console.log(`  PROBLEM: ${p}`));
  console.log(`\n${problems.length} problem${problems.length === 1 ? "" : "s"} found.`);
  process.exit(1);
}
console.log("\nAll good.");
