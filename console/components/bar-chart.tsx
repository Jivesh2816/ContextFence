import { cn } from "cn";

export interface Bar { id: "ttl" | "global" | "selective"; label: string; value: number | null; detail: string }

const COLOR = { selective: "bg-(--series-1)", ttl: "bg-(--series-2)", global: "bg-(--series-3)" };

/** One measure, one axis starting at zero, one bar per strategy. Colors follow the strategy, not the rank. */
export function BarChart({ title, note, bars, format, max }: {
  title: string; note: string; bars: Bar[]; format: (value: number) => string; max?: number;
}) {
  const top = max ?? Math.max(...bars.map((b) => b.value ?? 0), Number.EPSILON);
  return (
    <figure>
      <figcaption className="mb-3"><strong className="block">{title}</strong><span className="text-sm text-muted-foreground">{note}</span></figcaption>
      {bars.map((bar) => (
        <div key={bar.id} title={`${bar.label}: ${bar.detail}`} className="grid items-center gap-x-3 rounded py-1 text-sm hover:bg-muted sm:grid-cols-[14rem_minmax(0,1fr)]">
          <span>{bar.label}</span>
          <div className="flex items-center gap-2 border-l border-input pr-19">
            <span aria-hidden className={cn("h-4 flex-none rounded-r", COLOR[bar.id])} style={{ width: `${((bar.value ?? 0) / top) * 100}%` }} />
            <span className="font-semibold whitespace-nowrap">{bar.value === null ? "not measured" : format(bar.value)}</span>
          </div>
        </div>
      ))}
    </figure>
  );
}
