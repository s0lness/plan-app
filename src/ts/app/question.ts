import { $ } from "../noyau/dom.ts";

let repondre: ((oui: boolean) => void) | null = null;

function fermer(oui: boolean): void {
  const dlg = $("ask");
  if (dlg) dlg.hidden = true;
  const r = repondre;
  repondre = null;
  r?.(oui);
}

export function brancherQuestion(): void {
  const dlg = $("ask");
  if (!dlg) return;
  $("askYes")?.addEventListener("click", () => fermer(true));
  $("askNo")?.addEventListener("click", () => fermer(false));
  dlg.addEventListener("pointerdown", (e) => { if (e.target === dlg) fermer(false); });
  window.addEventListener("keydown", (e) => {
    if (dlg.hidden) return;
    if (e.key === "Escape") { e.preventDefault(); fermer(false); }
    e.stopPropagation();
  }, true);
}

function ouvrir(titre: string, detail: string, oui: string | null): Promise<boolean> {
  const dlg = $("ask"), t = $("askTitle"), d = $("askDetail"), y = $("askYes"), n = $("askNo");
  if (!dlg || !t || !d || !y || !n) return Promise.resolve(false);
  repondre?.(false);
  t.textContent = titre;
  d.textContent = detail;
  d.hidden = !detail;
  y.hidden = oui === null;
  y.textContent = oui ?? "";
  n.textContent = oui === null ? "OK" : "Cancel";
  dlg.hidden = false;
  n.focus();
  return new Promise((r) => { repondre = r; });
}

export const demander = (titre: string, detail: string, oui: string): Promise<boolean> => ouvrir(titre, detail, oui);
export const prevenir = (titre: string, detail = ""): void => { void ouvrir(titre, detail, null); };
