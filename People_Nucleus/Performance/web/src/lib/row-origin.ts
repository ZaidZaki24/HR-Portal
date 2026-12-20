/**
 * Which table row a side panel was opened from (A-102), so the panel can
 * grow out of it. A row records itself when it is pressed; a panel opening
 * within a moment takes that box, or else the row holding the focus (a
 * keyboard open). Screen positions only; nothing about the row's data.
 */
type Box = { top: number; height: number };

let pressed: (Box & { at: number }) | null = null;

export function rememberRow(row: Element) {
  const box = row.getBoundingClientRect();
  pressed = { top: box.top, height: box.height, at: performance.now() };
}

export function takeRowOrigin(): Box | null {
  const recent = pressed && performance.now() - pressed.at < 800;
  const box = recent ? pressed : null;
  pressed = null;
  if (box) return { top: box.top, height: box.height };
  const row = document.activeElement?.closest('[data-slot="table-row"]');
  if (!row) return null;
  const focused = row.getBoundingClientRect();
  return { top: focused.top, height: focused.height };
}
