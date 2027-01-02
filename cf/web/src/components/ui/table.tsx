import { ArrowDown, ArrowUp, ArrowUpDown } from "lucide-react";
import type { ComponentProps, ReactNode } from "react";
import { cn } from "@/lib/utils";

/** Aligned rows inside a Card, for 768px and up. Phones get a divided list instead. */
export function Table({ label, className, ...props }: ComponentProps<"table"> & { label: string }) {
  return (
    <div className="overflow-x-auto">
      <table aria-label={label} className={cn("w-full border-collapse text-sm", className)} {...props} />
    </div>
  );
}

const edge = "first:pl-(--card-padding) last:pr-(--card-padding)";

export type SortDirection = "asc" | "desc";

/** A column heading. Pass `onSort` to make it a button, and `sorted` when it is the active sort. */
export function Th({
  align = "left",
  sorted,
  onSort,
  className,
  children,
}: {
  align?: "left" | "right";
  sorted?: SortDirection | null;
  onSort?: () => void;
  className?: string;
  children: ReactNode;
}) {
  const Icon = sorted === "asc" ? ArrowUp : sorted === "desc" ? ArrowDown : ArrowUpDown;
  return (
    <th
      scope="col"
      aria-sort={sorted ? (sorted === "asc" ? "ascending" : "descending") : undefined}
      className={cn(
        "h-11 border-b border-divider px-3 text-secondary font-medium whitespace-nowrap text-muted-foreground",
        edge,
        align === "right" ? "text-right" : "text-left",
        className,
      )}
    >
      {onSort ? (
        <button
          type="button"
          onClick={onSort}
          className={cn(
            "-mx-1.5 inline-flex min-h-11 min-w-11 items-center gap-1 rounded-control px-1.5 transition-colors duration-140 hover:text-foreground focus-visible:-outline-offset-2",
            align === "right" && "justify-end",
            sorted && "text-foreground",
          )}
        >
          {children}
          <Icon aria-hidden className={cn("size-3.5 shrink-0 stroke-2", !sorted && "opacity-60")} />
        </button>
      ) : (
        children
      )}
    </th>
  );
}

export function Tr({ className, ...props }: ComponentProps<"tr">) {
  return <tr className={cn("border-b border-divider last:border-b-0", className)} {...props} />;
}

export function Td({
  align = "left",
  className,
  ...props
}: Omit<ComponentProps<"td">, "align"> & { align?: "left" | "right" }) {
  return (
    <td
      className={cn(
        "h-14 px-3 py-2 align-middle",
        edge,
        align === "right" && "num text-right",
        className,
      )}
      {...props}
    />
  );
}
