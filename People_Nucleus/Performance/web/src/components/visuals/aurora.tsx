/**
 * The aurora behind every page (A-82): three slow lights in the logo's red
 * and plum, and a fine grain. Pure CSS (globals.css, "Aurora glass"); it
 * sits under all content and is never behind text without glass between.
 */
export function Aurora() {
  return (
    <div aria-hidden className="aurora">
      <span className="aurora-1" />
      <span className="aurora-2" />
      <span className="aurora-3" />
    </div>
  );
}
