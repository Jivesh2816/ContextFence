"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { CONSOLE_NAV, isCurrentConsolePage } from "@/lib/site";
import { useWorkspaceHref, WorkspacePicker } from "./workspace";

export function ConsoleNav() {
  const pathname = usePathname();
  const href = useWorkspaceHref();
  return (
    <aside className="border-b py-4 lg:sticky lg:top-15 lg:h-[calc(100dvh-3.75rem)] lg:overflow-y-auto lg:border-b-0 lg:py-10">
      <WorkspacePicker />
      <nav aria-label="Console" className="mt-4 flex flex-wrap gap-x-1 gap-y-0.5 lg:mt-6 lg:flex-col">
        {CONSOLE_NAV.map((item) => (
          <Link key={item.href} href={href(item.href)} aria-current={isCurrentConsolePage(pathname, item.href) ? "page" : undefined}
            className="rounded-md px-2.5 py-1.5 text-[15px] text-muted-foreground hover:text-foreground aria-[current]:bg-secondary aria-[current]:font-semibold aria-[current]:text-foreground lg:px-3">
            {item.label}
          </Link>
        ))}
      </nav>
    </aside>
  );
}
