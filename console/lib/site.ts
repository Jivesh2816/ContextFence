export const REPO = "https://github.com/Jivesh2816/ContextFence";

/** Link to a file or folder of the published repository. */
export const source = (path: string) => `${REPO}/${path.endsWith("/") ? "tree" : "blob"}/main/${path.replace(/\/$/, "")}`;

export const SITE_NAV = [
  { href: "/walkthrough", label: "Walkthrough" },
  { href: "/demo", label: "Live demo" },
  { href: "/console", label: "Console" },
  { href: "/benchmark", label: "Benchmarks" },
  { href: "/learn", label: "Learn" },
] as const;

export const CONSOLE_NAV = [
  { href: "/console", label: "Overview" },
  { href: "/graph", label: "Dependency graph" },
  { href: "/artifacts", label: "Artifacts" },
  { href: "/activity", label: "Jobs and timeline" },
  { href: "/rejections", label: "Rejected results" },
  { href: "/reads", label: "Guarded reads" },
  { href: "/agent-checks", label: "Agent checks" },
  { href: "/benchmark", label: "Benchmarks" },
] as const;

const inside = (path: string, href: string) => path === href || path.startsWith(`${href}/`);

export const isCurrentConsolePage = inside;

/** Every console page highlights "Console", except the benchmarks, which have their own entry. */
export function isCurrentSection(path: string, href: string): boolean {
  if (href !== "/console") return inside(path, href);
  return CONSOLE_NAV.some((item) => item.href !== "/benchmark" && inside(path, item.href));
}
