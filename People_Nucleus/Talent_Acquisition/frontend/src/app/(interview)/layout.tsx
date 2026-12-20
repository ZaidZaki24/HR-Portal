import { Logo } from "@/components/layout/logo";
import { ShieldCheck } from "lucide-react";
import { AuroraBg } from "@/components/shared/aurora-bg";

export default function InterviewLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="relative flex min-h-screen flex-col">
      {/* The live room paints its own full-bleed stage; this sits behind the
          waiting-room / device / identity / consent steps. */}
      <AuroraBg />
      <header className="flex h-16 items-center justify-between border-b border-white/10 px-6 backdrop-blur-sm">
        <Logo />
        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          <ShieldCheck className="h-4 w-4 text-success" />
          Secure interview session · encrypted
        </div>
      </header>
      <main className="flex flex-1 flex-col">{children}</main>
    </div>
  );
}
