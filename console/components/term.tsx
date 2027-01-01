"use client";

import { useState, type ReactNode } from "react";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { GLOSSARY, type TermId } from "@/lib/glossary";

/** A technical word with its explanation on hover, focus and tap. */
export function Term({ id, children }: { id: TermId; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <Tooltip open={open} onOpenChange={setOpen}>
      <TooltipTrigger type="button" onPointerDown={(e) => e.preventDefault()} onClick={(e) => { e.preventDefault(); setOpen(true); }}
        className="cursor-help text-left font-[inherit] underline decoration-muted-foreground/60 decoration-dotted underline-offset-4">
        {children}
      </TooltipTrigger>
      <TooltipContent className="max-w-72 text-sm leading-snug" sideOffset={4}>{GLOSSARY[id]}</TooltipContent>
    </Tooltip>
  );
}
