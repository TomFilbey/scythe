# Iron Almanac (working title) · a Scythe game-night tracker

A fan-made, installable phone app for our *Scythe* game nights. It has a live turn counter for the table,
plus ratings, stats and every game played. It's modeled on our *Rising Sun* app
(`../RisingSun`, live at https://tomfilbey.github.io/rising-sun/). It is one self-contained page with no
server or accounts. A private Google Sheet is the shared store, `data/games.json` is the fallback, and a
PWA wrapper lets it install from the browser and open with no signal.

> **Status: ready to try.** It has the live counter, results form, stats, ledger, Google Sheet saving
> and offline use, and it comes with fictional sample games. "Iron Almanac" is a working title. The group's
> sheet isn't connected yet (`GROUP_SHEET` is empty and `data/sheet.json` is `{"url": ""}`).

The app's **❓ FAQ** tab explains it for players: turns, the live counter, installing, saving. This
README is the technical side.

Scythe is a game of efficiency, so the number of **turns** is the headline stat ("6 stars in 18
turns"). The app counts them for you.

---

## Turn counting

Nobody needs to count turns at the table. The app only needs three facts:

1. **R**: the final round number. Round 1 is everyone's first turn, and the round goes up each time play
   comes back to the first player.
2. **Turn order**: who went first, second, and so on. The lowest player-mat number goes first, then play
   goes **clockwise around the table**.
3. **The ender**: who placed the 6th star. The game ends at that moment, so nobody after them in round R
   gets a turn. (Rarely, a *defender* places their 6th star by winning combat during someone else's
   turn. Then the count runs to the player whose turn it was, stored as `endTurn`.)

From those three facts:

| Player's position | Turns taken |
|---|---|
| at or before the ender (or `endTurn`) in turn order | **R** |
| after them | **R − 1** |

Example: four players in turn order A, B, C, D, and C places their 6th star in round 18. A, B and C took
18 turns each, and D took 17.

**Turn order is stored, never re-derived.** Clockwise seating doesn't follow mat numbers: only the
*first* player comes from the mats. Turn order therefore has to be kept explicitly. A game's `results`
list **is** its turn order (see below). The live counter sorts by mat number at setup, and you can drag
(or ↑ ↓) to match the seats. In the results form, ↑ ↓ put the rows in turn order.

A star's turn number equals the round it was placed in, because each player gets exactly one turn per
round. That's why the star log only needs the round.

Games with no `round` (old or partial records) are listed but left out of every turn-based stat.

---

## Data model

### One game

| Field | Type | Required | Notes |
|---|---|---|---|
| `n` | int | written by the app | The game number, renumbered 1…N in date order on load (as in Rising Sun). |
| `id` | string | written by the app | A stable ID for games recorded in the app. It tells working copies apart from the built-in data. |
| `date` | `"YYYY-MM-DD"` | yes | ISO dates sort correctly. (Rising Sun's `M/D/YY` is accepted on load and converted.) |
| `round` | int 1–60 | yes* | The final round **R**. |
| `minutes` | int 1–1440 | no | How long the game took. The live counter fills it in from its game clock (paused time left out); the results form has an optional field. |
| `ender` | string | yes* | The `name` of the player who placed the 6th star. It must match a row in `results`. |
| `endTurn` | string | no | Whose turn it was when the game ended, **only** when that isn't the ender (a defender's combat star). Turns count up to this player. |
| `exp` | string[] | yes (may be `[]`) | Expansions used: `"ifa"` Invaders from Afar, `"wg"` The Wind Gambit, `"rof"` The Rise of Fenris, `"mod"` Modular Board, `"enc"` Encounters. Only the ones the group owns will be shown. |
| `bonus` | string | no | Structure bonus tile: `"tunnels"`, `"lakes"`, `"encounters"`, `"tunnelsStr"`, `"row"`, `"farms"` (the six base tiles; labels live in the app). |
| `wind` | `{airship:[a,b], res:string}` | no | Wind Gambit airship tiles (aggressive, passive) and the resolution tile, as free-text names. |
| `fenris` | string[] | no | Rise of Fenris modules used, free text from a picklist. |
| `automa` | bool | no | `true` = an Automa bot played. The whole game is left out of ratings. Bot rows carry `"bot":true`. |
| `live` | bool | written by the app | `true` = recorded with the live counter, so the star log is complete and exact. |
| `partial` | `"winnerOnly"` \| `"unknownOrder"` | no | See [Partial games](#partial-games). |
| `note` | string | no | Free text, up to 500 characters. |
| `sample` | bool | no | A fictional sample game (the "Sample games" banner). The sheet never stores it. |
| `results` | Result[] | yes | **In turn order** (first player first). 1–7 rows. |

\* `round` and `ender` are required for new games. Imported old games may leave them out, which makes
them turn-less.

### One player's result

| Field | Type | Required | Notes |
|---|---|---|---|
| `name` | string | yes | Up to 100 characters. Aliases are merged the same way as Rising Sun's `ALIASES`. |
| `faction` | string | yes | `Albion`, `Crimea`, `Fenris`, `Nordic`, `Polania`, `Rusviet`, `Saxony`, `Togawa`, `Vesna`. Used at most once per game. |
| `mat` | string | yes | `Industrial` (1), `Engineering` (2), `Innovative` (2A), `Patriotic` (3), `Militant` (3A), `Mechanical` (4), `Agricultural` (5). Used at most once per game. The number comes from the name, so it isn't stored. |
| `coins` | int ≥ 0 | yes | Final coins, the winning measure. `null` only in partial games. |
| `stars` | int 0–6 | yes | Stars placed. The ender always has 6. |
| `pop` | int 0–18 | recommended | Popularity at the end. It sets the scoring tier. |
| `power` | int 0–16 | recommended | Power at the end. |
| `coinsFrom` | `{stars, terr, res, bonus, hand}` | recommended | The end-game coin breakdown. When present, it must add up to `coins`. |
| `cats` | string[] | no | Star categories earned: `upgrades`, `mechs`, `structures`, `recruits`, `workers`, `objective`, `combat`, `pop`, `power`. `combat` can repeat. The live counter fills this in from the star log. |
| `combat` | int ≥ 0 | no | Combat wins (all of them, not only the ones that earned a star). |
| `starLog` | `[round, category][]` | no | When each star went down. The live counter fills this in. |
| `place` | int | no | Only stored when coins are tied: the finishing place after the rulebook tiebreak (see below). |
| `bot` | bool | no | An Automa seat. |

### Example (one game per line in the file)

```json
[
  {"n":1,"id":"k3x9q","date":"2026-12-05","round":19,"ender":"Krysanne","exp":["ifa"],"bonus":"lakes","live":true,"results":[{"name":"Stephen","faction":"Rusviet","mat":"Industrial","coins":58,"stars":4,"pop":10,"power":16,"coinsFrom":{"stars":16,"terr":24,"res":8,"bonus":3,"hand":7},"cats":["power","upgrades","mechs","combat"],"combat":1,"starLog":[[9,"power"],[12,"upgrades"],[14,"mechs"],[17,"combat"]]},{"name":"Krysanne","faction":"Crimea","mat":"Mechanical","coins":74,"stars":6,"pop":18,"power":9,"coinsFrom":{"stars":30,"terr":20,"res":6,"bonus":4,"hand":14},"cats":["upgrades","workers","structures","recruits","objective","pop"],"starLog":[[6,"upgrades"],[10,"workers"],[13,"structures"],[15,"recruits"],[17,"objective"],[19,"pop"]]},{"name":"Tom","faction":"Nordic","mat":"Agricultural","coins":49,"stars":3,"pop":8,"power":5,"coinsFrom":{"stars":12,"terr":21,"res":6,"bonus":2,"hand":8},"cats":["workers","mechs","structures"],"starLog":[[11,"workers"],[14,"mechs"],[18,"structures"]]}],"note":""},
  {"n":2,"date":"2026-12-12","partial":"winnerOnly","exp":[],"results":[{"name":"Tom","faction":"Saxony","mat":"Patriotic","coins":81,"stars":6},{"name":"Stephen","faction":"Polania","mat":"Engineering","coins":null,"stars":null}],"note":"Only the winner's coins were written down"}
]
```

In game 1 the turn order is Stephen (Industrial, 1), then Krysanne and Tom clockwise. Krysanne ended the
game in round 19, so Stephen and Krysanne took 19 turns and Tom took 18. That's Krysanne:
6 stars in 19 turns, 74 coins, 3.9 coins per turn.

### Derived on load (never stored)

- **Turns** for each player, by the rule above.
- **Finishing order:** coins, highest first, with `place` used for ties.
- **Coins per turn:** `coins / turns`.
- **Popularity tier:** 0–6, 7–12 or 13–18. The rates per tier are 3/2/1, 4/3/2 and 5/4/3 coins for
  each star, each territory and each pair of resources.
- **Mat number and seat**, for the faction × mat grid and seat-position stats.
- The **first star** and **6th star** turns, from `starLog`.

---

## Validation

These are the same checks in the form, the Ledger, `tools/check.mjs` and `Code.gs`:

**Errors (the game can't be saved):**
- a missing name, faction or mat
- a faction or mat used twice in one game
- an unknown faction or mat
- `ender` doesn't match a player
- `stars` outside 0–6, or the ender doesn't have 6, or another player has 6
- `pop` outside 0–18, or `power` outside 0–16
- `coinsFrom` doesn't add up to `coins`
- a tie on coins with no `place` (who won the tiebreak?), except in partial games

**Warnings (shown, but saving is allowed):**
- `coinsFrom.stars` isn't `stars` × the tier rate for that player's `pop`
- `terr` or `res` isn't a multiple of the tier rate
- the `starLog` length doesn't match `stars`
- a `starLog` round is later than `round`
- `cats` has more than 2 `combat` entries or more than 1 `objective` for a faction other than Saxony
  (Saxony has no limit on those)
- a commonly banned combo: Rusviet + Industrial, or Crimea + Patriotic (suggested bans from *Invaders from
  Afar* for competitive play). This is a note only and never blocks saving.

### Ties

When coins are tied, the rulebook breaks the tie in this order:
1. the most workers, mechs and structures combined
2. power
3. popularity
4. resources controlled
5. territories controlled
6. stars placed

(This is from the published rules summaries listed below. **Check it against the group's own rulebook
edition**, because the sources disagree on whether territories is included.) Most of those counts
aren't recorded, so when coins tie the form asks *"Who won the tiebreak?"* and stores `place` on the tied
rows. It doesn't try to work out the result itself. A tie left unresolved by hand-editing the sheet counts as a shared place (both win).

---

## Partial games

- **`"winnerOnly"`:** only the winner's coins are known. The game is listed and counts toward wins and
  games played, but it's left out of averages. In ratings it counts as the winner beating each other
  player (as in Rising Sun).
- **`"unknownOrder"`:** the players are known but the finishing order isn't. The game is listed only.
  It's left out of ratings and averages.
- A game with no `round` is left out of turn stats, whether or not it's partial.
- **Automa games** (`automa:true`) are listed and appear in faction/mat stats for the human players. They
  are left out of ratings, head-to-head and awards.

---

## Google Sheet layout

`google-sheet/Code.gs` is adapted from Rising Sun's (the same passphrase POST, `baseVersion` conflict
check and lock) and uses two tabs that can be edited by hand.

- **Games:** one row per game. The columns are Game, Date, Round, Ender, Ended on turn of, Expansions, Structure bonus,
  Airship tiles, Resolution, Fenris modules, Automa, Live, Partial record, Notes, ID, Minutes.
- **Results:** one row per player, **in turn order**. The columns are Game, Seat, Player, Faction, Mat,
  Coins, Stars, Popularity, Power, Star coins, Territory coins, Resource coins, Bonus coins, Hand coins,
  Star categories, Combat wins, Star log (e.g. `6 upgrades; 9 power`), Place, Bot.

Rows are sorted by Game and then Seat when they're read, so moving rows around by hand doesn't change
the turn order. Rows the script can't read are skipped and listed in the app's Google Sheet dialog.

### Setting it up (about 5 minutes, once)

The sheet stays private. The app never opens it; it talks to the small script inside it. Reading needs
only the script link, and saving needs a passphrase the group shares.

1. Create a new Google Sheet (for example *Scythe games*). Leave it shared with no one.
2. In the sheet, choose **Extensions → Apps Script**. Delete the sample code, paste in all of
   [`google-sheet/Code.gs`](google-sheet/Code.gs), and press **Save**.
3. Still in Apps Script, open **Project Settings** (the gear) → **Script properties** → **Add script
   property**. Name it `PASSPHRASE` and give it a value the group can type, not a password used elsewhere.
4. Choose **Deploy → New deployment**. Click the gear next to *Select type* → **Web app**. Set *Execute as*
   to **Me** and *Who has access* to **Anyone**, then press **Deploy** and authorize it. If Google warns
   the app isn't verified, choose **Advanced → Go to … (unsafe)**. That's normal for your own script.
5. Copy the **Web app URL** (it ends in `/exec`).
6. In the app, go to **📒 Ledger → Data → 🔗 Google Sheet…**, paste the link and the passphrase, and press
   **Connect**. If the sheet is empty, the app offers to copy the games from this browser into it. Sample
   games are never copied.

To connect everyone automatically, put the link in [`data/sheet.json`](data/sheet.json)
(`{ "url": "https://script.google.com/macros/s/…/exec" }`) or in `GROUP_SHEET` near the top of the main
script in `index.html`. **Never put the passphrase in either place**, in the repo, or in a GitHub issue.
To require the passphrase for reading too, add a script property `PRIVATE_READS` = `true`. After pasting
a new version of `Code.gs`, use **Deploy → Manage deployments → ✏️ Edit → Version: New version →
Deploy**. The link stays the same.

**Two people saving at once:** if the sheet changed since your page loaded, the save is refused. The
yellow banner then asks whether to overwrite the sheet or keep the sheet's version. Games recorded offline
stay in the browser, marked as belonging to the sheet, and are offered for **⬆ Save to sheet** once
you're back online.

## Recording a game

- **⏱ Live game:** on **⚙ Record → Live game**, tap the players (or **↺ Same table as last time**), then
  tap each seat's faction and mat. The picker moves straight on to the next pick still missing, and
  **🎲 Deal random factions and mats** deals them from the ticked expansions, avoiding the commonly banned
  combos. Each faction and mat can be picked once, and seats sort by mat number. Then press **Start**.
  At the table:
  - Press **Next ▶** after each turn.
  - Press **★ Star** when someone places a star. Pick the category, and the player too if it wasn't their
    turn.
  - **⚔ Combat win** logs a combat star.
  - **↶ Undo** takes back any tap.
  - The turn bar shows the **game time** and this turn's time. **⏸ Pause** stops the clock and covers the
    controls until **▶ Resume** (a turn action while paused resumes first). The clock is kept in `sy-live`
    as a start time plus the time spent paused, so a refresh carries on exactly. Game over shows the game
    time and the average time per turn. The game time is saved with the recorded game as `minutes`, rounded to the nearest minute.
  - The **6th star** ends the game and opens the results form, already filled in. Type the coins and
    press **Record game**.
  - The game is saved after every tap and the screen stays awake. Closing the app, locking the phone or
    a refresh all reopen straight into the game.
- **📝 Enter results:** for games played without the counter. Tap the players' names (or **↺ Same players
  as last game**), then each player's faction and mat (big picker chips), coins and stars, in turn order,
  plus the final round and who placed the 6th star. Picking the ender gives them 6 stars. The finishing
  places follow the coins; only a tie asks *"Who won the tiebreak?"*. **＋ Popularity, power, coin
  breakdown** opens the details: fill in the breakdown and the coins add themselves up (or type a total).
  - Problems show in red next to the field once you leave it, or all at once when you press **Record
    game**. The bar at the bottom says who's ahead and how much is left to fill in.
  - **Record game** first shows **Check the result**: the finishing order, turns and anything worth a
    second look. **✔ Record game** saves it.
  - Unsaved typing is kept as a draft (`sy-draft-new`), so a refresh picks up where you left off.
- After saving, the Record screen shows the result with **📜 View in Chronicle** and **＋ Record another**.
- **Phone held sideways:** the results form and the live setup keep the page on the left and put the
  main actions (Record game, Add a player, Start the game, …) in a rail on the right, like the live game.
- Without a sheet, new games are kept in the browser. The yellow banner offers **⬇ Download
  games.json**; upload that file to `data/` on GitHub to update the website. **📒 Ledger** fixes or
  deletes games, and its **Data** menu exports a spreadsheet (CSV) or copies everything as text.
- **Sample games:** `data/games.json` currently holds 14 fictional games (`"sample": true`) so every chart
  has something to show. A banner says so. **Start fresh** (in the banner or the welcome prompt) drops
  them and keeps any real games recorded meanwhile. Replace the file with real games (or `[]`) before
  going live.

## Storage on the shared domain

Both apps live on `tomfilbey.github.io`, which shares localStorage and Cache Storage. Every key starts
with **`sy-`**:

| Key | Holds |
|---|---|
| `sy-sheet`, `sy-sheet-key` | the connected sheet link, and the passphrase on this device |
| `sy-sheet-cache` | the last games read from the sheet (the offline copy) |
| `sy-working-copy` | games and edits not yet saved to the sheet |
| `sy-live` | the in-progress live game, saved on every tap |
| `sy-last-group` | the last table's names, factions and mats, for quick setup |
| `sy-draft-new`, `sy-draft-live` | unsaved typing in the results form, and in the end-of-game form |
| `sy-record-mode` | Live game or Enter results, whichever was used last |
| `sy-own-data`, `sy-intro-done`, `sy-theme-choice`, `sy-picked-data` | the same roles as Rising Sun's `rs-` keys |
| `sy-particles` | `on` / `off`: the falling leaves (day) or rising embers (night) on the Stats screen. Off by default when the device asks for reduced motion |

Caches are named `sy-v1`, `sy-v2` and so on. On activate, the service worker deletes only `sy-` caches
other than the current one. It never calls `localStorage.clear()`.

---

## Installing it as an app

The site is a Progressive Web App, so it installs straight from the browser with no app store:

- **Android (Chrome):** tap **⋮ → Install app** (or **Add to Home screen**).
- **iPhone (Safari):** tap **Share → Add to Home Screen**. Use Safari: on iPhone, other browsers can't
  install it.
- **Computer (Chrome or Edge):** click the install icon in the address bar.

The **❓ FAQ → The app** section says the same for players. It has an **📲 Install the app** button
where the browser offers one, and shows "✔ You're using the installed app" when opened from the home
screen.

| File | What it does |
|---|---|
| [`manifest.webmanifest`](manifest.webmanifest) | The app's name, icons and colors. It opens on `#stats`, full screen (`standalone`). |
| [`sw.js`](sw.js) | The service worker. It's network first: every open loads the latest page and games, and the saved copy is used only offline or after 4 seconds with no answer. It never touches the Google Sheet or other sites. It deletes only its own `sy-` caches. If you change its file list, bump `VERSION`. |
| [`icons/`](icons/) | `icon.svg` (also the browser tab icon) and the PNG sizes Android and iPhone need. Run `node tools/render-icons.mjs` after editing the SVG; it uses Microsoft Edge to draw the PNGs. |

**Offline:** once opened, the app opens with no connection. The live counter never uses the network.
The app keeps the last games it read from the sheet (`sy-sheet-cache`) and shows them with a "📴
Offline" banner saying how old they are. Games recorded offline stay in the browser. Back online, the
yellow banner offers **⬆ Save to sheet**, and it asks first if someone else changed the sheet meanwhile.
The app asks the browser for persistent storage once a game is recorded or the app is installed, so an
unsaved game isn't evicted.

**A known risk from Rising Sun:** its `sw.js` currently deletes *every* cache on the domain that isn't its
own, including this app's. Until that's changed to delete only `rs-` caches, a Rising Sun update can wipe
this app's offline copy. It comes back the next time this app is opened with a connection.

## Previewing on your computer

```
node tools/serve.mjs                # then open http://localhost:8080
```

Service workers need `localhost` or https, not a file. In DevTools → **Application**, *Manifest* shows
install problems, *Service workers* has **Offline** and **Update on reload**, and *Storage → Clear site
data* resets everything. The localhost copy keeps its own storage, separate from the live site's.

## Checking

```
node tools/check.mjs                # checks data/games.json, index.html, sw.js, the manifest and icons
node tools/check.mjs games.json     # checks a downloaded data file only
```

It also guards the shared domain. It flags any `localStorage.clear()`, any literal storage key without
the `sy-` prefix, and a service worker that would delete caches it doesn't own.

**Browser tests** are kept out of the repo, the same way as Rising Sun's. They are Node scripts that
drive a private headless Edge (its own temporary profile) over the DevTools protocol. They check that:
- `Page.getAppManifest` and `Page.getInstallabilityErrors` both come back empty
- the service worker precaches the files and leaves other apps' caches and keys alone
- the routing and themes work
- at 360×740 and 412×915, in portrait and landscape with touch, there's no sideways scroll, all five tabs
  are on screen and tap targets are at least 44px
- with the local server stopped, the app still opens from the service worker

---
Fan-made, not affiliated with Stonemaier Games. The artwork is original; no game art, logos or
iconography is used.

Tiebreak sources: [Dized: Declaring the winner](https://rules.dized.com/game/qjEyV--bTu-DXKGZWToM1A/IuUapUlSSla-54j0Cn_M9w/declaring-the-winner),
[UltraBoardGames rules summary](https://www.ultraboardgames.com/scythe/game-rules.php).
