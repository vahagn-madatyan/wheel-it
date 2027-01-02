import type { LucideIcon } from "lucide-react";
import {
  Ban,
  CircleCheck,
  CircleX,
  Clock,
  Hourglass,
  LoaderCircle,
  Minus,
  TriangleAlert,
} from "lucide-react";
import type { ReactNode } from "react";
import { statusInfo, type Tone } from "@/lib/labels";
import { cn } from "@/lib/utils";

const TONE: Record<Tone, string> = {
  neutral: "bg-subtle text-muted-foreground",
  info: "bg-data-soft text-foreground",
  gain: "bg-gain-soft text-gain",
  loss: "bg-loss-soft text-loss",
  warning: "bg-warning-soft text-warning",
};

/** Colour always comes with words, and usually an icon. */
export function Badge({
  tone = "neutral",
  icon: Icon,
  children,
  className,
  ...props
}: {
  tone?: Tone;
  icon?: LucideIcon;
  children: ReactNode;
  className?: string;
} & React.HTMLAttributes<HTMLSpanElement>) {
  return (
    <span
      className={cn(
        "inline-flex h-6 items-center gap-1 rounded-badge px-2 text-caption font-medium whitespace-nowrap",
        TONE[tone],
        className,
      )}
      {...props}
    >
      {Icon && <Icon aria-hidden className="size-3.5 shrink-0 stroke-2" />}
      {children}
    </span>
  );
}

const STATUS_ICON: Record<string, LucideIcon> = {
  pending_approval: Hourglass,
  approved: TriangleAlert,
  submitting: LoaderCircle,
  submitted: Clock,
  accepted: Clock,
  partially_filled: Clock,
  filled: CircleCheck,
  canceled: Ban,
  cancelled: Ban,
  rejected: CircleX,
  failed: CircleX,
  expired: Minus,
};

export function StatusBadge({ status, className }: { status: string; className?: string }) {
  const info = statusInfo(status);
  return (
    <Badge tone={info.tone} icon={STATUS_ICON[status]} className={className}>
      {info.label}
    </Badge>
  );
}
