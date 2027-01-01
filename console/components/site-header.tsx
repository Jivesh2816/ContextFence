"use client";

import { ExternalLink, Fence, Menu } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { isCurrentSection, REPO, SITE_NAV } from "@/lib/site";
import { ThemeToggle } from "./theme-toggle";

export function SiteHeader() {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const current = (href: string) => (isCurrentSection(pathname, href) ? "page" : undefined);
  return (
    <header className="sticky top-0 z-40 border-b bg-background/95 backdrop-blur-sm">
      <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:left-3 focus:top-3 focus:z-50 focus:rounded-md focus:bg-card focus:px-3 focus:py-2">
        Skip to content
      </a>
      <div className="mx-auto flex h-15 max-w-7xl items-center gap-6 px-5 sm:px-8">
        <Link href="/" className="flex items-center gap-2 text-lg font-bold tracking-tight">
          <Fence className="size-5 text-primary" aria-hidden />ContextFence
        </Link>
        <nav aria-label="Main" className="hidden flex-1 items-center gap-1 lg:flex">
          {SITE_NAV.map(({ href, label }) => (
            <Link key={href} href={href} aria-current={current(href)}
              className="rounded-md px-3 py-1.5 text-[15px] text-muted-foreground hover:text-foreground aria-[current]:bg-secondary aria-[current]:font-semibold aria-[current]:text-foreground">
              {label}
            </Link>
          ))}
        </nav>
        <div className="ml-auto flex items-center gap-1">
          <Button asChild variant="ghost" className="hidden lg:inline-flex">
            <a href={REPO} target="_blank" rel="noreferrer">GitHub <ExternalLink /></a>
          </Button>
          <ThemeToggle />
          <Sheet open={open} onOpenChange={setOpen}>
            <SheetTrigger asChild>
              <Button variant="ghost" size="icon" className="lg:hidden" aria-label="Open menu"><Menu /></Button>
            </SheetTrigger>
            <SheetContent>
              <SheetHeader>
                <SheetTitle>ContextFence</SheetTitle>
                <SheetDescription className="sr-only">Pages of this site</SheetDescription>
              </SheetHeader>
              <nav aria-label="Menu" className="flex flex-col px-4">
                {SITE_NAV.map(({ href, label }) => (
                  <Link key={href} href={href} aria-current={current(href)} onClick={() => setOpen(false)}
                    className="border-b py-3 text-lg aria-[current]:font-bold aria-[current]:text-primary">{label}</Link>
                ))}
                <a href={REPO} target="_blank" rel="noreferrer" className="flex items-center gap-2 py-3 text-lg">
                  GitHub <ExternalLink className="size-4" />
                </a>
              </nav>
            </SheetContent>
          </Sheet>
        </div>
      </div>
    </header>
  );
}
