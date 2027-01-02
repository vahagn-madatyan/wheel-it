"use client";

import type { LucideIcon } from "lucide-react";
import { useState, type ComponentProps, type FormEvent, type ReactNode, type RefObject } from "react";
import { PRESETS, parseTickers, type Preset, type PutQuery } from "@/components/screener/run";
import { Button } from "@/components/ui/button";
import { Disclosure } from "@/components/ui/collapsible";
import { Field, Input } from "@/components/ui/field";
import { FailureAlert, Loading, Skeleton } from "@/components/ui/feedback";
import { Select } from "@/components/ui/select";
import { plural } from "@/lib/format";
import { parseOcc } from "@/lib/occ";
import { useResource } from "@/lib/resource";
import type { Features, Position, PositionsResponse } from "@/lib/types";

/** What each preset changes. Mirrors `PRESETS` in `cf/api/src/screener/constants.ts`. */
const PRESET_INFO: Record<Preset, { label: string; hint: string }> = {
  conservative: {
    label: "Conservative",
    hint: "Companies worth $10 billion or more, priced above their 200-day average. Shows puts about 45 days out.",
  },
  moderate: {
    label: "Moderate",
    hint: "Companies worth $2 billion or more. Shows puts about 30 days out.",
  },
  aggressive: {
    label: "Aggressive",
    hint: "Companies worth $1 billion or more, with higher estimated premiums. Shows puts about 30 days out.",
  },
};

export function presetLabel(preset: Preset): string {
  return PRESET_INFO[preset].label;
}

function TickerInput({
  onChange,
  ...props
}: Omit<ComponentProps<"input">, "onChange"> & { onChange: (value: string) => void }) {
  return (
    <Input
      autoCapitalize="characters"
      autoComplete="off"
      autoCorrect="off"
      spellCheck={false}
      enterKeyHint="go"
      onChange={(event) => {
        const field = event.currentTarget;
        const caret = field.selectionStart;
        // Changing the field itself keeps the caret in place when editing mid-text.
        field.value = field.value.toUpperCase();
        field.setSelectionRange(caret, caret);
        onChange(field.value);
      }}
      {...props}
    />
  );
}

/** A shortcut that fills the ticker field. It never runs anything. */
export function TickerChip({
  icon: Icon,
  selected,
  onPress,
  children,
}: {
  icon?: LucideIcon;
  selected: boolean;
  onPress: () => void;
  children: ReactNode;
}) {
  return (
    <Button
      variant="outline"
      aria-pressed={selected}
      onClick={onPress}
      className="min-w-14 px-3 font-medium aria-pressed:border-primary aria-pressed:bg-primary-soft"
    >
      {Icon && <Icon aria-hidden />}
      {children}
    </Button>
  );
}

const formGrid = "grid gap-5 p-(--card-padding) md:items-start md:gap-4 lg:gap-5";
/** From 768px to 1023px the button sits on the fields' line, below the 24px label. */
const runButton = "w-full md:mt-6 md:w-auto lg:mt-0 lg:w-full";

export function PutForm({
  tickers,
  onTickers,
  preset,
  onPreset,
  running,
  disabled,
  onRun,
  inputRef,
}: {
  tickers: string;
  onTickers: (value: string) => void;
  preset: Preset;
  onPreset: (value: Preset) => void;
  running: boolean;
  disabled: boolean;
  onRun: (query: PutQuery) => void;
  inputRef: RefObject<HTMLInputElement | null>;
}) {
  const [empty, setEmpty] = useState(false);
  function submit(event: FormEvent) {
    event.preventDefault();
    const list = parseTickers(tickers);
    setEmpty(list.length === 0);
    if (list.length === 0) inputRef.current?.focus();
    else onRun({ tickers: list, preset });
  }
  return (
    <>
      <form
        onSubmit={submit}
        className={`${formGrid} md:grid-cols-[minmax(0,1fr)_240px_auto] lg:grid-cols-1`}
      >
        <Field
          label="Tickers"
          hint="Use commas or spaces. Free stock data covers about two new tickers a minute."
          error={empty && !tickers.trim() ? "Enter at least one ticker." : undefined}
        >
          {(control) => (
            <TickerInput
              {...control}
              ref={inputRef}
              data-testid="put-symbols"
              value={tickers}
              onChange={onTickers}
            />
          )}
        </Field>
        <Field label="Preset" hint={PRESET_INFO[preset].hint}>
          {(control) => (
            <Select
              id={control.id}
              data-testid="put-preset"
              value={preset}
              onChange={onPreset}
              options={PRESETS.map((value) => ({ value, label: PRESET_INFO[value].label }))}
            />
          )}
        </Field>
        <Button
          type="submit"
          data-testid="run-puts"
          pending={running}
          disabled={disabled}
          className={runButton}
        >
          {running ? "Screening" : "Run screen"}
        </Button>
      </form>
      <FreeDataNote />
    </>
  );
}

const FREE_PLAN_FALLBACK = ["P/E", "ROE", "margins", "dividend", "beta", "D/E", "sales growth"];

function FreeDataNote() {
  const features = useResource<Features>("/api/features");
  const names = features.data?.free_plan_unavailable ?? FREE_PLAN_FALLBACK;
  return (
    <div data-testid="free-data-unavailable" className="border-t border-divider">
      <Disclosure
        label={`${names.length} filters are off on free data`}
        triggerClassName="px-(--card-padding) min-h-13 focus-visible:-outline-offset-2"
        contentClassName="px-(--card-padding) pb-(--card-padding) text-secondary text-muted-foreground"
      >
        <ul className="grid gap-1.5 md:grid-cols-2 lg:grid-cols-1">
          {names.map((name) => (
            <li key={name} className="first-letter:uppercase">
              {name} — not available on free data
            </li>
          ))}
        </ul>
        <p className="mt-3 text-pretty">
          Screens skip these, and scores use neutral values in their place. Missing earnings dates,
          quotes or option chains still stop a screen.
        </p>
      </Disclosure>
    </div>
  );
}

export interface HeldShares {
  symbol: string;
  shares: number;
  /** Calls already sold on this stock. Each one is backed by 100 of the shares. */
  callsSold: number;
}

/** Stocks with a full 100-share lot, which is what one covered call needs. */
export function heldShares(positions: Position[]): HeldShares[] {
  return positions
    .filter((row) => !parseOcc(row.symbol) && row.qty >= 100)
    .map((row) => ({
      symbol: row.symbol,
      shares: row.qty,
      callsSold: positions.reduce((total, leg) => {
        const contract = parseOcc(leg.symbol);
        const sold = contract?.underlying === row.symbol && contract.right === "call" && leg.qty < 0;
        return sold ? total - leg.qty : total;
      }, 0),
    }))
    .sort((a, b) => a.symbol.localeCompare(b.symbol));
}

export function CallForm({
  ticker,
  onTicker,
  running,
  disabled,
  onRun,
  inputRef,
}: {
  ticker: string;
  onTicker: (value: string) => void;
  running: boolean;
  disabled: boolean;
  onRun: (ticker: string) => void;
  inputRef: RefObject<HTMLInputElement | null>;
}) {
  const [error, setError] = useState<string>();
  function change(value: string) {
    setError(undefined);
    onTicker(value);
  }
  function submit(event: FormEvent) {
    event.preventDefault();
    const [only, ...extra] = parseTickers(ticker);
    if (!only) setError("Enter a ticker.");
    else if (extra.length > 0) setError("Enter one ticker at a time.");
    else onRun(only);
  }
  return (
    <form onSubmit={submit} className={`${formGrid} md:grid-cols-[minmax(0,1fr)_auto] lg:grid-cols-1`}>
      <div className="grid gap-5">
        <Field
          label="Ticker"
          hint="One covered call needs 100 shares of the stock in your account."
          error={error}
        >
          {(control) => (
            <TickerInput
              {...control}
              ref={inputRef}
              data-testid="call-symbol"
              value={ticker}
              onChange={change}
            />
          )}
        </Field>
        <HeldShortcuts selected={ticker.trim()} onSelect={change} />
      </div>
      <Button
        type="submit"
        data-testid="run-calls"
        pending={running}
        disabled={disabled}
        className={runButton}
      >
        {running ? "Screening" : "Run screen"}
      </Button>
    </form>
  );
}

function HeldShortcuts({
  selected,
  onSelect,
}: {
  selected: string;
  onSelect: (symbol: string) => void;
}) {
  const positions = useResource<PositionsResponse>("/api/positions");
  if (positions.loading) {
    return (
      <Loading label="Loading your shares">
        <Skeleton className="h-4 w-40" />
        <div className="mt-2 flex gap-2">
          <Skeleton className="h-11 w-32 rounded-control" />
          <Skeleton className="h-11 w-32 rounded-control" />
        </div>
      </Loading>
    );
  }
  if (positions.error) {
    return (
      <FailureAlert
        tone="warning"
        title="Your shares could not be loaded"
        error={positions.error}
        retry={positions.reload}
        retrying={positions.fetching}
      >
        <p className="mt-1">You can still type a ticker.</p>
      </FailureAlert>
    );
  }
  const held = heldShares(positions.data?.positions ?? []);
  if (held.length === 0) {
    return (
      <p className="rounded-[12px] bg-subtle px-4 py-3 text-secondary text-pretty">
        You have no stock with 100 or more shares yet. Shares arrive when a put you sold is assigned.
      </p>
    );
  }
  return (
    <div role="group" aria-labelledby="held-shares">
      <p id="held-shares" className="text-secondary font-medium">
        Your shares
      </p>
      <div className="mt-2 flex flex-wrap gap-2">
        {held.map(({ symbol, shares }) => (
          <TickerChip
            key={symbol}
            selected={selected === symbol}
            onPress={() => onSelect(symbol)}
          >
            {symbol}
            <span className="num font-normal text-muted-foreground">{plural(shares, "share")}</span>
          </TickerChip>
        ))}
      </div>
    </div>
  );
}
