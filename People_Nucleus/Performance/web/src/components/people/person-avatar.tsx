import { cn } from "@/lib/utils";
import { initials } from "@/lib/people";

/**
 * Initials in a quiet disc. Decorative: the name is always written beside it,
 * so screen readers skip it.
 */
export function PersonAvatar({
  name,
  size = "md",
  tone = "neutral",
  className,
}: {
  name: string;
  size?: "sm" | "md" | "lg";
  /** "you" marks the signed-in person, in the logo's purple. */
  tone?: "neutral" | "you";
  className?: string;
}) {
  return (
    <span
      aria-hidden
      dir="auto"
      className={cn(
        "inline-flex shrink-0 items-center justify-center rounded-full font-medium select-none",
        tone === "neutral" && "bg-secondary text-secondary-foreground",
        tone === "you" && "bg-brand-purple-tint text-brand-purple",
        size === "sm" && "size-6 text-xs",
        size === "md" && "size-8 text-xs",
        size === "lg" && "size-11 text-sm",
        className,
      )}
    >
      {initials(name)}
    </span>
  );
}
