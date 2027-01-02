"use client";

import { Check, Copy } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { optionLabel } from "@/lib/occ";
import { cn } from "@/lib/utils";

/** A 36px ticker mark. The ticker itself is always written next to it. */
export function TickerMonogram({ ticker, className }: { ticker: string; className?: string }) {
  return (
    <span
      aria-hidden
      className={cn(
        "flex size-9 shrink-0 items-center justify-center rounded-control bg-data-soft text-secondary font-semibold tracking-[-0.01em]",
        className,
      )}
    >
      {ticker.replace(/[^A-Za-z0-9]/g, "").slice(0, 2).toUpperCase() || "?"}
    </span>
  );
}

/** Readable contract name, such as “MSFT $380 Put · Jul 17”. */
export function OptionLabel({ symbol, className }: { symbol: string | null; className?: string }) {
  // If it wraps, the dot ends the first line and the date stays whole.
  const [contract, ...expiry] = optionLabel(symbol).split(" · ");
  const date = expiry.join(" · ").replaceAll(" ", "\u00a0");
  return (
    <span className={cn("num", className)}>
      {contract}
      {date && `\u00a0· ${date}`}
    </span>
  );
}

/** A raw identifier with a copy button. For details only, never for headings. */
export function CopyableId({
  label,
  value,
  className,
}: {
  label: string;
  value: string;
  className?: string;
}) {
  const [copied, setCopied] = useState(false);
  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      toast.error("Could not copy. Select the text instead.");
    }
  }
  return (
    <div className={cn("flex items-center justify-between gap-3", className)}>
      <div className="min-w-0">
        <div className="text-caption text-muted-foreground">{label}</div>
        <div className="font-mono text-secondary break-all">{value}</div>
      </div>
      <Button
        variant="ghost"
        size="icon"
        onClick={copy}
        aria-label={copied ? "Copied" : `Copy: ${label}`}
      >
        {copied ? <Check aria-hidden className="text-gain" /> : <Copy aria-hidden />}
      </Button>
    </div>
  );
}
