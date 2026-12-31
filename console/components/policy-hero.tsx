"use client";

import { useGSAP } from "@gsap/react";
import gsap from "gsap";
import { CircleCheck, Clock, FileText, RotateCcw, TriangleAlert } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { cn } from "cn";
import { Button } from "@/components/ui/button";

gsap.registerPlugin(useGSAP);

type Phase = "before" | "changed" | "rebuilt";

const WITH = {
  before: { text: "The clinic closes at 8 PM.", note: "Matches the policy", tone: "good" },
  changed: { text: "I'm updating this answer. One moment.", note: "Old answer blocked", tone: "wait" },
  rebuilt: { text: "The clinic closes at 9 PM.", note: "Rebuilt from the new policy", tone: "good" },
} as const;

/** The whole idea in one interaction: change the document and watch two apps answer the same question. */
export function PolicyHero() {
  const [phase, setPhase] = useState<Phase>("before");
  const root = useRef<HTMLDivElement>(null);
  const changed = phase !== "before";

  useEffect(() => {
    if (phase !== "changed") return;
    const timer = setTimeout(() => setPhase("rebuilt"), 2_600);
    return () => clearTimeout(timer);
  }, [phase]);

  useGSAP(() => {
    const media = gsap.matchMedia();
    media.add("(prefers-reduced-motion: no-preference)", () => {
      if (phase === "changed") {
        gsap.fromTo("[data-new]", { yPercent: 60, opacity: 0 }, { yPercent: 0, opacity: 1, duration: 0.45, ease: "back.out(1.8)" });
        gsap.fromTo("[data-strike]", { scaleX: 0 }, { scaleX: 1, duration: 0.3, ease: "power2.out" });
      }
      if (phase !== "before") gsap.fromTo("[data-with]", { opacity: 0, y: 8 }, { opacity: 1, y: 0, duration: 0.35, delay: phase === "changed" ? 0.35 : 0 });
    });
    return () => media.revert();
  }, { scope: root, dependencies: [phase], revertOnUpdate: true });

  return (
    <div ref={root} className="rounded-xl border bg-card p-5 shadow-sm sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-4">
        <div className="flex items-start gap-3">
          <FileText className="mt-1 size-6 shrink-0 text-primary" aria-hidden />
          <div>
            <p className="text-sm text-muted-foreground">Maple Clinic policy, version {changed ? 2 : 1}</p>
            <p className="flex flex-wrap items-baseline gap-x-3 text-2xl font-bold tracking-tight">
              <span className={cn("relative", changed && "text-muted-foreground")}>
                Closes 8 PM
                {changed && <span data-strike aria-hidden className="absolute inset-x-0 top-1/2 h-0.5 origin-left bg-critical-mark" />}
                {changed && <span className="sr-only"> (no longer valid)</span>}
              </span>
              {changed && <span data-new>9 PM</span>}
            </p>
          </div>
        </div>
        {phase === "before"
          ? <Button size="lg" onClick={() => setPhase("changed")}>Change it to 9 PM</Button>
          : <Button size="lg" variant="outline" onClick={() => setPhase("before")}><RotateCcw />Start over</Button>}
      </div>
      <p className="mt-6 mb-3 text-sm text-muted-foreground">Then a patient asks two AI apps: “When does the clinic close?”</p>
      <div className="grid gap-4 sm:grid-cols-2" aria-live="polite">
        <Answer title="Without ContextFence" text="The clinic closes at 8 PM." tone={changed ? "bad" : "good"} note={changed ? "Outdated, and nobody can tell" : "Matches the policy"} />
        <Answer title="With ContextFence" own {...WITH[phase]} />
      </div>
      <p className="mt-4 text-xs text-muted-foreground">Illustration with a fictional clinic, not a live system.</p>
    </div>
  );
}

const TONES = {
  good: { Icon: CircleCheck, className: "text-good" }, bad: { Icon: TriangleAlert, className: "text-critical" }, wait: { Icon: Clock, className: "text-warning" },
};

function Answer({ title, text, note, tone, own = false }: { title: string; text: string; note: string; tone: keyof typeof TONES; own?: boolean }) {
  const { Icon, className } = TONES[tone];
  return (
    <div>
      <p className={cn("mb-1.5 text-sm font-semibold", own && "text-primary")}>{title}</p>
      <div data-with={own ? "" : undefined}>
        <p className={cn("min-h-19 rounded-2xl rounded-bl-sm bg-secondary px-4 py-3", own && "border-2 border-primary bg-card")}>{text}</p>
        <p className={cn("mt-2 flex items-center gap-1.5 text-sm font-medium", className)}><Icon className="size-4" aria-hidden />{note}</p>
      </div>
    </div>
  );
}
