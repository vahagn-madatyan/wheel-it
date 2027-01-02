import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

export function PageHeader({
  title,
  description,
  action,
  className,
}: {
  title: ReactNode;
  description?: ReactNode;
  action?: ReactNode;
  className?: string;
}) {
  return (
    <header
      className={cn("mb-6 flex flex-wrap items-end justify-between gap-x-6 gap-y-4 lg:mb-8", className)}
    >
      <div className="min-w-0">
        <h1 className="text-title text-balance">{title}</h1>
        {description && (
          <p className="mt-1.5 max-w-2xl text-body text-pretty text-muted-foreground">
            {description}
          </p>
        )}
      </div>
      {action}
    </header>
  );
}
