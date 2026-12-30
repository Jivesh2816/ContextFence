export interface Bar { id: "ttl" | "global" | "selective"; label: string; value: number | null; detail: string }

/** One measure, one axis starting at zero, one bar per strategy. Colors follow the strategy, not the rank. */
export function BarChart({ title, note, bars, format, max }: {
  title: string; note: string; bars: Bar[]; format: (value: number) => string; max?: number;
}) {
  const top = max ?? Math.max(...bars.map((b) => b.value ?? 0), Number.EPSILON);
  return (
    <figure className="chart">
      <figcaption><strong>{title}</strong><span>{note}</span></figcaption>
      {bars.map((bar) => (
        <div key={bar.id} className="bar-row" title={`${bar.label}: ${bar.detail}`}>
          <span className="bar-label">{bar.label}</span>
          <div className="bar-track">
            <span className={`bar ${bar.id}`} style={{ width: `${((bar.value ?? 0) / top) * 100}%` }} aria-hidden />
            <span className="bar-value">{bar.value === null ? "cannot be measured" : format(bar.value)}</span>
          </div>
        </div>
      ))}
    </figure>
  );
}
