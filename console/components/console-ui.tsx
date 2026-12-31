import type { ReactNode } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { TableCell, TableHead } from "@/components/ui/table";

export function PageHeader({ title, children }: { title: string; children: ReactNode }) {
  return <div className="mb-8 max-w-3xl"><h1 className="text-3xl">{title}</h1><p className="mt-2 text-muted-foreground">{children}</p></div>;
}

export function Panel({ title, note, children }: { title: string; note?: ReactNode; children: ReactNode }) {
  return (
    <section className="mb-10 min-w-0">
      <h2 className="text-xl">{title}</h2>
      {note && <p className="mt-1 max-w-3xl text-sm text-muted-foreground">{note}</p>}
      <div className="mt-3">{children}</div>
    </section>
  );
}

/** Shows loading, failure and emptiness as three different things, and data only when there is some. */
export function Load<T>({ from, empty, isEmpty, children }: {
  from: { data: T | null; error: string | null }; empty?: ReactNode; isEmpty?: (data: T) => boolean; children: (data: T) => ReactNode;
}) {
  if (from.error) return <p role="alert" className="rounded-lg border border-critical-mark/50 bg-critical-soft px-4 py-3">{from.error}</p>;
  if (from.data === null) return <div role="status"><span className="sr-only">Loading</span><Skeleton className="h-28 w-full" /></div>;
  if (isEmpty?.(from.data)) return <p className="rounded-lg border border-dashed border-input px-4 py-6 text-muted-foreground">{empty}</p>;
  return children(from.data);
}

export const Num = ({ children }: { children: ReactNode }) => <TableCell className="text-right tabular-nums">{children}</TableCell>;
export const NumHead = ({ children }: { children: ReactNode }) => <TableHead className="text-right">{children}</TableHead>;

/** Technical fields behind a disclosure. Missing values are said to be missing. */
export function Facts({ items }: { items: [ReactNode, ReactNode][] }) {
  return (
    <dl className="grid gap-x-6 gap-y-1.5 text-sm sm:grid-cols-[max-content_minmax(0,1fr)]">
      {items.map(([name, value], i) => (
        <div key={i} className="contents"><dt className="text-muted-foreground">{name}</dt><dd className="mb-1.5 wrap-anywhere sm:mb-0">{value ?? <span className="text-muted-foreground">not recorded</span>}</dd></div>
      ))}
    </dl>
  );
}

export const dateTime = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleString([], { hour12: false }) : null);
export const duration = (ms: number | null) =>
  ms === null ? null : ms < 1000 ? `${ms.toFixed(ms < 10 ? 1 : 0)} ms` : `${(ms / 1000).toFixed(1)} s`;
