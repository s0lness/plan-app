#!/usr/bin/env node
// =============================================================================
//  "DISTANCES ET CIRCULATION" SUITE — REAL MOUSE + KEYBOARD (CDP)
// =============================================================================
// The rail pass (2026-08, AGENTS.md "The design thesis you are implementing") absorbed two pairs
// of controls into one each:
//   - Distances (was "Measure"): `#btnMeasure` now cycles THREE states — off / the selection /
//     the whole plan — instead of arming a manual two-click tape. Holding `D` must keep doing
//     exactly what it always did (`gestes/guides.ts`, momentary, `.guides`), independent of this
//     toggle's own state (`mesure/distances.ts`, persistent, `.dist-guides`).
//   - Circulation: `#btnFlow` now reaches BOTH what "Show circulation" (floor shading) and the
//     old "Circulation" score button used to do separately; `#btnOverlay` is retired.
//
//   node tests/distances-circulation.ts [path/to/app.html]
//
//   distances_off_par_defaut               nothing painted before the button is ever touched.
//   distances_clic_montre_la_selection     first click: guides for the SELECTED piece appear,
//                                           and only for it.
//   distances_second_clic_montre_tout      second click: guides for the WHOLE plan (more of them
//                                           than the single-selection state).
//   distances_troisieme_clic_coupe         third click returns to off, nothing left painted.
//   distances_mur_selectionne_en_mode_murs the same "selection" state also reaches a SELECTED
//                                           WALL in Walls mode, not only furniture.
//   d_tenu_marche_toujours_distances_off   holding D still shows its OWN momentary `.guides`,
//                                           unaffected by the Distances toggle sitting at "off".
//   btn_overlay_retire                     `#btnOverlay` no longer exists: it was merged into
//                                           `#btnFlow`, not left behind as an orphan id.
//   circulation_un_clic_ouvre_les_deux     one click on the merged button opens the score panel
//                                           AND turns the floor shading on together.
//   circulation_second_clic_ferme_les_deux the same click closes both together.
import type { VerdictSonde } from "./_types.ts";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

type CibleCDP = { type: string; webSocketDebuggerUrl: string };
type ValeurPage = ReturnType<typeof JSON.parse>;
type ReponseCDP = {
  id?: number;
  result?: { result?: { value?: unknown }; exceptionDetails?: { exception?: unknown }; [cle: string]: unknown };
  [cle: string]: unknown;
};

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CHROME = "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
const APP = process.argv[2] || path.join(__dirname, "..", "index.html");
// The household's real converted plan (v4 on disk, migrated to v5 on load), same fixture as
// geste-ami.ts and gestes-precision.ts: it carries a piece named "Homu" and several walls.
const SEED = JSON.parse(fs.readFileSync(path.join(__dirname, "fixtures", "plan-reel-77.json"), "utf8"));

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "plan-distances-"));
const htmlPath = path.join(dir, "case.html");
fs.writeFileSync(htmlPath,
  `<!doctype html><html><head><meta charset="utf-8"><script>
window.__PLAN_TEST__=1;
try{ localStorage.clear(); localStorage.setItem("room-planner-v4", ${JSON.stringify(JSON.stringify(SEED))}); }catch(e){}
<\/script></head><body>` + fs.readFileSync(APP, "utf8") + "</body></html>",
  "utf8");

const profile = path.join(dir, "profile");
const chrome = spawn(CHROME, [
  "--headless=new", "--disable-gpu", "--no-sandbox", "--no-first-run",
  "--no-default-browser-check", "--hide-scrollbars",
  "--user-data-dir=" + profile, "--remote-debugging-port=0",
  "--window-size=1680,1000", "about:blank",
], { stdio: ["ignore", "pipe", "pipe"] });

const portFile = path.join(profile, "DevToolsActivePort");
async function waitPort() {
  for (let i = 0; i < 300; i++) {
    if (fs.existsSync(portFile)) {
      let t: VerdictSonde[] = [];
      try { t = fs.readFileSync(portFile, "utf8").split("\n"); } catch { t = []; }
      if (t[0] && /^[0-9]+$/.test(t[0].trim())) return t[0].trim();
    }
    await new Promise(r => setTimeout(r, 50));
  }
  throw new Error("no DevToolsActivePort");
}
const port = await waitPort();
const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json() as CibleCDP[];
const page = list.find(t => t.type === "page");
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise(r => (ws.onopen = r));

let msgId = 0;
const pending = new Map<number, (message: ReponseCDP) => void>();
ws.onmessage = ev => {
  const m = JSON.parse(ev.data);
  if (m.id && pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id); p(m); }
};
function send(method: string, params?: Record<string, unknown>) {
  const id = ++msgId;
  return new Promise<ReponseCDP>(res => { pending.set(id, res); ws.send(JSON.stringify({ id, method, params: params || {} })); });
}
async function evaluate(expr: string): Promise<ValeurPage> {
  const r = await send("Runtime.evaluate", { expression: expr, returnByValue: true, awaitPromise: true });
  const d = r.result || {};
  if (d.exceptionDetails) throw new Error("EVAL: " + JSON.stringify(d.exceptionDetails.exception || d.exceptionDetails));
  return d.result ? d.result.value : undefined;
}
const J = async (expr: string) => JSON.parse(await evaluate(`JSON.stringify(${expr})`));
await send("Page.enable");
await send("Runtime.enable");

async function navigateTo(path_: string) {
  await send("Page.navigate", { url: "file:///" + path_.replace(/\\/g, "/") });
  for (let i = 0; i < 200; i++) {
    let st = null;
    try { st = await evaluate("document.readyState + '|' + (window.__plan ? 1 : 0)"); } catch (_) {}
    if (st === "complete|1") break;
    await new Promise(r => setTimeout(r, 50));
  }
  await new Promise(r => setTimeout(r, 350));
  await evaluate("__plan.fitView(); true");
  await new Promise(r => setTimeout(r, 150));
}
async function reload() { await navigateTo(htmlPath); }

const pause = (ms: number) => new Promise(r => setTimeout(r, ms));
function kd(name: string) {
  return send("Input.dispatchKeyEvent", {
    type: "rawKeyDown", key: name, code: "Key" + name.toUpperCase(),
    windowsVirtualKeyCode: name.toUpperCase().charCodeAt(0),
  });
}
function ku(name: string) {
  return send("Input.dispatchKeyEvent", {
    type: "keyUp", key: name, code: "Key" + name.toUpperCase(),
    windowsVirtualKeyCode: name.toUpperCase().charCodeAt(0),
  });
}
async function hover(x: number, y: number) {
  await send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y, button: "none", buttons: 0 });
  await pause(60);
}
async function click(sel: string) {
  await evaluate(`document.querySelector(${JSON.stringify(sel)}).click()`);
  await pause(120);
}

// ---- micro-harness -----------------------------------------------------------------------------
const results: VerdictSonde[] = [];
let cur: VerdictSonde = null;
function ok(cond: unknown, msg?: string) { if (!cond) cur.fails.push(msg); return !!cond; }
async function test(name: string, fn: (...args: VerdictSonde[]) => VerdictSonde | Promise<VerdictSonde>) {
  cur = { name, fails: [] };
  await reload();
  try { await fn(); } catch (e) { cur.fails.push("EXCEPTION: " + (e && e.stack || e)); }
  const jsErr = await evaluate(`JSON.stringify((JSON.parse(localStorage.getItem("plan-errors")||"[]")||[]).map(function(e){return e&&e.msg}))`);
  if (jsErr && jsErr !== "[]") cur.fails.push("erreurs JS: " + jsErr);
  results.push(cur);
  console.log(`  ${cur.fails.length ? "FAIL " : "ok   "} ${name}`);
  cur.fails.forEach((f: VerdictSonde) => console.log("        - " + f));
}

const parNom = (nom: VerdictSonde) => J(`(function(){var p=__plan.plan.pieces.filter(function(q){return q.name===${JSON.stringify(nom)};})[0];
  return p?{id:String(p.id)}:null;})()`);
const nDistGuides = () => evaluate(`document.querySelectorAll(".dist-guides .glab").length`);
const nGuides = () => evaluate(`document.querySelectorAll(".guides").length`);
const distPill = () => J(`(function(){var p=document.getElementById("distPill");return {hidden:!!p.hidden, texte:p.textContent};})()`);
const btnMeasureState = () => J(`(function(){var b=document.getElementById("btnMeasure");
  return {pressed:b.getAttribute("aria-pressed"), pri:b.classList.contains("pri")};})()`);

// =============================================================================
//  1. distances_off_par_defaut
// =============================================================================
await test("distances_off_par_defaut", async () => {
  ok((await nDistGuides()) === 0, "avant tout clic, aucune cote persistante ne doit être peinte");
  const p = distPill();
  ok((await p).hidden, "la pastille de Distances doit être masquée à l'état off");
});

// =============================================================================
//  2. distances_clic_montre_la_selection
// =============================================================================
await test("distances_clic_montre_la_selection", async () => {
  const p = await parNom("Homu");
  ok(!!p, "le plan de référence doit porter « Homu »");
  if (!p) return;
  await evaluate(`__plan.selReplace(${JSON.stringify(p.id)}); __plan.render(); true`);
  await pause(120);

  await click("#btnMeasure");
  const n = await nDistGuides();
  ok(n > 0, `un clic doit peindre les cotes de la pièce sélectionnée, vu ${n} étiquette(s)`);
  const st = await btnMeasureState();
  ok(st.pressed === "true" && st.pri, "le bouton doit se marquer actif (aria-pressed, .pri)");
  const pill = await distPill();
  ok(!pill.hidden && pill.texte === "selection", `la pastille doit annoncer "selection", vu ${JSON.stringify(pill)}`);
});

// =============================================================================
//  3. distances_second_clic_montre_tout
// =============================================================================
await test("distances_second_clic_montre_tout", async () => {
  const p = await parNom("Homu");
  ok(!!p, "précondition : « Homu » doit exister");
  if (!p) return;
  await evaluate(`__plan.selReplace(${JSON.stringify(p.id)}); __plan.render(); true`);
  await pause(120);

  await click("#btnMeasure");
  const nSel = await nDistGuides();
  await click("#btnMeasure");
  const nTout = await nDistGuides();
  const pill = await distPill();
  ok(!pill.hidden && pill.texte === "all", `la pastille doit annoncer "all", vu ${JSON.stringify(pill)}`);
  ok(nTout > nSel, `le plan entier doit peindre STRICTEMENT plus d'étiquettes que la seule sélection (sel=${nSel}, all=${nTout})`);
});

// =============================================================================
//  4. distances_troisieme_clic_coupe
// =============================================================================
await test("distances_troisieme_clic_coupe", async () => {
  const p = await parNom("Homu");
  if (!p) { ok(false, "précondition : « Homu » doit exister"); return; }
  await evaluate(`__plan.selReplace(${JSON.stringify(p.id)}); __plan.render(); true`);
  await pause(120);
  await click("#btnMeasure"); await click("#btnMeasure"); await click("#btnMeasure");
  ok((await nDistGuides()) === 0, "trois clics ramènent à off : plus rien ne doit rester peint");
  const st = await btnMeasureState();
  ok(st.pressed === "false" && !st.pri, "le bouton doit revenir à son état inactif");
  const pill = await distPill();
  ok(pill.hidden, "la pastille doit redisparaître à l'état off");
});

// =============================================================================
//  5. distances_mur_selectionne_en_mode_murs
// =============================================================================
// "as soon as you select something, WALL or furniture" — the owner's own words. The selection
// state must reach a wall exactly as it reaches a piece of furniture.
await test("distances_mur_selectionne_en_mode_murs", async () => {
  await click("#btnModeWalls");
  await pause(150);
  const wid = await evaluate(`(function(){var w=(__plan.plan.walls||[])[0]; return w?String(w.id):null;})()`);
  ok(!!wid, "précondition : le plan converti doit porter au moins un mur");
  if (!wid) return;
  await evaluate(`__plan.ctx.ihm.selWall=${JSON.stringify(wid)}; __plan.render(); true`);
  await pause(120);

  await click("#btnMeasure");
  const n = await nDistGuides();
  ok(n > 0, `un mur sélectionné doit lui aussi recevoir ses cotes (longueur + dégagements), vu ${n} étiquette(s)`);
});

// =============================================================================
//  6. d_tenu_marche_toujours_distances_off
// =============================================================================
// The refactor that split `drawGuides`/`drawWallGuides` into pure builders + thin wrappers
// (`gestes/guides.ts`) must not have changed what holding D does: its OWN ephemeral `.guides`,
// entirely independent of the Distances toggle (left at "off" here on purpose).
await test("d_tenu_marche_toujours_distances_off", async () => {
  const p = await parNom("Homu");
  ok(!!p, "précondition : « Homu » doit exister");
  if (!p) return;
  await evaluate(`__plan.clearSel(); __plan.render(); true`);
  const s = await J(`(function(){var pc=__plan.pieceById(${JSON.stringify(p.id)});
    var sc=__plan.aptToScreen(pc.x+pc.w/2, pc.y+pc.h/2);
    var r=document.getElementById("viewport").getBoundingClientRect();
    return {x:r.left+sc.x, y:r.top+sc.y};})()`);
  await hover(s.x, s.y);

  ok((await nGuides()) === 0, "précondition : aucune cote avant D");
  ok((await distPill()).hidden, "précondition : Distances doit rester à off, non touché par ce test");
  await kd("d");
  await pause(150);
  ok((await nGuides()) > 0, "D tenu doit toujours afficher les cotes de l'objet survolé");
  ok((await nDistGuides()) === 0, "et ne doit PAS activer la pastille persistante de Distances");
  await ku("d");
  await pause(150);
  ok((await nGuides()) === 0, "relâcher D doit toujours effacer ces cotes");
});

// =============================================================================
//  7. btn_overlay_retire
// =============================================================================
await test("btn_overlay_retire", async () => {
  const present = await evaluate(`!!document.getElementById("btnOverlay")`);
  ok(!present, "#btnOverlay doit avoir disparu : fusionné dans #btnFlow, pas laissé en orphelin");
});

// =============================================================================
//  8. circulation_un_clic_ouvre_les_deux
// =============================================================================
await test("circulation_un_clic_ouvre_les_deux", async () => {
  const avant = await J(`({flow:!!__plan.state.opts.flow, overlay:!!__plan.state.opts.overlay,
    panelHidden:document.getElementById("flowpanel").hidden})`);
  ok(!avant.flow && !avant.overlay && avant.panelHidden, `précondition : circulation doit démarrer éteinte, vu ${JSON.stringify(avant)}`);

  await click("#btnFlow");
  const apres = await J(`({flow:!!__plan.state.opts.flow, overlay:!!__plan.state.opts.overlay,
    panelHidden:document.getElementById("flowpanel").hidden,
    pressed:document.getElementById("btnFlow").getAttribute("aria-pressed")})`);
  ok(apres.flow && apres.overlay, `un clic doit activer LES DEUX opts (panneau et ombrage), vu ${JSON.stringify(apres)}`);
  ok(!apres.panelHidden, "le panneau de score doit s'ouvrir");
  ok(apres.pressed === "true", "le bouton doit se marquer actif");
});

// =============================================================================
//  9. circulation_second_clic_ferme_les_deux
// =============================================================================
await test("circulation_second_clic_ferme_les_deux", async () => {
  await click("#btnFlow");
  await click("#btnFlow");
  const apres = await J(`({flow:!!__plan.state.opts.flow, overlay:!!__plan.state.opts.overlay,
    panelHidden:document.getElementById("flowpanel").hidden})`);
  ok(!apres.flow && !apres.overlay, `le second clic doit désactiver LES DEUX, vu ${JSON.stringify(apres)}`);
  ok(apres.panelHidden, "le panneau doit se refermer");
});

// ---- verdict -----------------------------------------------------------------------------------
const bad = results.filter(r => r.fails.length);
console.log("");
if (bad.length) {
  console.log(`FAILURES ${bad.length}/${results.length}:`);
  bad.forEach(r => r.fails.forEach((f: VerdictSonde) => console.log(`  - ${r.name}: ${f}`)));
} else {
  console.log(`OK ${results.length}/${results.length}`);
}
ws.close(); chrome.kill();
try { fs.rmSync(dir, { recursive: true, force: true }); } catch (_) {}
process.exit(bad.length ? 1 : 0);
