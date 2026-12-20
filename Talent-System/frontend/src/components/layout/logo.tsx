import { cn } from "@/lib/utils";

/**
 * JazzWorld brand mark + the Nucleus product name. The source JPEG has a white
 * square around the circle, so it is clipped to a circle (and nudged up in
 * scale) — otherwise white corners show on dark backgrounds.
 */
export function Logo({
  className, showWordmark = true, size = 34, wordmarkClassName, onDark = false,
}: { className?: string; showWordmark?: boolean; size?: number; wordmarkClassName?: string; onDark?: boolean }) {
  return (
    <div className={cn("flex items-center gap-2.5", className)}>
      <span
        className={cn("relative inline-block shrink-0 overflow-hidden rounded-full ring-2",
          onDark ? "ring-white/30" : "ring-primary/25")}
        style={{ width: size, height: size, boxShadow: onDark ? "0 2px 12px -2px rgba(0,0,0,0.5)" : "0 2px 10px -2px hsl(var(--brand) / 0.45)" }}
      >
        <img src="/jazzworld_logo.jpeg" alt="JazzWorld" className="h-full w-full scale-[1.14] object-cover" />
      </span>
      {showWordmark && (
        <span className={cn("flex flex-col leading-none", wordmarkClassName)}>
          <span className={cn("text-[17px] font-extrabold tracking-tight",
            onDark ? "text-white" : "text-jazz-gradient")}>Nucleus</span>
          <span className={cn("mt-0.5 text-[8.5px] font-semibold uppercase tracking-[0.2em]",
            onDark ? "text-white/65" : "text-muted-foreground")}>
            by JazzWorld
          </span>
        </span>
      )}
    </div>
  );
}
