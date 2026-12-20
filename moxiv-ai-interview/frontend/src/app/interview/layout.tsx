import { ShieldCheck } from "lucide-react";
import { Logo } from "@/components/layout/logo";
import { AuroraBg } from "@/components/shared/aurora-bg";

export default function InterviewLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="relative flex min-h-screen flex-col">
      {/* The live room paints its own full-bleed stage over this. */}
      <AuroraBg />
      <header className="flex h-16 items-center justify-between border-b border-border/60 px-6 backdrop-blur-sm">
        <Logo />
        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          <ShieldCheck className="h-4 w-4 text-success" />
          Secure interview session
        </div>
      </header>
      <main className="flex flex-1 flex-col">{children}</main>
    </div>
  );
}
