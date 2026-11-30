// src/ts/mesure/distances.ts — THE DISTANCES TOGGLE.
//
// The owner's own words: "Measure is not very useful as it is; it should be a toggle so that as
// soon as you select something, wall or furniture, it measures what is next to it." The two-click
// tape (`mesure.ts`, `#mchip`) is kept exactly as it was — `tests/textes-lisibles.ts` exercises it
// DIRECTLY through the sonde (`__plan.setMeasureMode`/`measureClickApt`), never through a button —
// but its toolbar seat (`#btnMeasure`) is ABSORBED here: the id stays, the click now cycles THIS
// feature instead. Nothing about "keep the id working" breaks: the button still does something
// useful on every click, it is simply a more useful something.
//
// THREE STATES, cycled by one click, exactly what the owner asked to be able to find:
//   off  -> nothing painted (today's baseline before ever touching the button).
//   sel  -> the SELECTED wall or piece (Furniture or Walls mode) gets the same look `D` already
//           draws on hold (`gestes/guides.ts`), except it now STAYS as long as the selection
//           does, because a toggle — unlike a held key — is discoverable.
//   all  -> every wall and every non-wall-mounted piece gets the same treatment at once: an
//           architect's "dimension everything" pass over the whole plan.
//
// WHY A SEPARATE CONTAINER, NOT `.guides`. `.guides` is wiped by `clearGuides()` from a dozen call
// sites across every gesture's exit path (drag end, wall drag end, opening drag end, undo…),
// almost always called RIGHT AFTER a `render()` that would have just repainted it — the two are
// choreographed for the MOMENTARY hold-`D` guide, which is meant to vanish the instant the key is
// released or the gesture ends. A persistent overlay painted into that same class would be wiped
// by the very first gesture exit and never redrawn until the next fully unrelated render. `.dist-
// guides` is therefore its own container, rebuilt every render from `apresRendu` (like the measure
// tape and the Circulation overlay already are), and never touched by `clearGuides()`.
//
// COST: a full "all" pass is O(pieces² + walls) — the same per-item math `drawGuides` already
// does, just looped. On the household's real plan (47 pieces, 22 walls) and even the 300-object
// synthetic one used elsewhere in this suite, that's low four figures of comparisons: trivial next
// to a frame budget, so unlike Circulation's `liveAnalyze` this needs no throttling.
//
// RUNTIME-ONLY, NOT A PERSONAL SETTING: like `measureMode()` before it, the state resets to "off"
// on reload. A toggle that silently reactivates itself across sessions would repaint someone's
// screen with dimensions they never asked for this time.

import type { Contexte } from "../app/contexte.ts";
import type { Meuble, Mur } from "../partage/plan.ts";
import { $ } from "../noyau/dom.ts";
import { isWallMount, pieceVisible } from "../catalogue/catalogue.ts";
import { pieceById, v5WallById } from "../app/contexte.ts";
import { focusEl } from "../rendu/calque.ts";
import { appendPieceGuideEls, appendWallGuideEls } from "../gestes/guides.ts";

export type DistMode = "off" | "sel" | "all";

let _mode: DistMode = "off";

export const distMode = (): DistMode => _mode;

const LABELS: Record<DistMode, string> = {
  off: "Distances",
  sel: "Distances: selection",
  all: "Distances: whole plan",
};
const TITLES: Record<DistMode, string> = {
  off: "Distances: off. Click to show the distances of what's selected.",
  sel: "Distances of the current selection. Click to dimension the whole plan.",
  all: "The whole plan is dimensioned. Click to turn distances off.",
};

function nextMode(m: DistMode): DistMode {
  return m === "off" ? "sel" : (m === "sel" ? "all" : "off");
}

function distContainer(ctx: Contexte, create: boolean): HTMLElement | null {
  const host = focusEl(ctx);
  if (!host) return null;
  let cont = host.querySelector<HTMLElement>(".dist-guides");
  if (!cont && create) { cont = document.createElement("div"); cont.className = "dist-guides"; host.appendChild(cont); }
  return cont;
}

/** Removes the overlay entirely (mode "off", or no plan mounted). */
function clearDistanceOverlay(ctx: Contexte): void {
  focusEl(ctx)?.querySelectorAll(".dist-guides").forEach((n) => n.remove());
}

function currentPieceOrWall(ctx: Contexte): { piece?: Meuble; wall?: Mur } {
  if (ctx.wallsMode) {
    const id = ctx.ihm.selWall;
    if (id != null) { const w = v5WallById(ctx, id); if (w) return { wall: w }; }
    return {};
  }
  const id = ctx.selection.primaire;
  if (id != null) { const p = pieceById(ctx, id); if (p && !isWallMount(p.type)) return { piece: p }; }
  return {};
}

/** Repaints the overlay for the current mode and selection. Cheap for "sel", still cheap for "all". */
function redrawDistanceOverlay(ctx: Contexte): void {
  if (_mode === "off") { clearDistanceOverlay(ctx); return; }
  const cont = distContainer(ctx, true);
  if (!cont) return;
  cont.innerHTML = "";
  if (_mode === "sel") {
    const { piece, wall } = currentPieceOrWall(ctx);
    if (piece) appendPieceGuideEls(ctx, piece, cont, null);
    else if (wall) appendWallGuideEls(ctx, wall, cont);
    return;
  }
  const P = ctx.etat.plan;
  // Skip whatever a hidden LAYER already hides from the plan (Furniture/Lighting/Sockets, css/02
  // options): "all" dimensions what is on screen, not what the layer toggles chose to hide.
  const calques = ctx.etat.opts;
  ((P && P.pieces) || []).forEach((p) => {
    if (!isWallMount(p.type) && pieceVisible(p, calques)) appendPieceGuideEls(ctx, p, cont, null);
  });
  ((P && P.walls) || []).forEach((w) => appendWallGuideEls(ctx, w, cont));
}

function syncButton(): void {
  const b = $("btnMeasure");
  if (!b) return;
  b.setAttribute("aria-pressed", _mode === "off" ? "false" : "true");
  b.classList.toggle("pri", _mode !== "off");
  b.title = TITLES[_mode];
  const lab = b.querySelector<HTMLElement>(".tb-label");
  if (lab) lab.textContent = LABELS[_mode];
  const pill = $("distPill");
  if (pill) {
    pill.hidden = _mode === "off";
    pill.textContent = _mode === "sel" ? "selection" : (_mode === "all" ? "all" : "");
  }
}

export function setDistMode(ctx: Contexte, m: DistMode): void {
  if (m === _mode) return;
  _mode = m;
  syncButton();
  redrawDistanceOverlay(ctx);
  if (m !== "off") ctx.crochets.showHint?.("distances");
}

export function brancherDistances(ctx: Contexte): void {
  syncButton();
  $("btnMeasure")?.addEventListener("click", () => { setDistMode(ctx, nextMode(_mode)); });
  const avant = ctx.crochets.apresRendu;
  ctx.crochets.apresRendu = (): void => { avant?.(); redrawDistanceOverlay(ctx); };
}
