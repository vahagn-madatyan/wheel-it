"use client";

/* Adapted from wheel-it-screener `src/components/ui/collapsible.tsx` (Apache-2.0). See THIRD_PARTY_NOTICES.md. */
import { ChevronDown } from "lucide-react";
import { Collapsible } from "radix-ui";
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/** A labelled show/hide section. Closed content stays in the page, hidden. */
export function Disclosure({
  label,
  children,
  defaultOpen = false,
  className,
  triggerClassName,
  contentClassName,
}: {
  label: ReactNode;
  children: ReactNode;
  defaultOpen?: boolean;
  className?: string;
  triggerClassName?: string;
  contentClassName?: string;
}) {
  return (
    <Collapsible.Root defaultOpen={defaultOpen} className={className}>
      <Collapsible.Trigger
        className={cn(
          "disclosure flex min-h-11 w-full items-center justify-between gap-3 rounded-control text-left text-secondary font-medium text-muted-foreground transition-colors duration-140 hover:text-foreground",
          triggerClassName,
        )}
      >
        <span className="min-w-0">{label}</span>
        <ChevronDown aria-hidden className="disclosure-chevron size-[18px] shrink-0 stroke-[1.75]" />
      </Collapsible.Trigger>
      <Collapsible.Content forceMount className={cn("data-[state=closed]:hidden", contentClassName)}>
        {children}
      </Collapsible.Content>
    </Collapsible.Root>
  );
}
