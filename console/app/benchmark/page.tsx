import { BarChart, type Bar } from "@/components/bar-chart";
import { readResult, type AgentSummary, type BenchmarkSummary, type StrategyResult } from "@/lib/results";

export const dynamic = "force-dynamic";

const percent = (v: number) => `${(v * 100).toFixed(1)}%`;
const seconds = (ms: number) => (ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(2)} s`);
const LATENCY = { warm: "Redis warm", cold: "Redis emptied before each round", redisDown: "Redis stopped" };

export default async function Benchmark() {
  const results = (await Promise.all(["sparse", "dense"].map((name) => readResult<BenchmarkSummary>(name, "summary.json"))))
    .filter((r) => r !== null);
  const agent = await readResult<AgentSummary>("agent", "summary.json");
  return (
    <>
      <h1>Benchmark</h1>
      <p className="lede">
        Recorded experiment, not live data. Three strategies ran the same seeded updates and reads on one machine with a simulated processor.
      </p>
      {results.length === 0 && <p className="empty">No results yet. Run <code>./scripts/run-benchmark.sh sparse dense</code> to produce them.</p>}
      {results.map((r) => <Result key={r.profile.name} result={r} />)}
      {agent && <Agent summary={agent} />}
    </>
  );
}

const SCENARIOS: Record<string, string> = {
  no_update: "Nothing changes",
  update_before_check: "The source changes while the answer is prepared",
  one_of_two_changes: "One of two contexts changes",
  same_sources_rebuilt: "A new revision from the same sources",
  database_down: "PostgreSQL is down at the check",
  overlapping_update: "Not covered: the update runs during the check",
  update_after_check: "Not covered: the source changes after the check",
};

function Agent({ summary }: { summary: AgentSummary }) {
  return (
    <section className="result">
      <h2>Agent answers</h2>
      <p className="muted">
        A deterministic agent reads over MCP. The schedule forces each event between its read and its answer, so these are not
        estimates of how often that happens.
      </p>
      <div className="scroll">
        <table>
          <thead><tr><th>Event</th><th>Agent</th><th className="num">Runs</th><th className="num">Obsolete answers</th><th className="num">Discarded</th>
            <th className="num">No answer</th><th className="num">Check p50</th><th className="num">Check p95</th></tr></thead>
          <tbody>{summary.results.map((r) => (
            <tr key={r.scenario + r.strategy}>
              <td>{SCENARIOS[r.scenario] ?? r.scenario}</td><td>{r.strategy === "read_only" ? "trusts its first read" : "revalidates"}</td>
              <td className="num">{r.runs}</td><td className="num">{r.obsoleteAnswers}</td><td className="num">{r.discardedAnswers}</td>
              <td className="num">{r.abstained}</td><td className="num">{milliseconds(r.checkP50Ms)}</td><td className="num">{milliseconds(r.checkP95Ms)}</td>
            </tr>))}</tbody>
        </table>
      </div>
      <p className="muted small">Commit <code>{summary.environment.commit}</code>. Raw runs are in <code>benchmarks/results/agent</code>.</p>
    </section>
  );
}

const milliseconds = (v: number | null) => (v === null ? "–" : `${Math.round(v)} ms`);

function Result({ result }: { result: BenchmarkSummary }) {
  const { profile: p, environment: e, strategies } = result;
  const bars = (value: (s: StrategyResult) => number | null, detail: (s: StrategyResult) => string): Bar[] =>
    strategies.map((s) => ({ id: s.id, label: s.label, value: value(s), detail: detail(s) }));
  const affected = strategies.find((s) => s.id === "selective")?.affectedPerUpdate;
  return (
    <section className="result">
      <h2>{p.name === "sparse" ? "Sparse dependencies" : "Dense dependencies"}</h2>
      <p className="muted">
        {p.sources} sources, {p.artifacts} artifacts. One update affects {affected?.toFixed(1)} artifacts on average.
      </p>
      <div className="charts">
        <BarChart title="Obsolete payloads returned" note="share of payloads that can be judged, lower is better" max={1} format={percent}
          bars={bars((s) => s.obsoleteRate, (s) => `${s.obsolete} of ${s.eligible}, ${s.excludedOverlapping} ambiguous excluded`)} />
        <BarChart title="Reads answered with current data" note="share of all reads, higher is better" max={1} format={percent}
          bars={bars((s) => s.currentAvailability, (s) => `repetitions ranged from ${s.currentAvailabilityRange.map(percent).join(" to ")}`)} />
        <BarChart title="Processor executions per update" note="lower is cheaper" format={(v) => v.toFixed(1)}
          bars={bars((s) => s.executionsPerUpdate, (s) => `repetitions ranged from ${s.executionsPerUpdateRange.map((v) => v.toFixed(1)).join(" to ")}`)} />
        <BarChart title="Commit until all affected are fresh, p95" note="lower is better" format={seconds}
          bars={bars((s) => s.recoveryP95Ms, (s) => `median ${s.recoveryP50Ms === null ? "unknown" : seconds(s.recoveryP50Ms)}, ${s.recoverySamples} samples`)} />
      </div>
      <div className="scroll">
        <table>
          <caption>Counts over {p.repetitions} repetitions</caption>
          <thead><tr><th>Strategy</th><th className="num">Reads</th><th className="num">Obsolete</th><th className="num">Eligible</th>
            <th className="num">Blocked as stale</th><th className="num">Missing or unavailable</th><th className="num">Executions per update</th><th className="num">Recovery p95</th></tr></thead>
          <tbody>{strategies.map((s) => (
            <tr key={s.id}>
              <td>{s.label}</td><td className="num">{s.reads}</td><td className="num">{s.obsolete}</td><td className="num">{s.eligible}</td>
              <td className="num">{s.blockedStale}</td><td className="num">{s.missing + s.unavailable}</td>
              <td className="num">{s.executionsPerUpdate.toFixed(1)}</td><td className="num">{s.recoveryP95Ms === null ? "–" : seconds(s.recoveryP95Ms)}</td>
            </tr>))}</tbody>
        </table>
        <table>
          <caption>Guarded read latency over HTTP, sequential requests</caption>
          <thead><tr><th>Cache state</th><th className="num">Samples</th><th className="num">p50</th><th className="num">p95</th><th className="num">p99</th></tr></thead>
          <tbody>{result.guardedReadLatency.map((l) => (
            <tr key={l.mode}><td>{LATENCY[l.mode]}</td><td className="num">{l.samples}</td><td className="num">{l.p50Ms} ms</td>
              <td className="num">{l.p95Ms} ms</td><td className="num">{l.p99Ms} ms</td></tr>))}</tbody>
        </table>
      </div>
      <p className="muted small">
        {p.repetitions} repetitions, {p.updates} updates each, one every {p.update_interval_s} s; {p.readers} readers; {p.executor_threads} executor
        threads; {p.processing_ms} ms per execution; TTL {p.ttl_s} s; seed {p.seed}. {e.cpu}, {e.hostLogicalCpus} logical CPUs, Docker with{" "}
        {e.dockerMemoryGiB} GiB. Commit <code>{e.commit}</code>, {new Date(result.generatedAt).toLocaleDateString("en-CA")}. Raw reads
        are in <code>benchmarks/results/{p.name}</code>.
      </p>
    </section>
  );
}
