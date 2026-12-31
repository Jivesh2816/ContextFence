import type { Metadata } from "next";
import { SiteFooter } from "@/components/site-footer";
import { Walkthrough } from "@/components/walkthrough";

export const metadata: Metadata = {
  title: "Guided walkthrough",
  description: "Seven steps that show how an outdated AI answer is blocked, rebuilt and checked again. No technical knowledge needed.",
};

export default async function WalkthroughPage({ searchParams }: { searchParams: Promise<{ mode?: string }> }) {
  return (
    <>
      <main id="main" className="mx-auto w-full max-w-7xl px-5 py-10 sm:px-8">
        <Walkthrough startLive={(await searchParams).mode === "live"} />
      </main>
      <SiteFooter />
    </>
  );
}
