"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { CallResults } from "@/components/screener/call-results";
import { CallForm, PutForm } from "@/components/screener/filters";
import { useProposal } from "@/components/screener/proposal";
import { matches, PutResults } from "@/components/screener/put-results";
import { startSort, type Sort } from "@/components/screener/results-table";
import { useRun, type Preset, type PutQuery, type Run } from "@/components/screener/run";
import { PageHeader } from "@/components/domain/page-header";
import { useTradingState } from "@/components/shell/status";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Alert } from "@/components/ui/feedback";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/segmented";
import { screenCalls, screenPuts } from "@/lib/actions";
import { plural } from "@/lib/format";
import { useResource } from "@/lib/resource";
import type { Budget, CallScreenResults, PutScreenResults } from "@/lib/types";
import { cn } from "@/lib/utils";

/** State lives here so each tab keeps its input and results while the other one is open. */
export function Screener() {
  const [tickers, setTickers] = useState("");
  const [preset, setPreset] = useState<Preset>("moderate");
  const [sort, setSort] = useState<Sort>(startSort("wheelScore"));
  const [putRun, startPuts] = useRun<PutQuery, PutScreenResults>();
  const putProposal = useProposal("sell_put");

  const [ticker, setTicker] = useState("");
  const [callRun, startCalls] = useRun<string, CallScreenResults>();
  const callProposal = useProposal("sell_call");

  const input = useRef<HTMLInputElement>(null);
  /** Retry goes through the form, so it uses what the form shows now. */
  const retry = () => input.current?.form?.requestSubmit();

  function runPuts(query: PutQuery) {
    putProposal.clear();
    void startPuts(query, () => screenPuts(query.tickers, query.preset));
  }
  function runCalls(symbol: string) {
    callProposal.clear();
    void startCalls(symbol, () => screenCalls(symbol));
  }

  return (
    <div data-testid="screener">
      <PageHeader
        title="Screener"
        description="Find a put to sell, or a covered call on shares you hold."
      />
      <BudgetNotice />
      <Tabs defaultValue="puts">
        <TabsList aria-label="What to sell" className="lg:w-80">
          <TabsTrigger value="puts">Puts</TabsTrigger>
          <TabsTrigger value="calls">Covered calls</TabsTrigger>
        </TabsList>
        <TabsContent value="puts" className="mt-4 lg:mt-6">
          <Columns
            status={putRun.status}
            found={putRun.status === "done" ? matches(putRun.data.results.length) : ""}
            form={
              <PutForm
                tickers={tickers}
                onTickers={setTickers}
                preset={preset}
                onPreset={setPreset}
                running={putRun.status === "running"}
                disabled={putProposal.pending !== null}
                onRun={runPuts}
                inputRef={input}
              />
            }
          >
            <PutResults
              run={putRun}
              tickers={tickers}
              onTickers={setTickers}
              onRetry={retry}
              onEdit={() => input.current?.focus()}
              sort={sort}
              onSort={setSort}
              proposal={putProposal}
            />
          </Columns>
        </TabsContent>
        <TabsContent value="calls" className="mt-4 lg:mt-6">
          <Columns
            status={callRun.status}
            found={callRun.status === "done" ? plural(callRun.data.calls.length, "contract") : ""}
            form={
              <CallForm
                ticker={ticker}
                onTicker={setTicker}
                running={callRun.status === "running"}
                disabled={callProposal.pending !== null}
                onRun={runCalls}
                inputRef={input}
              />
            }
          >
            <CallResults run={callRun} onRetry={retry} proposal={callProposal} />
          </Columns>
        </TabsContent>
      </Tabs>
    </div>
  );
}

/** The form beside its results, or above them below 1024px. */
function Columns({
  form,
  status,
  found,
  children,
}: {
  form: ReactNode;
  status: Run<unknown, unknown>["status"];
  /** Read out when a run finishes. */
  found: string;
  children: ReactNode;
}) {
  const stopped = useTradingState().state === "stopped";
  const results = useRef<HTMLDivElement>(null);
  const ran = useRef(false);
  useEffect(() => {
    if (status === "running") {
      ran.current = true;
      showResults(results.current);
    } else if (ran.current && document.activeElement === document.body) {
      // The Run button was disabled meanwhile, which drops keyboard focus.
      results.current?.focus({ preventScroll: true });
    }
  }, [status]);
  return (
    <div className="grid gap-6 lg:grid-cols-[320px_minmax(0,1fr)] lg:gap-8">
      <Card
        className={cn(
          "lg:sticky lg:self-start",
          // The "Trading stopped" bar is sticky above this panel.
          stopped
            ? "lg:top-[calc(var(--banner-height)+84px)]"
            : "lg:top-[calc(var(--banner-height)+24px)]",
        )}
      >
        {form}
      </Card>
      <div
        ref={results}
        role="region"
        aria-label="Results"
        tabIndex={-1}
        className={cn(
          "min-w-0 outline-none",
          // Short results still need the height to scroll to the top of a small screen.
          status !== "idle" &&
            "max-lg:min-h-[calc(100dvh-var(--banner-height)-var(--tab-bar-height)-96px)]",
        )}
      >
        <p role="status" className="sr-only">
          {found}
        </p>
        {children}
      </div>
    </div>
  );
}

/** When results sit below the form, a run closes the keyboard and scrolls down to them. */
function showResults(target: HTMLElement | null) {
  if (window.matchMedia("(min-width: 1024px)").matches) return;
  if (document.activeElement instanceof HTMLInputElement) document.activeElement.blur();
  const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  target?.scrollIntoView({ block: "start", behavior: still ? "auto" : "smooth" });
}

function BudgetNotice() {
  const budget = useResource<Budget>("/api/account/budget");
  if (budget.error || budget.data?.confirmed !== false) return null;
  return (
    <Alert
      tone="warning"
      title="Confirm your budget first"
      className="mb-6"
      action={
        <Button asChild variant="outline">
          <Link href="/settings#budget">Confirm budget</Link>
        </Button>
      }
    >
      The server blocks every screen and proposal until you do.
    </Alert>
  );
}
