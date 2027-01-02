import type { ComponentProps, ReactNode } from "react";
import { cn } from "@/lib/utils";

export function Card({ className, ...props }: ComponentProps<"section">) {
  return <section className={cn("panel min-w-0", className)} {...props} />;
}

export function CardHeader({
  title,
  description,
  action,
  className,
  id,
}: {
  title: ReactNode;
  description?: ReactNode;
  action?: ReactNode;
  className?: string;
  id?: string;
}) {
  return (
    <div
      className={cn(
        "flex items-start justify-between gap-4 px-(--card-padding) pt-(--card-padding)",
        className,
      )}
    >
      <div className="min-w-0">
        <h2 id={id} className="text-section">
          {title}
        </h2>
        {description && (
          <p className="mt-1 text-secondary text-pretty text-muted-foreground">{description}</p>
        )}
      </div>
      {/* Centers a 44px target on the heading's first line without pushing the card open. */}
      {action && <div className="-my-2.5 shrink-0">{action}</div>}
    </div>
  );
}

export function CardBody({ className, ...props }: ComponentProps<"div">) {
  return <div className={cn("p-(--card-padding)", className)} {...props} />;
}

/** A label over a value. Put several inside one `<dl>`. */
export function Stat({
  label,
  value,
  hint,
  className,
  valueClassName,
}: {
  label: ReactNode;
  value: ReactNode;
  hint?: ReactNode;
  className?: string;
  valueClassName?: string;
}) {
  return (
    <div className={cn("min-w-0", className)}>
      <dt className="text-secondary text-muted-foreground">{label}</dt>
      <dd className={cn("num mt-0.5 text-body font-semibold", valueClassName)}>{value}</dd>
      {hint && <dd className="mt-0.5 text-caption text-muted-foreground">{hint}</dd>}
    </div>
  );
}
