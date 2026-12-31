"use client";

import { Button } from "@/components/ui/button";

export default function ErrorPage({ reset }: { reset: () => void }) {
  return (
    <main id="main" className="container-page py-24">
      <h1 className="text-3xl">This page stopped working</h1>
      <p className="mt-3 mb-6 text-muted-foreground">Something failed while drawing it. Nothing in ContextFence was changed.</p>
      <Button onClick={reset}>Load the page again</Button>
    </main>
  );
}
