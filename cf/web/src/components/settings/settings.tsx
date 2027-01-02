"use client";

import { PageHeader } from "@/components/domain/page-header";
import { AlpacaSection } from "@/components/settings/alpaca";
import { BudgetSection } from "@/components/settings/budget";
import { FinnhubSection } from "@/components/settings/finnhub";
import { RiskLimitsSection } from "@/components/settings/risk-limits";
import { SECTIONS, useCurrentSection, type SectionId } from "@/components/settings/use-sections";
import { useTradingState } from "@/components/shell/status";
import { cn } from "@/lib/utils";

export function Settings() {
  const current = useCurrentSection();
  const stopped = useTradingState().state === "stopped";
  return (
    <div
      data-testid="settings"
      // On phones the trading stopped alert sticks below the top bar, so linked sections land lower.
      className={cn("max-w-[960px]", stopped && "max-md:**:scroll-mt-16")}
    >
      <PageHeader title="Settings" />
      <div className="lg:grid lg:grid-cols-[176px_minmax(0,1fr)] lg:gap-8">
        <SectionIndex current={current} />
        <div className="@container grid min-w-0 gap-6 lg:gap-8">
          <BudgetSection />
          <AlpacaSection />
          <FinnhubSection />
          <RiskLimitsSection />
        </div>
      </div>
    </div>
  );
}

/** Sticks at the same height a linked section lands on. */
function SectionIndex({ current }: { current: SectionId }) {
  return (
    <nav
      aria-label="Settings sections"
      className="sticky top-[calc(var(--banner-height)+80px)] hidden self-start lg:block"
    >
      <ul className="border-l border-divider">
        {SECTIONS.map(({ id, label }) => (
          <li key={id}>
            <a
              href={`#${id}`}
              aria-current={current === id ? "location" : undefined}
              className={cn(
                "-ml-px flex min-h-11 items-center border-l-2 border-transparent pl-4 text-body font-medium text-muted-foreground",
                "transition-colors duration-140 hover:text-foreground",
                current === id && "border-primary text-foreground",
              )}
            >
              {label}
            </a>
          </li>
        ))}
      </ul>
    </nav>
  );
}
