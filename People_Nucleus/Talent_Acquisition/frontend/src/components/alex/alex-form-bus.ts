/**
 * A tiny bus so Alex (a global component) can drive the New Requisition form.
 * Alex calls fillRequisition()/submitRequisition(); the form subscribes with
 * onFillRequisition()/onSubmitRequisition(). Values sent before the form mounts
 * are queued and delivered on mount (so "open a requisition for X" pre-fills it).
 */
type Fields = Record<string, any>;

let pendingFill: Fields | null = null;
let pendingSubmit = false;
const fillListeners = new Set<(f: Fields) => void>();
const submitListeners = new Set<() => void>();

export function fillRequisition(fields: Fields) {
  if (!fields || !Object.keys(fields).length) return;
  if (fillListeners.size) fillListeners.forEach((l) => l(fields));
  else pendingFill = { ...(pendingFill || {}), ...fields };
}

export function onFillRequisition(cb: (f: Fields) => void): () => void {
  fillListeners.add(cb);
  if (pendingFill) { const p = pendingFill; pendingFill = null; cb(p); }
  return () => { fillListeners.delete(cb); };
}

export function submitRequisition() {
  if (submitListeners.size) submitListeners.forEach((l) => l());
  else pendingSubmit = true;
}

export function onSubmitRequisition(cb: () => void): () => void {
  submitListeners.add(cb);
  if (pendingSubmit) { pendingSubmit = false; setTimeout(cb, 400); } // let queued fills apply first
  return () => { submitListeners.delete(cb); };
}

// ── Conversational requisition: let the tour / voice Alex type into the chat ──
const chatListeners = new Set<(text: string) => void>();
let pendingChat: string[] = [];
export function sendRequisitionChat(text: string) {
  if (chatListeners.size) chatListeners.forEach((l) => l(text));
  else pendingChat.push(text);
}
export function onRequisitionChat(cb: (text: string) => void): () => void {
  chatListeners.add(cb);
  if (pendingChat.length) { const p = pendingChat; pendingChat = []; p.forEach(cb); }
  return () => { chatListeners.delete(cb); };
}

// ── The chat talks back: each reply, so voice Alex can say it aloud ──────────
// `final` is false while more is coming in the same turn (e.g. "let me draft the
// JD" before the draft lands), so Alex waits instead of listening for an answer.
export type ChatPhase = "chat" | "review" | "done";
export type ChatReply = { text: string; phase: ChatPhase; final: boolean; error?: boolean };
const replyListeners = new Set<(r: ChatReply) => void>();
export function announceChatReply(r: ChatReply) { replyListeners.forEach((l) => l(r)); }
export function onChatReply(cb: (r: ChatReply) => void): () => void {
  replyListeners.add(cb);
  return () => { replyListeners.delete(cb); };
}

// Where the open chat is (null when the page isn't mounted).
let chatPhase: ChatPhase | null = null;
export function setRequisitionChatPhase(p: ChatPhase | null) { chatPhase = p; }
export function requisitionChatPhase(): ChatPhase | null { return chatPhase; }

/** In review, these words mean "approve the drafted requisition". A bare "yes"
 *  or "perfect" counts only as the whole reply ("fine, but make it senior" is a tweak). */
export const APPROVE_RE =
  /\b(approv\w*|publish|go ahead|looks (good|great|fine)|ship it|that'?s (good|fine|great)|raise it|submit it|all good|no (more )?changes?)\b|^\s*(yes|yeah|yep|ok(ay)?|sure|fine|great|perfect|done)( please| thanks| thank you)?[\s.!]*$/i;

// Reset the conversation back to the greeting (the tour starts a fresh demo).
const resetListeners = new Set<() => void>();
export function resetRequisitionChat() { pendingChat = []; resetListeners.forEach((l) => l()); }
export function onResetRequisitionChat(cb: () => void): () => void {
  resetListeners.add(cb);
  return () => { resetListeners.delete(cb); };
}

// The chat announces the requisition it just created, so the tour can open it.
const createdListeners = new Set<(req: any) => void>();
export function announceRequisition(req: any) { createdListeners.forEach((l) => l(req)); }
export function onRequisitionCreated(cb: (req: any) => void): () => void {
  createdListeners.add(cb);
  return () => { createdListeners.delete(cb); };
}

// Drop a ready-made replacement conversation into the chat (pulled card + drafted
// JD + review phase) using a requisition the tour pre-warmed in the background, so
// the guided tour shows the result instantly instead of waiting ~20s for the draft.
export type ReviewInject = { userText: string; sayText: string; pulled: any; req: any; competencies?: any };
const reviewListeners = new Set<(p: ReviewInject) => void>();
export function showRequisitionReview(p: ReviewInject) { reviewListeners.forEach((l) => l(p)); }
export function onShowRequisitionReview(cb: (p: ReviewInject) => void): () => void {
  reviewListeners.add(cb);
  return () => { reviewListeners.delete(cb); };
}
