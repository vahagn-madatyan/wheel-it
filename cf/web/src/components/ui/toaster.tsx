"use client";

import { CircleCheck, CircleX } from "lucide-react";
import { Toaster as Sonner } from "sonner";

/** Short confirmations only. Anything that needs action is shown inline instead. */
export function Toaster() {
  return (
    <Sonner
      position="bottom-right"
      offset={24}
      mobileOffset={{ bottom: "calc(var(--tab-bar-height) + 12px)", left: 16, right: 16 }}
      style={{ zIndex: 58 }}
      icons={{
        success: <CircleCheck aria-hidden className="size-5 stroke-[1.75] text-gain" />,
        error: <CircleX aria-hidden className="size-5 stroke-[1.75] text-loss" />,
      }}
      toastOptions={{
        unstyled: true,
        classNames: {
          toast:
            "flex w-full items-center gap-3 rounded-[12px] border border-divider bg-raised px-4 py-3.5 text-foreground shadow-overlay md:w-90",
          title: "text-sm font-medium",
          description: "text-secondary text-muted-foreground",
        },
      }}
    />
  );
}
