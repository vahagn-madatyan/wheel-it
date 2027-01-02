import { Check } from "lucide-react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { useResource, type Resource } from "@/lib/resource";
import type { Account, Budget, KeyStatus, OrdersResponse, PositionsResponse } from "@/lib/types";
import { cn } from "@/lib/utils";

/** Setup steps, ticked off from what the server reports. Hidden once everything is done. */
export function SetupChecklist({ account }: { account: Resource<Account> }) {
  const keys = useResource<KeyStatus>("/api/keys/status");
  const budget = useResource<Budget>("/api/account/budget");
  const orders = useResource<OrdersResponse>("/api/orders");
  const positions = useResource<PositionsResponse>("/api/positions");
  if ([keys, budget, orders, positions, account].some((item) => item.loading)) return null;
  // Without these two the checklist would be guessing.
  if (keys.error || budget.error) return null;

  const saved = new Set(
    (keys.data?.providers ?? [])
      .filter((row) => row.provider === "alpaca")
      .map((row) => row.key_name),
  );
  const connected =
    Boolean(account.data && !account.error) ||
    saved.has("oauth_token") ||
    (saved.has("api_key") && saved.has("secret_key"));
  const confirmed = budget.data?.confirmed === true;
  const started =
    (orders.data?.orders.length ?? 0) > 0 || (positions.data?.positions.length ?? 0) > 0;
  if (connected && confirmed && started) return null;
  // A failed read does not mean that nothing was ever traded.
  if (connected && confirmed && (orders.error || positions.error)) return null;

  const steps = [
    {
      done: connected,
      title: "Connect your paper account",
      body: "Save your Alpaca paper API keys.",
      href: "/settings#alpaca",
      action: "Add paper keys",
    },
    {
      done: confirmed,
      title: "Confirm your budget",
      body: "Nothing can be screened or traded until you do.",
      href: "/settings#budget",
      action: "Confirm budget",
    },
    {
      done: started,
      title: "Screen stocks",
      body: "Find a cash-secured put to propose.",
      href: "/screener",
      action: "Open screener",
    },
  ];
  const next = steps.findIndex((step) => !step.done);
  return (
    <Card aria-labelledby="setup" className="mb-6 lg:mb-8" data-testid="setup-checklist">
      <CardHeader
        id="setup"
        title="Finish setting up"
        description={`${steps.filter((step) => step.done).length} of ${steps.length} done`}
      />
      <ol className="mt-2 divide-y divide-divider">
        {steps.map((step, index) => (
          <li
            key={step.title}
            className="flex min-h-16 flex-wrap items-center gap-x-4 gap-y-3 px-(--card-padding) py-3"
          >
            <span
              className={cn(
                "num flex size-7 shrink-0 items-center justify-center rounded-full border text-secondary font-semibold",
                step.done ? "border-gain bg-gain-soft text-gain" : "border-input text-foreground",
              )}
            >
              {step.done ? <Check aria-hidden className="size-4 stroke-[2.5]" /> : index + 1}
              {step.done && <span className="sr-only">Done</span>}
            </span>
            <div className="min-w-0 flex-1 basis-48">
              <div className={cn("text-body font-medium", step.done && "text-muted-foreground")}>
                {step.title}
              </div>
              {!step.done && <p className="text-secondary text-muted-foreground">{step.body}</p>}
            </div>
            {index === next && (
              <Button asChild className="w-full sm:w-auto">
                <Link href={step.href}>{step.action}</Link>
              </Button>
            )}
          </li>
        ))}
      </ol>
    </Card>
  );
}
