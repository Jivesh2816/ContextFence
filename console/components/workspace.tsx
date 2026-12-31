"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { createContext, useContext, type ReactNode } from "react";
import type { Workspace } from "@/lib/types";
import { usePoll } from "@/lib/use-poll";
import { Notice } from "./notice";
import { Skeleton } from "./ui/skeleton";

type State = "loading" | "unreachable" | "empty" | "unknown" | "ready";
interface Value { state: State; workspace: Workspace | null; workspaces: Workspace[]; error: string | null }

const WorkspaceContext = createContext<Value>({ state: "loading", workspace: null, workspaces: [], error: null });

export function WorkspaceProvider({ children }: { children: ReactNode }) {
  const { data, error } = usePoll<Workspace[]>("workspaces");
  const wanted = useSearchParams().get("ws");
  const workspace = data?.find((w) => w.id === wanted) ?? (wanted ? null : data?.[0]) ?? null;
  const state: State = error ? "unreachable" : !data ? "loading" : workspace ? "ready" : wanted ? "unknown" : "empty";
  return <WorkspaceContext value={{ state, workspace, workspaces: data ?? [], error }}>{children}</WorkspaceContext>;
}

export const useWorkspaceState = () => useContext(WorkspaceContext);
export const useWorkspace = () => useContext(WorkspaceContext).workspace;

/** API path inside the selected workspace, or null while none is selected. */
export function useWorkspacePath(path: string): string | null {
  const workspace = useWorkspace();
  return workspace ? `workspaces/${workspace.id}/${path}` : null;
}

export function useWorkspaceHref() {
  const workspace = useWorkspace();
  return (path: string) => (workspace ? `${path}?ws=${workspace.id}` : path);
}

export function WorkspacePicker() {
  const { workspace, workspaces } = useWorkspaceState();
  const pathname = usePathname();
  const router = useRouter();
  return (
    <label className="block text-sm">
      <span className="text-muted-foreground">Workspace</span>
      <select className="mt-1 h-9 w-full rounded-md border border-input bg-card px-2 disabled:opacity-60" value={workspace?.id ?? ""}
        disabled={!workspaces.length}
        onChange={(e) => router.push(`${pathname.startsWith("/artifacts/") ? "/artifacts" : pathname}?ws=${e.target.value}`)}>
        {!workspace && <option value="">None selected</option>}
        {workspaces.map((w) => <option key={w.id} value={w.id}>{w.slug}</option>)}
      </select>
    </label>
  );
}

/** Shows its children only when there is a workspace to look at, and otherwise says why not. */
export function WorkspaceGate({ children }: { children: ReactNode }) {
  const { state, error } = useWorkspaceState();
  if (state === "ready") return children;
  if (state === "loading") return <Loading label="Connecting to ContextFence" />;
  if (state === "unreachable") {
    return (
      <Notice tone="critical" title="ContextFence is not answering">
        <p>{error} Nothing is shown, because nothing can be confirmed. This page tries again every two seconds.</p>
        <p className="mt-2">To start it, run <code>docker compose up -d</code> in the repository. The <Link className="link" href="/walkthrough">illustrated walkthrough</Link> works without it.</p>
      </Notice>
    );
  }
  return (
    <Notice tone="neutral" title={state === "unknown" ? "This workspace does not exist here" : "No workspace yet"}>
      <p>
        {state === "unknown" ? "Pick another one from the list, or create a new example. " : "There is nothing to look at until something is registered. "}
        <Link className="link" href="/demo">Create the fictional clinic example</Link> or run <code>./scripts/run-demo.sh</code>.
      </p>
    </Notice>
  );
}

export function Loading({ label }: { label: string }) {
  return (
    <div role="status" className="space-y-3">
      <span className="sr-only">{label}</span>
      <Skeleton className="h-8 w-56" /><Skeleton className="h-24 w-full" /><Skeleton className="h-48 w-full" />
    </div>
  );
}
