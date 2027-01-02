import { CircleCheck, TriangleAlert } from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useState } from "react";
import { DeleteAlpacaKeys } from "@/components/settings/alpaca-delete";
import { AlpacaKeyForm } from "@/components/settings/alpaca-form";
import {
  ActionRow,
  NoticeSlot,
  SettingsSection,
  type Notice,
} from "@/components/settings/section";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { FailureAlert, Loading, Skeleton } from "@/components/ui/feedback";
import { verifyAlpacaKeys } from "@/lib/actions";
import { errorMessages } from "@/lib/api";
import { useResource } from "@/lib/resource";
import type { Features, KeyStatus } from "@/lib/types";

/** Each result appears next to the button that caused it. Only the latest one is kept. */
type Place = "top" | "verify" | "save";

export function AlpacaSection() {
  const keys = useResource<KeyStatus>("/api/keys/status");
  const features = useResource<Features>("/api/features");
  const [notice, setNotice] = useState<(Notice & { at: Place }) | null>(null);
  /** The sign-in result is old news once the user changes something here. */
  const [acted, setActed] = useState(false);

  const providers = keys.error ? undefined : keys.data?.providers;
  const known = providers !== undefined;
  const rows = (providers ?? []).filter((row) => row.provider === "alpaca");
  const masked = new Map(rows.map((row) => [row.key_name, row.masked || "••••••••"]));
  const hasKey = masked.has("api_key");
  const hasSecret = masked.has("secret_key");
  const connected = masked.has("oauth_token");
  const usable = connected || (hasKey && hasSecret);
  const what = [(hasKey || hasSecret) && "paper keys", connected && "Alpaca sign-in"]
    .filter(Boolean)
    .join(" and ");
  const connectOffered = features.data?.alpaca_oauth === true;

  function show(at: Place, next: Notice | null) {
    setActed(true);
    setNotice(next && { ...next, at });
  }
  const noticeAt = (at: Place) => (notice?.at === at ? notice : null);

  return (
    <SettingsSection
      id="alpaca"
      data-testid="alpaca-paper-keys"
      title="Alpaca account"
      badge={
        known && (
          <Badge tone={usable ? "gain" : "warning"} icon={usable ? CircleCheck : TriangleAlert}>
            {usable ? "Saved" : rows.length > 0 ? "Incomplete" : "Not set"}
          </Badge>
        )
      }
      description={
        <>
          <p>
            Your paper account supplies account values and option prices, and receives your paper
            orders.
          </p>
          <p>Use keys from a paper account. Live keys do not work here.</p>
          <p>Saved keys are encrypted on the server and never shown again.</p>
        </>
      }
    >
      <NoticeSlot takeFocus notice={noticeAt("top")} className="mb-5" />
      {keys.loading ? (
        <AlpacaSkeleton />
      ) : (
        <>
          {!known && (
            <FailureAlert
              tone="warning"
              title="Saved keys are unavailable"
              error={keys.error}
              hideFix
              retry={keys.reload}
              retrying={keys.fetching}
            />
          )}
          {known && !acted && (
            <Suspense fallback={null}>
              <ConnectResult connected={connected} />
            </Suspense>
          )}
          {rows.length > 0 && (
            <SavedKeys
              masked={masked}
              complete={hasKey && hasSecret}
              onResult={(next) => show("verify", next)}
            />
          )}
          <NoticeSlot notice={noticeAt("verify")} />
          {/* Hidden, not removed: an unsaved secret must survive a failed status read. */}
          <div hidden={!known}>
            <AlpacaKeyForm
              hasKey={hasKey}
              hasSecret={hasSecret}
              connected={connected}
              onResult={(next) => show("save", next)}
            />
          </div>
          <NoticeSlot notice={noticeAt("save")} />
          {known && connectOffered && (
            <ActionRow title="Connect Alpaca" text="Sign in at Alpaca instead of pasting keys.">
              <Button asChild variant="outline">
                <Link href="/connect/alpaca">Connect Alpaca</Link>
              </Button>
            </ActionRow>
          )}
          {rows.length > 0 && (
            <DeleteAlpacaKeys
              what={what}
              onDeleted={() => show("top", { tone: "success", title: `Deleted your ${what}` })}
              onUnclear={(error) =>
                show("top", {
                  tone: "warning",
                  title: "No clear answer from the server",
                  reasons: errorMessages(error),
                  text: `Your ${what} may already be deleted. Check what is saved below.`,
                })
              }
            />
          )}
        </>
      )}
    </SettingsSection>
  );
}

const LABELS = [
  ["api_key", "Paper API key"],
  ["secret_key", "Paper secret"],
  ["oauth_token", "Alpaca sign-in"],
] as const;

function SavedKeys({
  masked,
  complete,
  onResult,
}: {
  /** Masked values by key name. */
  masked: Map<string, string>;
  /** Both paper keys are saved. The server can only check them as a pair. */
  complete: boolean;
  onResult: (notice: Notice | null) => void;
}) {
  const [pending, setPending] = useState(false);
  const connected = masked.has("oauth_token");
  const onlyConnect = connected && masked.size === 1;
  const listed = LABELS.filter(([name]) =>
    name === "oauth_token" ? connected : !onlyConnect,
  );

  async function verify() {
    onResult(null);
    setPending(true);
    try {
      const refusal = await verifyAlpacaKeys();
      onResult(
        refusal === null
          ? { tone: "success", title: "Alpaca accepted your paper keys" }
          : { tone: "danger", title: "Verification failed", reasons: [refusal] },
      );
    } catch (error) {
      onResult({
        tone: "danger",
        title: "The keys could not be checked",
        reasons: errorMessages(error),
      });
    } finally {
      setPending(false);
    }
  }

  return (
    <div>
      <dl
        data-testid="alpaca-masked-keys"
        className="-mt-3 divide-y divide-divider border-b border-divider text-body"
      >
        {listed.map(([name, label]) => {
          const value = masked.get(name);
          return (
            <div key={name} className="flex min-h-12 items-center justify-between gap-4">
              <dt>{label}</dt>
              <dd className={value ? "text-muted-foreground" : "font-medium text-warning"}>
                {value ? (
                  <>
                    <span aria-hidden>{value}</span>
                    <span className="sr-only">Saved</span>
                  </>
                ) : (
                  "Not saved"
                )}
              </dd>
            </div>
          );
        })}
      </dl>
      {!onlyConnect && (
        <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-2">
          <Button
            data-testid="alpaca-verify"
            variant="outline"
            pending={pending}
            disabled={!complete}
            onClick={verify}
            className="w-full sm:w-auto"
          >
            Verify
          </Button>
          <p className="min-w-0 flex-1 basis-48 text-secondary text-pretty text-muted-foreground">
            {complete
              ? "Asks Alpaca if it accepts the saved keys. No order is placed."
              : "Alpaca needs both. Save the missing one below."}
          </p>
        </div>
      )}
      {connected && complete && (
        <p className="mt-3 text-secondary text-muted-foreground">
          Your Alpaca sign-in is used instead of the paper keys while both are saved.
        </p>
      )}
    </div>
  );
}

const CONNECT: Record<"saved" | "failed" | "failedKept", Notice> = {
  saved: {
    tone: "success",
    title: "Your Alpaca sign-in is saved",
    text: "Wheel now uses it for your paper account.",
  },
  failed: {
    tone: "danger",
    title: "The Alpaca sign-in did not finish",
    text: "Nothing was saved. Start it again, or use paper keys.",
  },
  failedKept: {
    tone: "danger",
    title: "The Alpaca sign-in did not finish",
    text: "Your earlier sign-in is still saved.",
  },
};

/** Shown after returning from Alpaca. The URL value only picks a message and is never printed. */
function ConnectResult({ connected }: { connected: boolean }) {
  const value = useSearchParams().get("oauth");
  if (!value) return null;
  const success = value === "connected" && connected;
  return (
    <NoticeSlot
      notice={CONNECT[success ? "saved" : connected ? "failedKept" : "failed"]}
      className="mb-5"
    />
  );
}

function AlpacaSkeleton() {
  return (
    <Loading label="Loading your saved keys">
      <div aria-hidden className="-mt-3 divide-y divide-divider border-b border-divider">
        {[0, 1].map((row) => (
          <div key={row} className="flex min-h-12 items-center justify-between">
            <Skeleton className="h-4 w-28" />
            <Skeleton className="h-4 w-16" />
          </div>
        ))}
      </div>
      <Skeleton className="mt-4 h-11 rounded-control sm:w-20" />
      {[0, 1].map((row) => (
        <div key={row} className={row === 0 ? "mt-7" : "mt-4"}>
          <Skeleton className="h-[18px] w-24" />
          <Skeleton className="mt-1.5 h-11 rounded-control" />
        </div>
      ))}
      <Skeleton className="mt-4 h-11 rounded-control sm:w-36" />
    </Loading>
  );
}
