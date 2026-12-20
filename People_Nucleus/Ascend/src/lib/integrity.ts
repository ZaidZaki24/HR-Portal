/* ==================================================================== *
 * Assessment integrity rules.
 *
 * A web page cannot stop someone switching tabs or apps — that is the
 * operating system's, not the page's. What it can do is require fullscreen,
 * notice the moment the candidate leaves, block copying and pasting, and
 * make leaving costly: warnings, then the paper ends and is flagged. The
 * count is kept on the server, so reloading the page does not reset it.
 * ==================================================================== */

export type IntegrityKind =
  // Serious — count towards the limit.
  | "tab_hidden"
  | "window_blur"
  | "fullscreen_exit"
  | "multiple_tabs"
  | "reload"
  // Blocked attempts — logged for the record, not counted.
  | "copy"
  | "paste"
  | "context_menu"
  | "shortcut";

export const SERIOUS: IntegrityKind[] = ["tab_hidden", "window_blur", "fullscreen_exit", "multiple_tabs", "reload"];

export const ALL_KINDS: IntegrityKind[] = [...SERIOUS, "copy", "paste", "context_menu", "shortcut"];

/** Violations allowed before the paper ends. The one that reaches it ends it. */
export const MAX_VIOLATIONS = 3;

export const INTEGRITY_LABEL: Record<IntegrityKind, string> = {
  tab_hidden: "Switched tab or minimised the browser",
  window_blur: "Switched to another window or app",
  fullscreen_exit: "Left fullscreen",
  multiple_tabs: "Opened the assessment in a second tab",
  reload: "Reloaded or reopened the page mid-assessment",
  copy: "Tried to copy",
  paste: "Tried to paste",
  context_menu: "Tried to open the right-click menu",
  shortcut: "Used a blocked keyboard shortcut",
};
