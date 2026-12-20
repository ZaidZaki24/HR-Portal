import Image from "next/image";

import logo from "@/assets/logo.png";
import { cn } from "@/lib/utils";

export function Logo({
  className,
  company,
  showWordmark = true,
}: {
  className?: string;
  company?: string;
  showWordmark?: boolean;
}) {
  return (
    <div className={cn("flex items-center gap-2.5", className)}>
      {/* Served as-is: it's small, and the offline build has no image optimiser to rely on. */}
      <Image src={logo} alt="" width={32} height={32} className="h-8 w-8 shrink-0" unoptimized priority />

      {showWordmark && (
        <span className="text-[15px] font-semibold tracking-tight text-foreground">
          {company ? `${company} ` : ""}
          <span className="text-muted-foreground">AI Interview</span>
        </span>
      )}
    </div>
  );
}
