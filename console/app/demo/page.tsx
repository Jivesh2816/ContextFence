import type { Metadata } from "next";
import { LiveDemoPage } from "@/components/live-demo-page";
import { SiteFooter } from "@/components/site-footer";

export const metadata: Metadata = { title: "Live demo", description: "Force a race between a slow worker and a policy change on a real, local ContextFence." };

export default function Demo() {
  return (
    <>
      <main id="main" className="mx-auto w-full max-w-7xl px-5 py-10 sm:px-8"><LiveDemoPage /></main>
      <SiteFooter />
    </>
  );
}
