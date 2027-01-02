import { CircleCheck, TriangleAlert } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { budgetText, parseBudget } from "@/components/settings/budget-amount";
import { NoticeSlot, SettingsSection, type Notice } from "@/components/settings/section";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { FailureAlert, Loading, Skeleton } from "@/components/ui/feedback";
import { Field, Input } from "@/components/ui/field";
import { confirmBudget } from "@/lib/actions";
import { errorMessages, isUnclear } from "@/lib/api";
import { money } from "@/lib/format";
import { useResource } from "@/lib/resource";
import type { Budget } from "@/lib/types";

export function BudgetSection() {
  const budget = useResource<Budget>("/api/account/budget");
  const [notice, setNotice] = useState<Notice | null>(null);
  /** The amount the server just accepted, until the next read returns it. */
  const [saved, setSaved] = useState<number | null>(null);
  useEffect(() => setSaved(null), [budget.data]);

  const data = budget.error ? undefined : budget.data;
  const active = saved ?? (data?.confirmed ? (data.budget ?? null) : null);
  return (
    <SettingsSection
      id="budget"
      title="Budget"
      badge={
        data && (
          <Badge
            data-testid="budget-status"
            tone={active === null ? "warning" : "gain"}
            icon={active === null ? TriangleAlert : CircleCheck}
          >
            {active === null ? "Not confirmed" : "Confirmed"}
          </Badge>
        )
      }
      description={
        <>
          <p>Limits which stocks the Screener shows and how much new orders can commit in a day.</p>
          {data && active === null && (
            <p>Screening and trading stay off until you confirm an amount.</p>
          )}
        </>
      }
    >
      {budget.loading ? (
        <Loading label="Loading your budget">
          <Skeleton className="h-[18px] w-24" />
          <Skeleton className="mt-1.5 h-11 rounded-control" />
          <Skeleton className="mt-1.5 h-[18px] w-3/5" />
          <Skeleton className="mt-4 h-11 rounded-control sm:w-36" />
        </Loading>
      ) : data ? (
        <BudgetForm
          active={active}
          suggested={data.suggested_budget}
          onStart={() => setNotice(null)}
          onSaved={(amount) => {
            setSaved(amount);
            setNotice({
              tone: "success",
              title: "Budget confirmed",
              text: `New screens and orders use ${money(amount)} from now on.`,
            });
          }}
          onFailed={(error) =>
            setNotice({
              ...(isUnclear(error)
                ? {
                    tone: "warning",
                    title: "No clear answer from the server",
                    text: "The budget may have been saved. Check the amount above.",
                  }
                : { tone: "danger", title: "The budget could not be saved" }),
              reasons: errorMessages(error),
            })
          }
        />
      ) : (
        <FailureAlert
          tone="warning"
          title="Your budget is unavailable"
          error={budget.error}
          hideFix
          retry={budget.reload}
          retrying={budget.fetching}
        />
      )}
      <NoticeSlot notice={notice} />
    </SettingsSection>
  );
}

function BudgetForm({
  active,
  suggested,
  onStart,
  onSaved,
  onFailed,
}: {
  active: number | null;
  suggested: number | undefined;
  onStart: () => void;
  onSaved: (amount: number) => void;
  onFailed: (error: unknown) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const confirm = useRef<HTMLButtonElement>(null);
  /** What the user typed. Null until then, so a later response can never replace their text. */
  const [draft, setDraft] = useState<string | null>(null);
  const [invalid, setInvalid] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const shown = active ?? suggested;
  const text = draft ?? (shown === undefined ? "" : budgetText(shown));
  const typed = parseBudget(text);
  const isActive = active !== null && "value" in typed && typed.value === active;

  async function submit(event: FormEvent) {
    event.preventDefault();
    onStart();
    const amount = parseBudget(text);
    if ("error" in amount) {
      setInvalid(amount.error);
      input.current?.focus();
      return;
    }
    setPending(true);
    try {
      await confirmBudget(amount.value);
      setDraft(null);
      onSaved(amount.value);
    } catch (error) {
      onFailed(error);
    } finally {
      setPending(false);
    }
  }

  let hint: string;
  if (active !== null) {
    hint = isActive ? "This is your active budget." : `Not saved yet. ${money(active)} is still active.`;
  } else if (draft === null && suggested !== undefined) {
    hint = `${money(suggested)} is only a suggestion. Nothing is active until you press Confirm budget.`;
  } else {
    hint = "Nothing is active until you press Confirm budget.";
  }
  return (
    <form noValidate onSubmit={submit}>
      <Field label="Budget amount" hint={hint} error={invalid}>
        {(control) => (
          <div className="relative">
            <span
              aria-hidden
              className="pointer-events-none absolute inset-y-0 left-3 flex items-center text-base text-muted-foreground"
            >
              $
            </span>
            <Input
              {...control}
              ref={input}
              data-testid="budget-input"
              name="budget"
              inputMode="decimal"
              autoComplete="off"
              className="num pl-7"
              value={text}
              readOnly={pending}
              onKeyDown={(event) => {
                // Enter must not confirm an amount nobody typed. It moves to the button instead.
                if (event.key !== "Enter" || active !== null || draft !== null) return;
                event.preventDefault();
                confirm.current?.focus();
              }}
              onChange={(event) => {
                setDraft(event.target.value);
                setInvalid(null);
                onStart();
              }}
            />
          </div>
        )}
      </Field>
      <Button
        ref={confirm}
        type="submit"
        data-testid="budget-confirm"
        variant={isActive ? "outline" : "primary"}
        pending={pending}
        className="mt-4 w-full sm:w-auto"
      >
        {active === null ? "Confirm budget" : "Update budget"}
      </Button>
    </form>
  );
}
