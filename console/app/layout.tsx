import type { Metadata } from "next";
import { Suspense, type ReactNode } from "react";
import { Shell } from "@/components/shell";
import "./globals.css";

export const metadata: Metadata = {
  title: "ContextFence console",
  description: "Freshness, lineage and rebuild state of registered AI artifacts",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body><Suspense><Shell>{children}</Shell></Suspense></body>
    </html>
  );
}
