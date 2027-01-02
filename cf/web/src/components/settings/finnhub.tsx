import { CircleCheck, Minus } from "lucide-react";
import { useRef, useState, type FormEvent } from "react";
import {
  KeyInput,
  NoticeSlot,
  SettingsSection,
  type Notice,
} from "@/components/settings/section";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { FailureAlert, Loading, Skeleton } from "@/components/ui/feedback";
import { Field } from "@/components/ui/field";
import { refreshAfterKeyChange, storeKey } from "@/lib/actions";
import { errorMessages, isUnclear } from "@/lib/api";
import { useResource } from "@/lib/resource";
import type { KeyStatus } from "@/lib/types";

export function FinnhubSection() {
  const keys = useResource<KeyStatus>("/api/keys/status");
  const [notice, setNotice] = useState<Notice | null>(null);
  const providers = keys.error ? undefined : keys.data?.providers;
  const known = providers !== undefined;
  const saved = (providers ?? []).some((row) => row.provider === "finnhub");
  return (
    <SettingsSection
      id="finnhub"
      data-testid="finnhub-card"
      title="Finnhub"
      badge={
        known && (
          <Badge tone={saved ? "gain" : "neutral"} icon={saved ? CircleCheck : Minus}>
            {saved ? "Saved" : "Not set"}
          </Badge>
        )
      }
      description={
        <>
          <p>Supplies earnings dates, so the wheel can stay clear of them.</p>
          <p>Put screening and new orders stop when an earnings date is missing.</p>
        </>
      }
    >
      {keys.loading ? (
        <Loading label="Checking for a saved Finnhub key">
          <Skeleton className="h-[18px] w-28" />
          <Skeleton className="mt-1.5 h-11 rounded-control" />
          <Skeleton className="mt-1.5 h-[18px] w-4/5" />
          <Skeleton className="mt-4 h-11 rounded-control sm:w-36" />
        </Loading>
      ) : (
        <>
          {!known && (
            <FailureAlert
              tone="warning"
              title="Key status is unavailable"
              error={keys.error}
              hideFix
              retry={keys.reload}
              retrying={keys.fetching}
            />
          )}
          <div hidden={!known}>
            <FinnhubKeyForm saved={saved} onResult={setNotice} />
          </div>
        </>
      )}
      <NoticeSlot notice={notice} />
    </SettingsSection>
  );
}

function FinnhubKeyForm({
  saved,
  onResult,
}: {
  saved: boolean;
  onResult: (notice: Notice | null) => void;
}) {
  const [key, setKey] = useState("");
  const [missing, setMissing] = useState(false);
  const [pending, setPending] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  async function save(event: FormEvent) {
    event.preventDefault();
    onResult(null);
    const value = key.trim();
    setMissing(!value);
    if (!value) return input.current?.focus();
    setPending(true);
    let result: Notice;
    try {
      await storeKey("finnhub", "api_key", value);
      setKey("");
      result = {
        tone: "success",
        title: "Finnhub key saved",
        // The server cannot test this key, and a wrong one only shows up as missing dates.
        text: "It has not been tested. If screening reports a missing earnings date, check it first.",
      };
    } catch (error) {
      result = {
        ...(isUnclear(error)
          ? {
              tone: "warning",
              title: "No clear answer from the server",
              text: "The Finnhub key may not have been saved. Save it again.",
            }
          : { tone: "danger", title: "The Finnhub key could not be saved" }),
        reasons: errorMessages(error),
      };
    }
    await refreshAfterKeyChange();
    onResult(result);
    setPending(false);
  }

  return (
    <form noValidate onSubmit={save}>
      <Field
        label={saved ? "New Finnhub API key" : "Finnhub API key"}
        // The server prefers its own key and does not report whether it has one.
        hint={
          saved
            ? "Replaces the saved key. If the server has its own key, that one is used first."
            : "You have not saved a key. Screening still works if the server has its own."
        }
        error={missing && "Enter your Finnhub API key."}
      >
        {(control) => (
          <KeyInput
            {...control}
            ref={input}
            type="password"
            data-testid="finnhub-key"
            name="finnhub-value"
            value={key}
            readOnly={pending}
            onChange={(event) => {
              setKey(event.target.value);
              setMissing(false);
            }}
          />
        )}
      </Field>
      <Button
        type="submit"
        data-testid="finnhub-store"
        variant={saved && !key ? "outline" : "primary"}
        pending={pending}
        className="mt-4 w-full sm:w-auto"
      >
        Save Finnhub key
      </Button>
    </form>
  );
}
