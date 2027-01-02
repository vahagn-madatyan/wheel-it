"use client";

import { useSearchParams } from "next/navigation";
import { Alert, FailureAlert, Loading, Skeleton } from "@/components/ui/feedback";
import { useResource } from "@/lib/resource";
import type { KeyStatus } from "@/lib/types";

/** Connected only when the server lists a saved access token. Undefined while unknown. */
export function useConnection() {
  const keys = useResource<KeyStatus>("/api/keys/status");
  const connected = keys.data?.providers?.some(
    (row) => row.provider === "alpaca" && row.key_name === "oauth_token",
  );
  return { keys, connected: keys.error ? undefined : connected };
}

/**
 * The result of coming back from Alpaca. Anyone can put text in the URL, so `?oauth=` only says
 * that someone came back: it is never shown, and the saved keys decide what is true.
 */
export function CallbackAlert() {
  const callback = useSearchParams().get("oauth");
  const { keys, connected } = useConnection();
  if (!callback) return null;
  if (keys.loading) {
    return (
      <Loading label="Checking the connection" className="mb-6">
        <Skeleton className="h-20 rounded-[12px]" />
      </Loading>
    );
  }
  if (keys.error) {
    return (
      <FailureAlert
        tone="warning"
        className="mb-6"
        title="The connection could not be checked"
        error={keys.error}
        retry={keys.reload}
        retrying={keys.fetching}
        data-testid="oauth-unchecked"
      />
    );
  }
  if (connected && callback === "connected") {
    return (
      <Alert tone="success" className="mb-6" title="Connection saved" data-testid="oauth-connected">
        Wheel can now use your Alpaca paper account.
      </Alert>
    );
  }
  return (
    <Alert
      tone="danger"
      className="mb-6"
      title={connected ? "The new connection did not finish" : "Alpaca did not connect"}
      data-testid="oauth-error"
    >
      {connected
        ? "Your earlier connection is still saved."
        : "No connection was saved. Choose how to connect below."}
    </Alert>
  );
}
