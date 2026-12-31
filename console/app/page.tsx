import { ArrowRight, Ban, BookOpen, ChartNoAxesColumn, FileText, GitBranch, LayoutDashboard, ListChecks, MessageSquareText, Play, RefreshCw, Route, ShieldX, Timer } from "lucide-react";
import Link from "next/link";
import { redirect } from "next/navigation";
import type { ReactNode } from "react";
import { BarChart } from "@/components/bar-chart";
import { PolicyHero } from "@/components/policy-hero";
import { SiteFooter } from "@/components/site-footer";
import { Button } from "@/components/ui/button";
import { agentFindings, graphFindings, outOf, percent } from "@/lib/findings";
import { readResult, type AgentSummary, type BenchmarkSummary } from "@/lib/results";
import { REPO } from "@/lib/site";

export const dynamic = "force-dynamic";

export default async function Home({ searchParams }: { searchParams: Promise<{ ws?: string | string[] }> }) {
  // The console overview used to live here. Old links with a workspace still find it.
  const { ws } = await searchParams;
  if (typeof ws === "string") redirect(`/console?ws=${encodeURIComponent(ws)}`);
  return (
    <>
      <main id="main">
        <section className="container-page grid items-center gap-x-14 gap-y-10 pt-12 pb-20 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.05fr)] lg:pt-20">
          <div>
            <h1 className="text-4xl sm:text-5xl">When the facts change, your AI should notice.</h1>
            <p className="mt-5 text-lg text-muted-foreground">
              AI apps answer from saved pieces of your documents. ContextFence remembers which document each piece came from. When one changes,
              it blocks everything made from the old text until it has been rebuilt.
            </p>
            <div className="mt-8 flex flex-wrap gap-3">
              <Button asChild size="lg"><Link href="/walkthrough">Take the walkthrough<ArrowRight /></Link></Button>
              <Button asChild size="lg" variant="outline"><Link href="/demo">Try the live demo</Link></Button>
            </div>
          </div>
          <PolicyHero />
        </section>
        <Why />
        <SameAfternoon />
        <Protection />
        <Measured />
        <Limits />
        <Explore />
      </main>
      <SiteFooter />
    </>
  );
}

function Section({ title, lead, children, tinted = false }: { title: string; lead?: ReactNode; children: ReactNode; tinted?: boolean }) {
  return (
    <section className={tinted ? "border-y bg-card" : undefined}>
      <div className="container-page py-16 sm:py-20">
        <h2 className="max-w-3xl text-3xl sm:text-4xl">{title}</h2>
        {lead && <p className="mt-4 max-w-3xl text-lg text-muted-foreground">{lead}</p>}
        <div className="mt-10">{children}</div>
      </div>
    </section>
  );
}

function Why() {
  const chain = [
    { Icon: FileText, title: "The document", text: "“Open until 9 PM”", note: "Someone updated it", old: false },
    { Icon: ListChecks, title: "A summary of it", text: "“Open until 8 PM”", note: "Written before the change", old: true },
    { Icon: MessageSquareText, title: "A saved answer", text: "“We close at 8 PM”", note: "Made from the summary", old: true },
  ];
  return (
    <Section tinted title="Why AI apps give outdated answers"
      lead="Reading every document again for every question is slow and expensive. So AI apps save what they worked out. Those copies don't know when the original changes.">
      <ol className="grid gap-4 md:grid-cols-3 md:gap-10">
        {chain.map(({ Icon, title, text, note, old }, i) => (
          <li key={title} className={`relative rounded-lg border p-5 ${old ? "border-warning-mark/60 bg-warning-soft" : "bg-background"}`}>
            <p className="flex items-center gap-2 font-semibold"><Icon className="size-5" aria-hidden />{title}</p>
            <p className="mt-3 text-xl font-bold tracking-tight">{text}</p>
            <p className={`mt-1 text-sm ${old ? "font-medium text-warning" : "text-muted-foreground"}`}>{note}</p>
            {i < 2 && <ArrowRight className="absolute top-1/2 -right-8 hidden size-6 -translate-y-1/2 text-muted-foreground md:block" aria-hidden />}
          </li>
        ))}
      </ol>
      <p className="mt-8 max-w-3xl">
        <strong>It gets worse with slow jobs.</strong> A background job that read the old document can finish after the change. It then saves an
        old answer over a new one.
      </p>
    </Section>
  );
}

/** Not to scale on purpose, and labelled that way: it shows the order of events, not a measurement. */
function SameAfternoon() {
  const lanes = [
    { name: "The policy says", parts: [["8 PM", 38, "plain"], ["9 PM", 62, "plain"]] },
    { name: "Without ContextFence", parts: [["Answers 8 PM", 38, "good"], ["Still answers 8 PM", 44, "bad"], ["9 PM", 18, "good"]] },
    { name: "With ContextFence", parts: [["Answers 8 PM", 38, "good"], ["Blocked", 17, "wait"], ["Answers 9 PM", 45, "good"]] },
  ] as const;
  const look = {
    plain: "bg-secondary text-secondary-foreground", good: "bg-good-soft text-good", bad: "bg-critical-soft text-critical", wait: "bg-warning-soft text-warning",
  };
  return (
    <Section title="The same change, with and without ContextFence"
      lead="Without it, the old answer stays until the saved copy happens to expire. With it, the old answer stops at the first question asked after the change.">
      <div className="space-y-5">
        {lanes.map(({ name, parts }) => (
          <div key={name} className="grid gap-x-6 gap-y-1.5 md:grid-cols-[12rem_minmax(0,1fr)] md:items-center">
            <p className="font-semibold">{name}</p>
            <ol className="flex gap-0.5">
              {parts.map(([label, width, kind]) => (
                <li key={label} style={{ width: `${width}%` }} className={`flex min-h-13 items-center rounded-sm px-2 text-sm leading-tight font-semibold sm:px-4 ${look[kind]}`}>{label}</li>
              ))}
            </ol>
          </div>
        ))}
        <div className="grid gap-x-6 md:grid-cols-[12rem_minmax(0,1fr)]">
          <span />
          <p className="flex text-sm text-muted-foreground">
            <span className="w-[38%]" />
            <span className="border-l-2 border-foreground pl-2">The policy changes here. Drawn to explain, not to scale.</span>
          </p>
        </div>
      </div>
      <p className="mt-8 max-w-3xl text-muted-foreground">
        The price is the yellow part: for a while there is no answer instead of an old one.
      </p>
    </Section>
  );
}

function Protection() {
  const parts = [
    { Icon: GitBranch, title: "It keeps the family tree", text: "Every saved piece carries a list of the documents behind it and the exact version of each." },
    { Icon: Ban, title: "It blocks old answers", text: "Each time an app asks, the versions are compared first. If one is behind, the app gets “out of date” instead of the text." },
    { Icon: ShieldX, title: "It refuses late results", text: "A slow job has to prove that it used the current version. If the document changed meanwhile, its result is thrown away." },
    { Icon: RefreshCw, title: "It rebuilds only what is affected", text: "A change to the clinic's policy rebuilds the clinic's answers. The store's answers are left alone." },
    { Icon: Timer, title: "It lets AI agents check again", text: "Right before replying, an agent can ask whether the exact text it used is still current, and start over if not." },
  ];
  return (
    <Section tinted title="How ContextFence protects an app">
      <ul className="grid gap-x-12 gap-y-9 md:grid-cols-2">
        {parts.map(({ Icon, title, text }) => (
          <li key={title} className="grid grid-cols-[2.75rem_minmax(0,1fr)] gap-x-4">
            <span className="grid size-11 place-items-center rounded-lg bg-secondary text-primary"><Icon className="size-5" aria-hidden /></span>
            <div><h3 className="text-lg">{title}</h3><p className="mt-1 text-muted-foreground">{text}</p></div>
          </li>
        ))}
        <li className="flex items-center"><Link className="link" href="/learn">See the parts it is made of</Link></li>
      </ul>
    </Section>
  );
}

async function Measured() {
  const [sparse, dense, agentRuns] = await Promise.all([
    readResult<BenchmarkSummary>("sparse", "summary.json"), readResult<BenchmarkSummary>("dense", "summary.json"), readResult<AgentSummary>("agent", "summary.json"),
  ]);
  const few = graphFindings(sparse);
  const many = graphFindings(dense);
  const agent = agentFindings(agentRuns);
  if (!sparse || !dense || !few || !many) {
    return (
      <Section title="What was measured">
        <p className="text-muted-foreground">The result files are not available here, so no numbers are shown. They are in the <a className="link" href={`${REPO}/tree/main/benchmarks/results`}>repository</a>.</p>
      </Section>
    );
  }
  const bars = (r: BenchmarkSummary) => r.strategies.map((s) => ({ id: s.id, label: s.label, value: s.obsoleteRate, detail: `${s.obsolete} of ${s.eligible} payloads` }));
  return (
    <Section title="What was measured"
      lead="Three ways to run the same system, with the same changes and the same questions. The first is a common shortcut: keep saved answers for a few seconds and hope.">
      <div className="grid gap-x-14 gap-y-10 lg:grid-cols-2">
        <BarChart title="Outdated answers, when few pieces share a document" note={`One change affects about ${few.affected.toFixed(0)} of ${few.artifacts} pieces. Lower is better.`} max={1} format={(v) => percent(v)} bars={bars(sparse)} />
        <BarChart title="Outdated answers, when many pieces share a document" note={`One change affects about ${many.affected.toFixed(0)} of ${many.artifacts} pieces. Lower is better.`} max={1} format={(v) => percent(v)} bars={bars(dense)} />
      </div>
      <div className="mt-12 grid gap-x-14 gap-y-8 lg:grid-cols-2">
        <div>
          <h3 className="text-xl">What it costs</h3>
          <p className="mt-2 text-muted-foreground">
            Blocked questions get no answer until the rebuild is done. With few shared documents, {percent(few.current)} of questions still got a
            current answer. With many, only {percent(many.current)} did, and {percent(many.blocked, 0)} were blocked.
          </p>
          <p className="mt-3 text-muted-foreground">
            In that second case, rebuilding selectively saved almost no work: {many.runs.toFixed(1)} processing runs per change, against {many.runsGlobal.toFixed(1)} for rebuilding everything.
          </p>
        </div>
        {agent && (
          <div>
            <h3 className="text-xl">With an AI agent that checks again</h3>
            <p className="mt-2 text-muted-foreground">
              The policy was changed on purpose between reading and answering. An agent that trusted its first read gave {outOf(agent.trusting)} outdated answers. One that checked again gave {outOf(agent.checking)}.
            </p>
            <p className="mt-3 text-muted-foreground">
              When the change came right after that last check, {outOf(agent.after)} answers were outdated. ContextFence does not close this gap.
            </p>
          </div>
        )}
      </div>
      <p className="mt-10 max-w-3xl text-sm text-muted-foreground">
        Recorded on one laptop with {sparse.profile.artifacts} synthetic pieces and simulated AI processing. These numbers compare three approaches. They do not predict a production system.{" "}
        <Link className="link" href="/benchmark">See all results and methods</Link>
      </p>
    </Section>
  );
}

function Limits() {
  return (
    <Section tinted title="What it does not promise">
      <ul className="grid max-w-5xl gap-x-12 gap-y-5 md:grid-cols-2">
        <li><strong>Not that the document is right.</strong> If the policy itself is wrong, a current answer is wrong too.</li>
        <li><strong>Not that the AI understood it.</strong> A model can still misread text that is perfectly up to date.</li>
        <li><strong>Not that nothing changes later.</strong> A change after the last check and before the reply goes unnoticed.</li>
        <li><strong>Not protection for copies elsewhere.</strong> An app that keeps the text and never asks again is on its own.</li>
      </ul>
    </Section>
  );
}

function Explore() {
  const places = [
    { href: "/walkthrough", Icon: Route, title: "Guided walkthrough", text: "Seven steps, no technical knowledge needed. Works without installing anything." },
    { href: "/demo", Icon: Play, title: "Live demo", text: "Cause the problem yourself on a real system running on your computer." },
    { href: "/console", Icon: LayoutDashboard, title: "Engineering console", text: "Dependencies, jobs, refused results and blocked reads as they happen." },
    { href: "/benchmark", Icon: ChartNoAxesColumn, title: "Benchmarks", text: "Every measured number, the method and the unfavourable cases." },
    { href: "/learn", Icon: BookOpen, title: "Learn", text: "How it works, component by component, with links to the code." },
    { href: `${REPO}#readme`, Icon: GitBranch, title: "GitHub documentation", text: "Setup, API, design document and source code." },
  ];
  return (
    <Section title="Look closer">
      <ul className="grid gap-px overflow-hidden rounded-xl border bg-border sm:grid-cols-2 lg:grid-cols-3">
        {places.map(({ href, Icon, title, text }) => (
          <li key={href} className="bg-card">
            <Link href={href} className="group block h-full p-5 hover:bg-secondary">
              <span className="flex items-center gap-2 text-lg font-bold tracking-tight"><Icon className="size-5 text-primary" aria-hidden />{title}</span>
              <span className="mt-1 block text-muted-foreground">{text}</span>
            </Link>
          </li>
        ))}
      </ul>
    </Section>
  );
}
