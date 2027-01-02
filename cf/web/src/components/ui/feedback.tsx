import {
  CircleCheck,
  CircleX,
  Info,
  RotateCw,
  TriangleAlert,
  type LucideIcon,
} from "lucide-react";
import Link from "next/link";
import type { ComponentProps, ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { errorMessages } from "@/lib/api";
import { explain, type Explained } from "@/lib/labels";
import { cn } from "@/lib/utils";

type AlertTone = "info" | "success" | "warning" | "danger";

const ALERT: Record<AlertTone, { icon: LucideIcon; box: string; mark: string }> = {
  info: { icon: Info, box: "border-divider bg-card", mark: "text-muted-foreground" },
  success: { icon: CircleCheck, box: "border-gain/40 bg-gain-soft", mark: "text-gain" },
  warning: { icon: TriangleAlert, box: "border-warning/40 bg-warning-soft", mark: "text-warning" },
  danger: { icon: CircleX, box: "border-loss/40 bg-loss-soft", mark: "text-loss" },
};

/** An inline message. `danger` and `warning` are announced immediately, the rest politely. */
export function Alert({
  tone = "info",
  title,
  children,
  action,
  icon,
  className,
  role,
  ...props
}: Omit<ComponentProps<"div">, "title"> & {
  tone?: AlertTone;
  title: ReactNode;
  action?: ReactNode;
  icon?: LucideIcon;
}) {
  const style = ALERT[tone];
  const Icon = icon ?? style.icon;
  return (
    <div
      role={role ?? (tone === "danger" || tone === "warning" ? "alert" : "status")}
      className={cn("flex gap-3 rounded-[12px] border p-4 text-foreground", style.box, className)}
      {...props}
    >
      <Icon aria-hidden className={cn("mt-px size-5 shrink-0 stroke-[1.75]", style.mark)} />
      <div className="min-w-0 flex-1">
        <p className="text-body font-semibold text-pretty">{title}</p>
        {children && (
          <div className="mt-1 text-secondary text-pretty text-muted-foreground">{children}</div>
        )}
        {action && <div className="mt-3 flex flex-wrap gap-2">{action}</div>}
      </div>
    </div>
  );
}

/** Lists what the server said, one reason per line. */
export function ReasonList({ reasons, className }: { reasons: string[]; className?: string }) {
  if (reasons.length === 0) return null;
  if (reasons.length === 1) return <p className={className}>{reasons[0]}</p>;
  return (
    <ul className={cn("list-disc space-y-1 pl-4", className)}>
      {reasons.map((reason) => (
        <li key={reason}>{reason}</li>
      ))}
    </ul>
  );
}

/** A failed or refused request: what happened, the server's reasons, and where to fix it. */
export function FailureAlert({
  title,
  error,
  reasons,
  tone = "danger",
  retry,
  retryLabel = "Retry",
  retrying,
  hideFix = false,
  otherwiseFix = null,
  children,
  ...props
}: Omit<ComponentProps<typeof Alert>, "title" | "action"> & {
  title: ReactNode;
  error?: unknown;
  /** Use instead of `error` when the server answered with a refusal rather than a failure. */
  reasons?: string[];
  retry?: () => void;
  retryLabel?: string;
  retrying?: boolean;
  hideFix?: boolean;
  /** Offered when the server's reasons do not point to a place. */
  otherwiseFix?: Explained["fix"];
}) {
  const { reasons: lines, fix: known } = explain(reasons ?? errorMessages(error));
  const fix = hideFix ? null : (known ?? otherwiseFix);
  return (
    <Alert
      tone={tone}
      title={title}
      action={
        fix || retry ? (
          <>
            {fix && (
              <Button asChild variant="outline">
                <Link href={fix.href}>{fix.label}</Link>
              </Button>
            )}
            {retry && (
              <Button variant="outline" pending={retrying} onClick={retry}>
                {!retrying && <RotateCw aria-hidden />}
                {retryLabel}
              </Button>
            )}
          </>
        ) : undefined
      }
      {...props}
    >
      <ReasonList reasons={lines} />
      {children}
    </Alert>
  );
}

export function EmptyState({
  icon: Icon,
  title,
  children,
  action,
  className,
  level = 2,
  ...props
}: Omit<ComponentProps<"div">, "title"> & {
  icon: LucideIcon;
  title: ReactNode;
  action?: ReactNode;
  /** Heading level. Use 3 inside a panel that already has a heading. */
  level?: 2 | 3;
}) {
  const Heading = level === 2 ? "h2" : "h3";
  return (
    <div
      className={cn("flex flex-col items-center px-6 py-12 text-center", className)}
      {...props}
    >
      <div className="mb-4 flex size-12 items-center justify-center rounded-[14px] border border-divider bg-subtle text-muted-foreground">
        <Icon aria-hidden className="size-6 stroke-[1.5]" />
      </div>
      <Heading className="text-section text-balance">{title}</Heading>
      {children && (
        <div className="mt-1.5 max-w-sm text-body text-pretty text-muted-foreground">{children}</div>
      )}
      {action && <div className="mt-5 flex flex-wrap justify-center gap-2">{action}</div>}
    </div>
  );
}

export function Skeleton({ className, ...props }: ComponentProps<"div">) {
  return <div aria-hidden className={cn("skeleton", className)} {...props} />;
}

/** Wraps a panel's skeleton so screen readers hear one short message. */
export function Loading({
  label,
  children,
  className,
}: {
  label: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div role="status" aria-busy="true" className={className}>
      <span className="sr-only">{label}</span>
      {children}
    </div>
  );
}

/** Placeholder rows that match a divided list: mark, two lines, trailing value. */
export function SkeletonRows({ rows = 3, className }: { rows?: number; className?: string }) {
  return (
    <div aria-hidden className={cn("divide-y divide-divider", className)}>
      {Array.from({ length: rows }, (_, index) => (
        <div key={index} className="flex min-h-16 items-center gap-3 px-(--card-padding) py-3">
          <Skeleton className="size-9 rounded-control" />
          <div className="flex-1 space-y-2">
            <Skeleton className="h-4 w-2/5" />
            <Skeleton className="h-3 w-3/5" />
          </div>
          <Skeleton className="h-4 w-16" />
        </div>
      ))}
    </div>
  );
}
