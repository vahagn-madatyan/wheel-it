"use client";

/* Adapted from wheel-it-screener `src/components/ui/tooltip.tsx` (Apache-2.0). See THIRD_PARTY_NOTICES.md. */
import { Tooltip as TooltipPrimitive } from "radix-ui";
import type { ReactNode } from "react";

export const TooltipProvider = TooltipPrimitive.Provider;

/** Names an icon-only control on hover and focus. Never the only place information appears. */
export function Tooltip({
  label,
  side = "right",
  children,
  ...state
}: {
  label: ReactNode;
  side?: "top" | "right" | "bottom" | "left";
  children: ReactNode;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}) {
  return (
    <TooltipPrimitive.Root {...state}>
      <TooltipPrimitive.Trigger asChild>{children}</TooltipPrimitive.Trigger>
      <TooltipPrimitive.Portal>
        <TooltipPrimitive.Content
          side={side}
          sideOffset={8}
          className="popover-surface px-3 py-2 text-secondary"
        >
          {label}
        </TooltipPrimitive.Content>
      </TooltipPrimitive.Portal>
    </TooltipPrimitive.Root>
  );
}
