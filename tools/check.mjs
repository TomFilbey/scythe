// Quick health check for the app. No installs needed, just Node.
//   node tools/check.mjs                checks data/games.json, index.html and the app files
//   node tools/check.mjs games.json     checks a downloaded data file only
//
// It verifies:
//   1. the game data is valid JSON (a list of games, each with results)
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
games.forEach((g, i) => { if (!g || !Array.isArray(g.results) || !g.results.length) problems.push(`Game ${i + 1}: has no results.`); });

let scripts = [];
if (!target) {
  // ---- 2. scripts compile -----------------------------------------------------
  const html = read("index.html");
  const withoutComments = html.replace(/<!--[\s\S]*?-->/g, "");
  scripts = [...withoutComments.matchAll(/<script(?![^>]*type="application\/json")([^>]*)>([\s\S]*?)<\/script>/g)].map((x) => ({ module: /type="module"/.test(x[1]), src: x[2] }));
  scripts.forEach(({ module, src }, i) => {
    const code = module ? `(async () => { "use strict";\n${src}\n})` : src;   // modules may use top-level await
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
