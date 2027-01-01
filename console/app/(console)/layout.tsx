import { Suspense, type ReactNode } from "react";
import { ConsoleNav } from "@/components/console-nav";
import { WorkspaceProvider } from "@/components/workspace";

export default function ConsoleLayout({ children }: { children: ReactNode }) {
  return (
    <Suspense>
      <WorkspaceProvider>
        <div className="mx-auto grid w-full max-w-7xl gap-x-10 px-5 sm:px-8 lg:grid-cols-[12rem_minmax(0,1fr)]">
          <ConsoleNav />
          <main id="main" className="min-w-0 py-8 lg:border-l lg:py-10 lg:pl-10">{children}</main>
        </div>
      </WorkspaceProvider>
    </Suspense>
  );
}
