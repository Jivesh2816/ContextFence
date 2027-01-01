import type { Metadata } from "next";
import { BarChart, type Bar } from "@/components/bar-chart";
import { Num, NumHead, PageHeader } from "@/components/console-ui";
import { Notice } from "@/components/notice";
import { Term } from "@/components/term";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { agentFindings, graphFindings, outOf, percent, type AgentFindings, type GraphFindings } from "@/lib/findings";
import { readResult, type AgentSummary, type BenchmarkSummary, type StrategyResult } from "@/lib/results";
import { source } from "@/lib/site";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Benchmarks" };

const seconds = (ms: number) => (ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(2)} s`);
const milliseconds = (v: number | null) => (v === null ? "–" : `${Math.round(v)} ms`);
const LATENCY = { warm: "Redis warm", cold: "Redis emptied before each round", redisDown: "Redis stopped" };

export default async function Benchmark() {
  const [sparse, dense] = await Promise.all([readResult<BenchmarkSummary>("sparse", "summary.json"), readResult<BenchmarkSummary>("dense", "summary.json")]);
  const agent = await readResult<AgentSummary>("agent", "summary.json");
  const results = [sparse, dense].filter((r) => r !== null);
  return (
    <>
      <PageHeader title="Benchmarks">
        Recorded experiments, not live data. Three strategies ran the same seeded updates and reads on one machine with a simulated processor.
      </PageHeader>
      {results.length === 0 && (
        <Notice tone="neutral" title="No results here yet">
          <p>Run <code>./scripts/run-benchmark.sh sparse dense</code> to produce them. No example numbers are shown in their place.</p>
        </Notice>
      )}
      <InShort sparse={graphFindings(sparse)} dense={graphFindings(dense)} agent={agentFindings(agent)} />
      {results.map((r) => <Result key={r.profile.name} result={r} />)}
      {agent && <Agent summary={agent} />}
    </>
  );
}

function InShort({ sparse, dense, agent }: { sparse: GraphFindings | null; dense: GraphFindings | null; agent: AgentFindings | null }) {
  if (!sparse || !dense) return null;
  return (
    <section className="mb-14 rounded-xl border bg-card p-6">
      <h2 className="text-xl">In short</h2>
      <ul className="mt-3 max-w-prose list-disc space-y-2 pl-5">
        <li>A plain cache returned obsolete text in {percent(sparse.obsoleteBefore)} (sparse) and {percent(dense.obsoleteBefore)} (dense) of reads that can be judged. ContextFence returned none.</li>
        <li>
          <strong>The dense graph is the unfavourable case.</strong> One update affects {dense.affected.toFixed(0)} of {dense.artifacts} artifacts there. ContextFence
          blocked {percent(dense.blocked, 0)} of reads and ran the processor {dense.runs.toFixed(1)} times per update, against {dense.runsGlobal.toFixed(1)} for rebuilding everything.
          An <a className="link" href={`${source("PROGRESS.md")}#benchmark-runs`}>earlier run</a> had the order of those two reversed.
        </li>
        {agent && (
          <li>An agent that checks again before answering avoided every change made before the check ({outOf(agent.checking)} obsolete). It does not catch a change right after the check ({outOf(agent.after)}) and misses most changes during it ({outOf(agent.during)}).</li>
        )}
        <li>One laptop, synthetic data, simulated processing. The numbers compare strategies and do not predict production.</li>
      </ul>
    </section>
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
    <section>
      <h2 className="text-2xl">Agent answers</h2>
      <p className="mt-2 mb-4 max-w-3xl text-muted-foreground">
        A deterministic agent reads over MCP. The schedule forces each event between its read and its answer, so these are not
        estimates of how often that happens.
      </p>
      <Table className="[&_th]:whitespace-normal [&_td:first-child]:whitespace-normal">
        <TableHeader><TableRow>
          <TableHead>Event</TableHead><TableHead>Agent</TableHead><NumHead>Runs</NumHead><NumHead>Obsolete answers</NumHead><NumHead>Discarded</NumHead>
          <NumHead>No answer</NumHead><NumHead>Check p50</NumHead><NumHead>Check p95</NumHead>
        </TableRow></TableHeader>
        <TableBody>{summary.results.map((r) => (
          <TableRow key={r.scenario + r.strategy}>
            <TableCell>{SCENARIOS[r.scenario] ?? r.scenario}</TableCell><TableCell>{r.strategy === "read_only" ? "trusts its first read" : "revalidates"}</TableCell>
            <Num>{r.runs}</Num><Num>{r.obsoleteAnswers}</Num><Num>{r.discardedAnswers}</Num>
            <Num>{r.abstained}</Num><Num>{milliseconds(r.checkP50Ms)}</Num><Num>{milliseconds(r.checkP95Ms)}</Num>
          </TableRow>))}</TableBody>
      </Table>
      <p className="mt-3 text-sm text-muted-foreground">Commit <code>{summary.environment.commit}</code>. Raw runs are in <a className="link" href={source("benchmarks/results/agent/")}><code>benchmarks/results/agent</code></a>.</p>
    </section>
  );
}

function Result({ result }: { result: BenchmarkSummary }) {
  const { profile: p, environment: e, strategies } = result;
  const bars = (value: (s: StrategyResult) => number | null, detail: (s: StrategyResult) => string): Bar[] =>
    strategies.map((s) => ({ id: s.id, label: s.label, value: value(s), detail: detail(s) }));
  const affected = strategies.find((s) => s.id === "selective")?.affectedPerUpdate;
  return (
    <section className="mb-16">
      <h2 className="text-2xl">{p.name === "sparse" ? "Sparse dependencies" : "Dense dependencies"}</h2>
      <p className="mt-2 text-muted-foreground">
        {p.sources} sources, {p.artifacts} artifacts. One update affects {affected?.toFixed(1)} artifacts on average.
      </p>
      <div className="my-8 grid gap-x-12 gap-y-9 xl:grid-cols-2">
        <BarChart title="Obsolete payloads returned" note="share of payloads that can be judged, lower is better" max={1} format={(v) => percent(v)}
          bars={bars((s) => s.obsoleteRate, (s) => `${s.obsolete} of ${s.eligible}, ${s.excludedOverlapping} ambiguous excluded`)} />
        <BarChart title="Reads answered with current data" note="share of all reads, higher is better" max={1} format={(v) => percent(v)}
          bars={bars((s) => s.currentAvailability, (s) => `repetitions ranged from ${s.currentAvailabilityRange.map((v) => percent(v)).join(" to ")}`)} />
        <BarChart title="Processor executions per update" note="lower is cheaper" format={(v) => v.toFixed(1)}
          bars={bars((s) => s.executionsPerUpdate, (s) => `repetitions ranged from ${s.executionsPerUpdateRange.map((v) => v.toFixed(1)).join(" to ")}`)} />
        <BarChart title="Commit until all affected are fresh, p95" note="lower is better, a cache without checks has no such moment" format={seconds}
          bars={bars((s) => s.recoveryP95Ms, (s) => `median ${s.recoveryP50Ms === null ? "unknown" : seconds(s.recoveryP50Ms)}, ${s.recoverySamples} samples`)} />
      </div>
      <h3 className="mb-2">Counts over {p.repetitions} repetitions</h3>
      <Table>
        <TableHeader><TableRow><TableHead>Strategy</TableHead><NumHead>Reads</NumHead><NumHead>Obsolete</NumHead><NumHead>Eligible</NumHead>
          <NumHead>Blocked as stale</NumHead><NumHead>Missing or unavailable</NumHead><NumHead>Executions per update</NumHead><NumHead>Recovery p95</NumHead></TableRow></TableHeader>
        <TableBody>{strategies.map((s) => (
          <TableRow key={s.id}>
            <TableCell>{s.label}</TableCell><Num>{s.reads}</Num><Num>{s.obsolete}</Num><Num>{s.eligible}</Num>
            <Num>{s.blockedStale}</Num><Num>{s.missing + s.unavailable}</Num>
            <Num>{s.executionsPerUpdate.toFixed(1)}</Num><Num>{s.recoveryP95Ms === null ? "–" : seconds(s.recoveryP95Ms)}</Num>
          </TableRow>))}</TableBody>
      </Table>
      <h3 className="mt-8 mb-2">Guarded read latency over HTTP, sequential requests</h3>
      <Table>
        <TableHeader><TableRow><TableHead>Cache state</TableHead><NumHead>Samples</NumHead><NumHead>p50</NumHead><NumHead><Term id="p95">p95</Term></NumHead><NumHead>p99</NumHead></TableRow></TableHeader>
        <TableBody>{result.guardedReadLatency.map((l) => (
          <TableRow key={l.mode}><TableCell>{LATENCY[l.mode]}</TableCell><Num>{l.samples}</Num><Num>{l.p50Ms} ms</Num>
            <Num>{l.p95Ms} ms</Num><Num>{l.p99Ms} ms</Num></TableRow>))}</TableBody>
      </Table>
      <p className="mt-4 max-w-4xl text-sm text-muted-foreground">
        {p.repetitions} repetitions, {p.updates} updates each, one every {p.update_interval_s} s; {p.readers} readers; {p.executor_threads} executor
        threads; {p.processing_ms} ms per execution; TTL {p.ttl_s} s; seed {p.seed}. {e.cpu}, {e.hostLogicalCpus} logical CPUs, Docker with{" "}
        {e.dockerMemoryGiB} GiB. Commit <code>{e.commit}</code>, {new Date(result.generatedAt).toLocaleDateString("en-CA")}.
        Method and raw reads are in <a className="link" href={source(`benchmarks/results/${p.name}/`)}><code>benchmarks/results/{p.name}</code></a>.
      </p>
    </section>
  );
}
