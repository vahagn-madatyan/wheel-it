import { SettingsSection } from "@/components/settings/section";
import { Disclosure } from "@/components/ui/collapsible";
import { FailureAlert, Loading, Skeleton } from "@/components/ui/feedback";
import { decimal, duration, MISSING, money, quantity } from "@/lib/format";
import { useResource } from "@/lib/resource";
import type { RiskLimits } from "@/lib/types";

interface Row {
  label: string;
  hint?: string;
  value: string;
}

function range(low: number | undefined, high: number | undefined): string {
  return low == null || high == null ? MISSING : `${decimal(low)} to ${decimal(high)}`;
}

function upTo(value: string): string {
  return value === MISSING ? MISSING : `Up to ${value}`;
}

function rows(limits: RiskLimits): Row[] {
  return [
    {
      label: "Paper orders only",
      value: limits.paper_only == null ? MISSING : limits.paper_only ? "Yes" : "No",
    },
    { label: "Contracts per stock", value: upTo(quantity(limits.max_contracts_per_symbol)) },
    {
      label: "Open positions",
      hint: "Working orders count too",
      value: upTo(quantity(limits.max_open_positions)),
    },
    {
      label: "Size of one order",
      hint: "Strike price × 100 shares",
      value: upTo(money(limits.max_position_notional)),
    },
    {
      label: "New orders in a day",
      hint: "Their sizes added up",
      value: upTo(money(limits.max_daily_notional)),
    },
    { label: "Put delta", value: range(limits.put_delta_min, limits.put_delta_max) },
    { label: "Covered call delta", value: range(limits.call_delta_min, limits.call_delta_max) },
    {
      label: "Approval expires after",
      hint: "Or at market close, if that is sooner",
      value: duration(limits.approval_ttl_seconds),
    },
    { label: "Age of an option quote", value: upTo(duration(limits.quote_max_age_seconds)) },
  ];
}

export function RiskLimitsSection() {
  const limits = useResource<RiskLimits>("/api/risk-limits");
  const data = limits.error ? undefined : limits.data;
  return (
    <SettingsSection
      id="limits"
      title="Risk limits"
      description={
        <>
          <p>Set by the server and read-only. They apply on top of your budget.</p>
          <p>A new order outside these limits is refused.</p>
        </>
      }
    >
      {limits.loading ? (
        <Loading label="Loading risk limits">
          <div aria-hidden className="divide-y divide-divider">
            {Array.from({ length: 9 }, (_, index) => (
              <div key={index} className="flex min-h-12 items-center justify-between gap-4">
                <Skeleton className="h-4 w-36" />
                <Skeleton className="h-4 w-20" />
              </div>
            ))}
          </div>
        </Loading>
      ) : data ? (
        <>
          <dl className="-mt-3 divide-y divide-divider text-body">
            {rows(data).map(({ label, hint, value }) => (
              <div key={label} className="flex min-h-12 items-center justify-between gap-4 py-3">
                <dt>
                  {label}
                  {hint && (
                    <span className="block text-secondary text-muted-foreground">{hint}</span>
                  )}
                </dt>
                <dd className="num shrink-0 text-right font-semibold">{value}</dd>
              </div>
            ))}
          </dl>
          <Disclosure label="Raw JSON" className="border-t border-divider pt-2 -mb-2">
            <pre className="rounded-[12px] bg-subtle p-4 font-mono text-caption break-words whitespace-pre-wrap">
              {JSON.stringify(data, (_, value: unknown) => value ?? MISSING, 2)}
            </pre>
          </Disclosure>
        </>
      ) : (
        <FailureAlert
          tone="warning"
          title="Risk limits are unavailable"
          error={limits.error}
          hideFix
          retry={limits.reload}
          retrying={limits.fetching}
        >
          The server still applies them.
        </FailureAlert>
      )}
    </SettingsSection>
  );
}
