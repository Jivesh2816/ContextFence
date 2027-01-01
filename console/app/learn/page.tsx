import type { Metadata } from "next";
import type { CSSProperties, ReactNode } from "react";
import { ArchitectureDiagram } from "@/components/architecture-diagram";
import { FenceLab } from "@/components/fence-lab";
import { SiteFooter } from "@/components/site-footer";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { FILES } from "@/lib/architecture";
import { agentFindings, outOf, type AgentFindings } from "@/lib/findings";
import { readResult, type AgentSummary } from "@/lib/results";
import { source } from "@/lib/site";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Learn", description: "How ContextFence works, component by component, with links to the code." };

const TOPICS = [
  ["parts", "The parts"], ["change", "When a source changes"], ["numbers", "Three numbers and a revision"], ["stores", "PostgreSQL and Redis"],
  ["workers", "Workers and leases"], ["agents", "Agents, MCP and tracing"], ["gap", "The remaining gap"],
] as const;

export default async function Learn() {
  const agent = agentFindings(await readResult<AgentSummary>("agent", "summary.json"));
  return (
    <>
      <main id="main" className="mx-auto grid w-full max-w-7xl gap-x-12 px-5 py-10 sm:px-8 lg:grid-cols-[13rem_minmax(0,1fr)]">
        <div className="lg:col-start-2">
          <h1 className="text-3xl sm:text-4xl">How ContextFence works</h1>
          <p className="mt-2 max-w-3xl text-lg text-muted-foreground">
            Every section describes the code as it is and links to it. New to the topic? The <a className="link" href="/walkthrough">walkthrough</a> comes first.
          </p>
        </div>
        <nav aria-label="On this page" className="mt-6 lg:sticky lg:top-24 lg:row-span-2 lg:row-start-1 lg:mt-0 lg:self-start">
          <ul className="flex flex-wrap gap-x-5 gap-y-1.5 lg:flex-col">
            {TOPICS.map(([id, label]) => <li key={id}><a href={`#${id}`} className="text-muted-foreground hover:text-foreground hover:underline underline-offset-4">{label}</a></li>)}
          </ul>
        </nav>
        <div className="mt-12 min-w-0 space-y-20">
          <Topic id="parts" lead="Select a component. Solid lines are calls, dashed lines are optional ones. PostgreSQL is outlined because it alone decides what is current.">
            <ArchitectureDiagram />
          </Topic>
          <Topic id="change" lead="Reads are safe after the first step. Everything that follows only makes the answer available again."><Change /></Topic>
          <Topic id="numbers" lead="They look alike and protect against different mistakes. Try to get a late result published."><FenceLab /><Numbers /></Topic>
          <Topic id="stores" lead="One decides, the other only saves time."><Stores /></Topic>
          <Topic id="workers" lead="Making text with AI can take seconds, and workers can crash. Neither may block an edit or let an old result through."><Workers /></Topic>
          <Topic id="agents" lead="An agent reads now and answers later. These parts connect the two moments and make them visible."><Agents /></Topic>
          <Topic id="gap" lead="Checking again makes the risky window small. It does not remove it."><Gap agent={agent} /></Topic>
          <p>Want the whole reasoning? Read <Code file="concepts">the concepts guide</Code> or <Code file="design">the design contract</Code>.</p>
        </div>
      </main>
      <SiteFooter />
    </>
  );
}

function Topic({ id, lead, children }: { id: (typeof TOPICS)[number][0]; lead: string; children: ReactNode }) {
  return (
    <section id={id}>
      <h2 className="text-2xl sm:text-3xl">{TOPICS.find(([t]) => t === id)![1]}</h2>
      <p className="mt-2 mb-6 max-w-3xl text-muted-foreground">{lead}</p>
      {children}
    </section>
  );
}

function Code({ file, children }: { file: keyof typeof FILES; children?: ReactNode }) {
  return <a className="link" href={source(FILES[file])}>{children ?? <code>{FILES[file].split("/").at(-1)}</code>}</a>;
}

function Change() {
  const steps: { title: string; text: string; file: keyof typeof FILES; blocked?: boolean }[] = [
    { title: "The change is saved", text: "The new source version and an event are written in one transaction. Either both exist or neither does, so no change can be forgotten.", file: "sourceService" },
    { title: "Reads are blocked", text: "Nobody has to send a message for this. The next read compares versions, finds a mismatch and returns no text.", file: "guardedRead", blocked: true },
    { title: "The dispatcher finds what is affected", text: "Each artifact's full set of sources was worked out when it was registered. “Who depends on this?” is an index lookup, and parents are queued before children.", file: "dispatcher", blocked: true },
    { title: "A worker takes the job and copies its inputs", text: "It records exactly which versions and parent revisions it is going to use, all from one snapshot.", file: "capture", blocked: true },
    { title: "The result is checked, then published", text: "One short transaction locks the sources, compares every version again and makes the new revision visible. Anything outdated is refused.", file: "publication", blocked: true },
    { title: "Reads succeed again", text: "Artifacts that do not depend on the changed source were never blocked and never rebuilt.", file: "guardedRead" },
  ];
  return (
    <ol>
      {steps.map(({ title, text, file, blocked }, i) => (
        <li key={title} className="relative grid grid-cols-[2rem_minmax(0,1fr)] gap-x-4 pb-7 last:pb-0">
          {i < steps.length - 1 && <span aria-hidden className={`absolute top-8 bottom-0 left-4 w-1 -translate-x-1/2 ${blocked || i === 0 ? "bg-warning-mark" : "bg-border"}`} />}
          <span aria-hidden className={`z-10 grid size-8 place-items-center rounded-full border text-sm font-semibold ${blocked ? "border-warning-mark bg-warning-soft text-warning" : "bg-card"}`}>{i + 1}</span>
          <div className="pt-0.5">
            <h3 className="text-lg">{title}{blocked && <span className="ml-2 text-sm font-medium text-warning">answer blocked</span>}</h3>
            <p className="mt-1 max-w-3xl text-muted-foreground">{text} <Code file={file} /></p>
          </div>
        </li>
      ))}
    </ol>
  );
}

function Numbers() {
  const rows: [string, string, string, string][] = [
    ["Source version", "Which text?", "Somebody edits the source", "Old inputs"],
    ["Job generation", "Which build is wanted?", "A rebuild is requested", "Builds that were replaced by a newer request"],
    ["Lease token", "Which worker owns the job?", "A worker takes the job", "A worker that was presumed dead and came back"],
    ["Artifact revision", "Which saved result?", "A build is published", "Nothing by itself. It is the exact result that agents hold and check"],
  ];
  return (
    <div className="mt-6">
      <Table className="min-w-[36rem]">
        <TableHeader><TableRow><TableHead>Name</TableHead><TableHead>Question it answers</TableHead><TableHead>Changes when</TableHead><TableHead>Protects against</TableHead></TableRow></TableHeader>
        <TableBody>{rows.map(([name, ...cells]) => <TableRow key={name}><TableCell className="font-semibold">{name}</TableCell>{cells.map((c) => <TableCell key={c} className="whitespace-normal">{c}</TableCell>)}</TableRow>)}</TableBody>
      </Table>
      <p className="mt-3 text-muted-foreground">The checks are in <Code file="publication" />, and <Code file="fenceTests" /> forces each one to fail.</p>
    </div>
  );
}

function Stores() {
  const item = "rounded-lg border bg-card p-5";
  return (
    <>
      <div className="grid gap-4 md:grid-cols-2">
        <div className={`${item} border-2 border-primary`}>
          <h3 className="text-lg">PostgreSQL answers “is it current?”</h3>
          <p className="mt-2 text-muted-foreground">It holds the current version of every source and the exact versions behind every revision. Both are compared in one statement, so they describe the same moment. If the database is down, nothing is returned.</p>
          <p className="mt-3 text-sm"><Code file="schema" /></p>
        </div>
        <div className={item}>
          <h3 className="text-lg">Redis answers “what does revision R say?”</h3>
          <p className="mt-2 text-muted-foreground">A published revision never changes, so a cached copy of it cannot be wrong. It can only be no longer current, and that is not Redis&apos;s decision. If Redis is down, the text comes from PostgreSQL.</p>
          <p className="mt-3 text-sm"><Code file="cache" /></p>
        </div>
      </div>
      <p className="mt-5 max-w-3xl text-muted-foreground">
        Deleting outdated entries from a cache is not enough. The delete message can arrive late, and a slow job can write the old value back afterwards.
      </p>
    </>
  );
}

function Workers() {
  const items: [string, ReactNode][] = [
    ["The queue is a table", <>Jobs are rows in PostgreSQL. Workers claim them with <code>SKIP LOCKED</code>, so two workers never pick the same row at once. <Code file="jobQueue" /></>],
    ["A lease is ownership with a deadline", <>A worker renews its lease while it works. If it dies, the lease runs out and another worker takes over with a new token. <Code file="heartbeat" /></>],
    ["The work itself holds no locks", <>A slow job must not block edits. So the worker copies its inputs, works without an open transaction and verifies everything at the end. <Code file="capture" /></>],
    ["Publishing checks everything again", <>Sources, artifact and job are locked, always in that order. Then lease, generation and versions are compared. <Code file="publication" /></>],
  ];
  return (
    <>
      <dl className="grid gap-x-12 gap-y-6 md:grid-cols-2">
        {items.map(([title, text]) => <div key={title}><dt className="text-lg font-bold tracking-tight">{title}</dt><dd className="mt-1 text-muted-foreground">{text}</dd></div>)}
      </dl>
      <p className="mt-6 max-w-3xl">So a job may run more than once, but at most one result per generation is ever published.</p>
    </>
  );
}

function Agents() {
  const items: [string, ReactNode][] = [
    ["Reading through MCP", <>The tool <code>get_fresh_context</code> returns text only when it is current, together with a handle: the artifact and the exact revision. <Code file="mcp" /></>],
    ["Checking before the answer", <><code>revalidate_context</code> sends all handles at once. One SQL statement decides about the whole set, because checking them one by one could approve a set that was never valid together. <Code file="revalidation" /></>],
    ["The old handle, not the newest text", <>Asking “is there something fresh?” would say yes after a rebuild, while the prepared answer still contains the old text. So the exact revision is checked.</>],
    ["Tracing work that waits", <>A rebuild starts later than the edit that caused it. The event and the job store the ID of the step that caused them, and OpenTelemetry links the traces. <Code file="tracing" /> <Code file="traceEvidence">A recorded run</Code></>],
  ];
  return (
    <dl className="grid gap-x-12 gap-y-6 md:grid-cols-2">
      {items.map(([title, text]) => <div key={title}><dt className="text-lg font-bold tracking-tight">{title}</dt><dd className="mt-1 text-muted-foreground">{text}</dd></div>)}
    </dl>
  );
}

function Gap({ agent }: { agent: AgentFindings | null }) {
  const windows = [
    { name: "Agent reads and prepares", width: "46%", look: "bg-good-soft text-good", note: "A change here is caught", count: agent?.checking },
    { name: "Check", width: "18%", look: "bg-warning-soft text-warning", note: "A change here may be missed", count: agent?.during },
    { name: "Sends the answer", width: "36%", look: "bg-critical-soft text-critical", note: "A change here is not noticed", count: agent?.after },
  ];
  return (
    <>
      <ol className="flex gap-x-0.5 gap-y-4 max-sm:flex-col">
        {windows.map(({ name, width, look, note, count }) => (
          <li key={name} style={{ "--w": width } as CSSProperties} className="sm:w-(--w)">
            <p className={`flex min-h-12 items-center sm:min-h-16 rounded-sm px-2 text-sm leading-tight font-semibold sm:px-4 ${look}`}>{name}</p>
            <p className="mt-2 pr-2 text-sm leading-snug">{note}</p>
            {count && <p className="mt-1 pr-2 text-sm leading-snug text-muted-foreground">Obsolete answers in the test: {outOf(count)}</p>}
          </li>
        ))}
      </ol>
      <p className="mt-3 text-sm text-muted-foreground">Not to scale. The test forced a change into each window, so the counts do not say how often this happens in practice.</p>
      <div className="mt-6 max-w-3xl space-y-3">
        <p>
          “Valid” describes one moment. It is not a reservation. The source can change a millisecond later, while the reply is on its way. Closing the gap completely would need the
          action itself to happen inside the same database transaction, which a chat reply or an email cannot do.
        </p>
        <p>
          ContextFence also does not make answers true. The source can be wrong, the model can misread it, and the agent can use something it never declared. What the check
          proves is narrow: the text you name was current at the moment of the check. <Code file="contextApi" />
        </p>
      </div>
    </>
  );
}
