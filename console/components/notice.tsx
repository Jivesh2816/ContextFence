import { CircleAlert, CircleCheck, Info, TriangleAlert } from "lucide-react";
import type { ReactNode } from "react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import type { Tone } from "@/lib/describe";

const LOOK = {
  good: { Icon: CircleCheck, className: "border-good-mark/50 bg-good-soft [&>svg]:text-good" },
  warning: { Icon: TriangleAlert, className: "border-warning-mark/50 bg-warning-soft [&>svg]:text-warning" },
  critical: { Icon: CircleAlert, className: "border-critical-mark/50 bg-critical-soft [&>svg]:text-critical" },
  neutral: { Icon: Info, className: "bg-card [&>svg]:text-primary" },
};

export function Notice({ tone, title, children }: { tone: Tone; title: string; children?: ReactNode }) {
  const { Icon, className } = LOOK[tone];
  return (
    <Alert className={className} role={tone === "critical" ? "alert" : "note"}>
      <Icon />
      <AlertTitle className="line-clamp-none">{title}</AlertTitle>
      {children && <AlertDescription className="block text-foreground/80">{children}</AlertDescription>}
    </Alert>
  );
}
