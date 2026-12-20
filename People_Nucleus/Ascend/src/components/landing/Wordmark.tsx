import clsx from "clsx";

/* ==================================================================== *
 * ASCEND, set as a wordmark, beside the JazzWorld mark.
 *
 * Light weight, wide tracking, uppercase — the opening screen and the
 * page navigation use the identical treatment so the curtain lifting
 * feels like the same object shrinking into the corner rather than one
 * logo being swapped for another.
 *
 * The JazzWorld mark is sized in em, so it scales with whatever text size
 * the wordmark is set at, everywhere it appears.
 *
 * letter-spacing adds a trailing gap after the final letter, which
 * pushes a centred wordmark visibly off-axis. The negative right margin
 * takes that gap back.
 * ==================================================================== */

export function Wordmark({
  className,
  tracking = "0.24em",
  weight = 250,
  style,
  logo = true,
}: {
  className?: string;
  tracking?: string;
  weight?: number;
  style?: React.CSSProperties;
  /** Show the JazzWorld mark before the name. */
  logo?: boolean;
}) {
  return (
    <span className={clsx("inline-flex items-center gap-[0.6em] font-display uppercase leading-none", className)}>
      {logo ? <JazzWorldMark className="h-[1.75em] w-[1.75em]" /> : null}
      <span
        style={{
          letterSpacing: tracking,
          marginRight: `-${tracking}`,
          fontWeight: weight,
          ...style,
        }}
      >
        Ascend
      </span>
    </span>
  );
}

/** The JazzWorld logo on its own — for tight spots such as a collapsed rail. */
export function JazzWorldMark({ className }: { className?: string }) {
  return (
    // A fixed brand asset, shown small; next/image would add nothing here.
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src="/brand/jazzworld.png"
      alt="JazzWorld"
      width={295}
      height={295}
      className={clsx("inline-block shrink-0 rounded-full", className)}
      draggable={false}
    />
  );
}
