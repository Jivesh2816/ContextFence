"use client";

import { useGSAP } from "@gsap/react";
import gsap from "gsap";
import { useRef } from "react";
import { connect, type Rect } from "@/lib/diagram";
import type { EdgeId, NodeState, Scene } from "@/lib/story";
import type { Tone } from "@/lib/describe";

gsap.registerPlugin(useGSAP);

type Box = "policy" | "hours" | "summary" | "answer" | "worker" | "app" | "store" | "storeAnswer";
interface Layout { width: number; height: number; boxes: Record<Box, Rect>; fence: { x1: number; y1: number; x2: number; y2: number; label: [number, number] } }

const wide = (x: number, y: number, w = 158): Rect => ({ x, y, w, h: 84 });
const tall = (x: number, y: number): Rect => ({ x, y, w: 168, h: 80 });
const LAYOUTS: Record<"wide" | "tall", Layout> = {
  wide: {
    width: 1010, height: 400,
    boxes: {
      policy: wide(4, 40), hours: wide(222, 40), summary: wide(422, 40), answer: wide(622, 40), app: wide(848, 40),
      worker: wide(112, 178), store: wide(4, 306), storeAnswer: wide(622, 306),
    },
    fence: { x1: 814, y1: 24, x2: 814, y2: 396, label: [814, 14] },
  },
  tall: {
    width: 368, height: 672,
    boxes: {
      policy: tall(4, 4), hours: tall(4, 180), summary: tall(4, 300), answer: tall(4, 420), app: tall(4, 584),
      worker: tall(196, 92), store: tall(196, 300), storeAnswer: tall(196, 420),
    },
    fence: { x1: 4, y1: 542, x2: 364, y2: 542, label: [184, 566] },
  },
};
const EDGES: [EdgeId, Box, Box][] = [
  ["policy-hours", "policy", "hours"], ["hours-summary", "hours", "summary"], ["summary-answer", "summary", "answer"], ["answer-app", "answer", "app"],
  ["policy-worker", "policy", "worker"], ["worker-hours", "worker", "hours"], ["store-answer", "store", "storeAnswer"],
];

const STATES: Record<NodeState, { label: string; tone: Tone; icon: string }> = {
  current: { label: "Current", tone: "good", icon: "✓" }, rebuilt: { label: "Rebuilt", tone: "good", icon: "✓" },
  blocked: { label: "Out of date", tone: "warning", icon: "!" }, missing: { label: "Not built yet", tone: "neutral", icon: "–" },
  unknown: { label: "Unknown", tone: "neutral", icon: "?" },
};
const WORKER: Record<Scene["worker"]["state"], { label: string; tone: Tone; icon: string }> = {
  idle: { label: "Idle", tone: "neutral", icon: "–" }, holding: { label: "Working slowly", tone: "neutral", icon: "…" },
  refused: { label: "Refused", tone: "critical", icon: "×" }, done: { label: "Finished", tone: "good", icon: "✓" },
};
const APP: Record<Scene["app"]["state"], { label: string; tone: Tone; icon: string }> = {
  idle: { label: "Waiting", tone: "neutral", icon: "–" }, answered: { label: "Has an answer", tone: "good", icon: "✓" },
  blocked: { label: "Told to wait", tone: "warning", icon: "!" }, dropped: { label: "Reply dropped", tone: "warning", icon: "!" },
};

function rows(scene: Scene) {
  const piece = (title: string, n: Scene["hours"]) => ({ title, text: n.text, ...STATES[n.state] });
  return {
    policy: { title: "Clinic policy", text: scene.policy.text, label: scene.policy.version ? `Version ${scene.policy.version}` : "Not created", tone: null, icon: "" },
    hours: piece("Opening hours", scene.hours), summary: piece("Patient summary", scene.summary), answer: piece("Saved answer", scene.answer),
    worker: { title: "Worker", text: scene.worker.text, ...WORKER[scene.worker.state] },
    app: { title: "AI app", text: scene.app.text, ...APP[scene.app.state] },
    store: { title: "Store policy", text: "Unrelated document", label: "Not changed", tone: null, icon: "" },
    storeAnswer: piece("Store answer", scene.storeAnswer),
  };
}

export function StoryScene({ scene, stepKey }: { scene: Scene; stepKey: string }) {
  const root = useRef<HTMLDivElement>(null);
  const data = rows(scene);

  useGSAP(() => {
    const media = gsap.matchMedia();
    // Without this preference there is no animation at all. Every state is readable from the still picture.
    media.add("(prefers-reduced-motion: no-preference)", () => {
      const time = gsap.timeline({ defaults: { ease: "power2.out" } });
      scene.active.forEach((edge, i) => {
        time.fromTo(`[data-packet="${edge}"]`, { strokeDashoffset: 1, opacity: 1 }, { strokeDashoffset: -0.25, duration: 0.7, ease: "power1.inOut" }, i * 0.45)
          .set(`[data-packet="${edge}"]`, { opacity: 0 });
      });
      if (scene.policy.changed && stepKey.endsWith("update")) {
        time.fromTo('[data-box="policy"]', { scale: 1.12, transformOrigin: "50% 50%" }, { scale: 1, duration: 0.6, ease: "back.out(2)" }, 0);
        time.fromTo('[data-box="hours"], [data-box="summary"], [data-box="answer"]', { opacity: 0.35 }, { opacity: 1, duration: 0.35, stagger: 0.12 }, 0.35);
      }
      if (scene.fence === "closed") time.fromTo("[data-post]", { opacity: 0, scaleY: 0, scaleX: 0, transformOrigin: "50% 50%" }, { opacity: 1, scaleY: 1, scaleX: 1, duration: 0.3, stagger: 0.02 }, 0.3);
      if (scene.app.state === "blocked" && stepKey.endsWith("read")) time.fromTo('[data-box="app"]', { x: 0 }, { x: 7, duration: 0.07, repeat: 5, yoyo: true }, 0.7);
      // The late result travels to its target and is thrown back.
      if (scene.worker.state === "refused") time.fromTo('[data-box="worker"]', { x: 0, y: 0 }, { x: 26, y: -16, duration: 0.45, repeat: 1, yoyo: true, ease: "power2.in" }, 0.2);
    });
    return () => media.revert();
  }, { scope: root, dependencies: [stepKey], revertOnUpdate: true });

  return (
    <div ref={root}>
      {(["wide", "tall"] as const).map((name) => {
        const layout = LAYOUTS[name];
        const { fence } = layout;
        return (
          <svg key={name} aria-hidden viewBox={`0 0 ${layout.width} ${layout.height}`} className={`dia w-full ${name === "wide" ? "hidden md:block" : "mx-auto max-w-md md:hidden"}`}>
            {EDGES.map(([id, from, to]) => {
              const path = connect(layout.boxes[from], layout.boxes[to]);
              const isStale = scene.fence === "closed" && (id === "policy-hours" || id === "hours-summary" || id === "summary-answer");
              return (
                <g key={id}>
                  <path d={path} className={`wire ${id.includes("worker") ? "dashed" : ""} ${isStale ? "stale" : ""}`} />
                  <path d={path} data-packet={id} pathLength={1} className="wire active" style={{ strokeDasharray: "0.25 2", strokeDashoffset: 1, opacity: 0, strokeWidth: 5, strokeLinecap: "round" }} />
                </g>
              );
            })}
            <FenceLine {...fence} closed={scene.fence === "closed"} />
            {(Object.keys(layout.boxes) as Box[]).map((id) => {
              const { x, y, w, h } = layout.boxes[id];
              const { title, text, label, tone, icon } = data[id];
              return (
                <g key={id} transform={`translate(${x} ${y})`}>
                  <g data-box={id}>
                    <rect width={w} height={h} rx={id === "policy" || id === "store" ? 3 : 9} className={`box ${tone ?? (id === "policy" ? "primary" : "")}`} />
                    <text x={12} y={23} fontSize={14.5} fontWeight={700}>{title}</text>
                    <text x={12} y={46} fontSize={14.5}>{text}</text>
                    <text x={12} y={69} fontSize={13} fontWeight={600} className={tone ? `tone-${tone}` : "sub"}>{icon && `${icon} `}{label}</text>
                  </g>
                </g>
              );
            })}
          </svg>
        );
      })}
      <ul className="sr-only" aria-label="State of every part">
        {Object.values(data).map((d) => <li key={d.title}>{d.title}: {d.text}. {d.label}.</li>)}
        <li>The fence is {scene.fence === "closed" ? "closed: the saved answer is held back" : "open: the saved answer may pass"}.</li>
      </ul>
    </div>
  );
}

/** A row of posts across the path to the app. Closed, it becomes solid and changes color and label. */
function FenceLine({ x1, y1, x2, y2, label, closed }: Layout["fence"] & { closed: boolean }) {
  const vertical = x1 === x2;
  const length = vertical ? y2 - y1 : x2 - x1;
  const count = Math.floor(length / 15);
  return (
    <g>
      <line {...{ x1, y1, x2, y2 }} stroke={closed ? "var(--warning-mark)" : "var(--input)"} strokeWidth={2} strokeDasharray={closed ? undefined : "2 7"} />
      {closed && Array.from({ length: count }, (_, i) => {
        const at = 6 + i * 15;
        return <rect key={i} data-post x={vertical ? x1 - 8 : x1 + at} y={vertical ? y1 + at : y1 - 8} width={vertical ? 16 : 5} height={vertical ? 5 : 16} rx={1.5} fill="var(--warning-mark)" />;
      })}
      <text x={label[0]} y={label[1]} textAnchor="middle" fontSize={13} fontWeight={700} className={closed ? "tone-warning" : "sub"}>
        {closed ? "Fence closed" : "Fence open"}
      </text>
    </g>
  );
}
