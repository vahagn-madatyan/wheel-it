"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Button, Card } from "@/components/ui";
import { apiJson } from "@/lib/api";

export default function ConnectAlpacaPage() {
  const [enabled, setEnabled] = useState(false);
  const [status, setStatus] = useState<string | null>(null);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get("oauth")) setStatus(params.get("oauth"));
    apiJson<{ alpaca_oauth: boolean }>("/api/features")
      .then((data) => setEnabled(Boolean(data.alpaca_oauth)))
      .catch(() => setEnabled(false));
  }, []);

  return (
    <div className="space-y-4" data-testid="connect-alpaca">
      <h1 className="text-2xl font-semibold">Connect with Alpaca</h1>
      <Card>
        <p className="text-sm text-muted-foreground">
          Alpaca Connect is paper-only. The app requests trading access for a paper account.
          Live trading stays disabled.
        </p>
        {status && <p className="mt-3 text-sm text-primary">OAuth status: {status}</p>}
        {!enabled && (
          <p className="mt-3 text-sm text-muted-foreground" data-testid="oauth-disabled">
            Alpaca Connect is off for the beta until the compliance review finishes.
            Paper API keys in Settings remain the connection path.
          </p>
        )}
        <ol className="mt-4 list-decimal space-y-2 pl-5 text-sm">
          <li>Start Connect with Alpaca.</li>
          <li>Sign in on Alpaca and approve paper trading access.</li>
          <li>Return here. The callback stores the token encrypted and never shows it.</li>
        </ol>
        <div className="mt-4 flex flex-wrap gap-2">
          {enabled ? (
            <a href="/api/alpaca/oauth/start">
              <Button type="button" data-testid="oauth-start">Connect with Alpaca</Button>
            </a>
          ) : (
            <Button type="button" data-testid="oauth-start" disabled>
              Connect with Alpaca
            </Button>
          )}
          <Link href="/settings">
            <Button type="button" variant="secondary">Back to Settings</Button>
          </Link>
        </div>
      </Card>
      <Card>
        <h2 className="font-medium">What Alpaca will ask</h2>
        <p className="mt-2 text-sm text-muted-foreground">
          You will see the Alpaca consent screen for this paper app, then a redirect back to
          Settings with a connected or error status. No API secret is entered on this screen.
        </p>
      </Card>
    </div>
  );
}
