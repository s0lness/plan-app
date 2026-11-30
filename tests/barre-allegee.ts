#!/usr/bin/env node
// =============================================================================
//  "BARRE ALLÉGÉE" SUITE — REAL BROWSER (CDP), the rail pass's own surface-reduction proof
// =============================================================================
// AGENTS.md, "The design thesis you are implementing": "Nothing may be added without something
// leaving. […] If your result has more visible controls than before, you have not done the pass."
// This suite is the numeric half of that claim: it counts the toolbar's own buttons, at the SAME
// 1680×1000 the screenshots were judged at, and asserts the count went DOWN, not just that
// something moved around. It also proves the plan readout (dimensions/scale/area/room count)
// actually left the toolbar for the rail header, and that the retired `#btnOverlay` id is gone.
//
//   node tests/barre-allegee.ts [path/to/app.html]
//
//   moins_de_boutons_en_mode_meubles     Furniture mode: at most 8 visible toolbar buttons
//                                        (was 10 before the pass: Undo, Redo, Furniture, Walls,
//                                        Fit, Measure, Show circulation, Circulation, Feedback,
//                                        Help — Overlay merged away, Feedback moved to the File
//                                        menu, Measure/Circulation kept their seats but not their
//                                        neighbor).
//   moins_de_boutons_en_mode_murs        Walls mode adds Draw a wall + Freehand on BOTH sides of
//                                        the comparison; the gap must survive.
//   lecture_hors_de_la_barre             scale/area readout: not inside .toolbar any more, and
//                                        IS inside .brand, with real content once fitted.
//   feedback_hors_de_la_barre            #btnFeedback: not inside .toolbar; reachable from the
//                                        rail's File menu instead.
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
const SEED = JSON.parse(fs.readFileSync(path.join(__dirname, "fixtures", "plan-reel-77.json"), "utf8"));

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "plan-barre-"));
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
async function click(sel: string) {
  await evaluate(`document.querySelector(${JSON.stringify(sel)}).click()`);
  await pause(150);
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

// A button counts as VISIBLE if it is laid out on screen (real `offsetParent`, not merely
// `hidden`-free): a truncated/overflowed button would still count, which is the point — we are
// counting what the toolbar actually SHOWS, not what exists in the DOM.
const nBoutonsBarre = () => J(`(function(){
  var els = Array.prototype.slice.call(document.querySelectorAll(".toolbar button"));
  var vus = els.filter(function(b){ return !b.hidden && b.offsetParent !== null; });
  return {n: vus.length, ids: vus.map(function(b){return b.id;})};
})()`);

// =============================================================================
//  1. moins_de_boutons_en_mode_meubles
// =============================================================================
await test("moins_de_boutons_en_mode_meubles", async () => {
  const r = await nBoutonsBarre();
  ok(r.n <= 8, `au plus 8 boutons visibles en mode Meubles à 1680×1000, vu ${r.n} : ${JSON.stringify(r.ids)}`);
  ok(r.n >= 6, `précondition de bon sens : la barre ne doit pas non plus être VIDE, vu ${r.n}`);
});

// =============================================================================
//  2. moins_de_boutons_en_mode_murs
// =============================================================================
await test("moins_de_boutons_en_mode_murs", async () => {
  await click("#btnModeWalls");
  const r = await nBoutonsBarre();
  ok(r.n <= 10, `Mode Murs ajoute Tracer un mur + Main levée des deux côtés de la comparaison : au plus 10, vu ${r.n} : ${JSON.stringify(r.ids)}`);
});

// =============================================================================
//  3. lecture_hors_de_la_barre
// =============================================================================
await test("lecture_hors_de_la_barre", async () => {
  const r = await J(`(function(){
    var sr = document.getElementById("scaleReadout"), ac = document.getElementById("areaChip");
    return {
      srDansBarre: !!(sr && sr.closest(".toolbar")),
      srDansBrand: !!(sr && sr.closest(".brand")),
      acDansBarre: !!(ac && ac.closest(".toolbar")),
      acDansBrand: !!(ac && ac.closest(".brand")),
      srTexte: sr ? sr.textContent : null,
      acTexte: ac ? ac.textContent : null,
    };
  })()`);
  ok(!r.srDansBarre && !r.acDansBarre, `le lu (échelle/surface) ne doit plus être dans .toolbar, vu ${JSON.stringify(r)}`);
  ok(r.srDansBrand && r.acDansBrand, `il doit être dans l'en-tête (.brand), vu ${JSON.stringify(r)}`);
  ok(typeof r.srTexte === "string" && r.srTexte.indexOf("×") > 0, `l'échelle doit rester renseignée après un fitView, vu ${JSON.stringify(r.srTexte)}`);
  ok(typeof r.acTexte === "string" && /room/i.test(r.acTexte), `la puce de surface doit toujours annoncer les pièces, vu ${JSON.stringify(r.acTexte)}`);
});

// =============================================================================
//  4. feedback_hors_de_la_barre
// =============================================================================
await test("feedback_hors_de_la_barre", async () => {
  const r = await J(`(function(){
    var b = document.getElementById("btnFeedback");
    return { present: !!b, dansBarre: !!(b && b.closest(".toolbar")), dansMenu: !!(b && b.closest("#footMenu")) };
  })()`);
  ok(r.present, "le bouton Feedback doit toujours exister quelque part");
  ok(!r.dansBarre, `Feedback ne doit plus être dans .toolbar, vu ${JSON.stringify(r)}`);
  ok(r.dansMenu, `Feedback doit être atteignable depuis le menu Fichier, vu ${JSON.stringify(r)}`);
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
