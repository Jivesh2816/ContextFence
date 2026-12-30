"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { createContext, useContext, type ReactNode } from "react";
import type { Workspace } from "@/lib/types";
import { usePoll } from "@/lib/use-poll";

const WorkspaceContext = createContext<Workspace | null>(null);

const NAV = [
  ["/", "Overview"], ["/graph", "Dependencies"], ["/activity", "Jobs and timeline"], ["/demo", "Race demo"], ["/benchmark", "Benchmark"],
] as const;

/** API path inside the selected workspace, or null while none is selected. */
export function useWorkspacePath(path: string): string | null {
  const workspace = useContext(WorkspaceContext);
  return workspace ? `workspaces/${workspace.id}/${path}` : null;
}

export function useWorkspaceHref() {
  const workspace = useContext(WorkspaceContext);
  return (path: string) => (workspace ? `${path}?ws=${workspace.id}` : path);
}

export function useWorkspace() {
  return useContext(WorkspaceContext);
}

export function Shell({ children }: { children: ReactNode }) {
  const { data: workspaces, error } = usePoll<Workspace[]>("workspaces");
  const pathname = usePathname();
  const router = useRouter();
  const wanted = useSearchParams().get("ws");
  const selected = workspaces?.find((w) => w.id === wanted) ?? (wanted ? null : workspaces?.[0]) ?? null;
  const href = (path: string) => (selected ? `${path}?ws=${selected.id}` : path);

  return (
    <WorkspaceContext value={selected}>
      <header className="top">
        <Link href={href("/")} className="brand">ContextFence</Link>
        <nav aria-label="Main">
          {NAV.map(([path, label]) => (
            <Link key={path} href={href(path)} aria-current={pathname === path ? "page" : undefined}>{label}</Link>
          ))}
        </nav>
        <label className="picker">
          <span>Workspace</span>
          <select value={selected?.id ?? ""} disabled={!workspaces?.length}
            onChange={(e) => router.push(`${pathname.startsWith("/artifacts/") ? "/graph" : pathname}?ws=${e.target.value}`)}>
            {!selected && <option value="">None yet</option>}
            {workspaces?.map((w) => <option key={w.id} value={w.id}>{w.slug}</option>)}
          </select>
        </label>
      </header>
      <main>
        {error && <p className="notice critical" role="alert">{error}</p>}
        {children}
      </main>
    </WorkspaceContext>
  );
}

export function NoWorkspace() {
  return (
    <p className="empty">
      No workspace selected. <Link href="/demo">Seed the fictional clinic example</Link> or run <code>./scripts/run-demo.sh</code>.
    </p>
  );
}
