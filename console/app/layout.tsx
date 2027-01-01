import type { Metadata } from "next";
import type { ReactNode } from "react";
import { SiteHeader } from "@/components/site-header";
import { THEME_SCRIPT } from "@/components/theme-toggle";
import { TooltipProvider } from "@/components/ui/tooltip";
import "./globals.css";

export const metadata: Metadata = {
  title: { default: "ContextFence: stop AI from reusing outdated information", template: "%s | ContextFence" },
  description: "ContextFence tracks what your AI's saved answers were built from, blocks them when a source changes, and rebuilds only what is affected.",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head><script dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} /></head>
      <body>
        <TooltipProvider delayDuration={150}>
          <SiteHeader />
          {children}
        </TooltipProvider>
      </body>
    </html>
  );
}
