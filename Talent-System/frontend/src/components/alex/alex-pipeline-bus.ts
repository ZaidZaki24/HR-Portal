/**
 * A tiny bus so Alex / the guided tour can drive the Pipeline board reliably
 * (opening a candidate drawer, switching its tab) without simulating fragile DOM
 * clicks on draggable cards. The pipeline Board subscribes with onOpenCandidate /
 * the drawer Profile with onCandidateTab.
 */
type Tab = "profile" | "screening" | "culture" | "timeline";

const openListeners = new Set<(cid: string) => void>();
const tabListeners = new Set<(tab: Tab) => void>();
const moveListeners = new Set<(cid: string, stage: string) => void>();
let pendingTab: Tab | null = null;

export function moveCandidate(cid: string, stage: string) {
  if (!cid) return;
  moveListeners.forEach((l) => l(cid, stage));
}
export function onMoveCandidate(cb: (cid: string, stage: string) => void): () => void {
  moveListeners.add(cb);
  return () => { moveListeners.delete(cb); };
}

export function openCandidate(cid: string) {
  if (!cid) return;
  openListeners.forEach((l) => l(cid));
}
export function onOpenCandidate(cb: (cid: string) => void): () => void {
  openListeners.add(cb);
  return () => { openListeners.delete(cb); };
}

export function setCandidateTab(tab: Tab) {
  if (tabListeners.size) tabListeners.forEach((l) => l(tab));
  else pendingTab = tab; // drawer not mounted yet — apply on mount
}
export function onCandidateTab(cb: (tab: Tab) => void): () => void {
  tabListeners.add(cb);
  if (pendingTab) { const p = pendingTab; pendingTab = null; cb(p); }
  return () => { tabListeners.delete(cb); };
}
