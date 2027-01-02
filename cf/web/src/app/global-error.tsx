"use client";

import "./globals.css";

/**
 * Replaces the whole page if the app shell itself fails. It uses nothing from the shell, so it
 * cannot fail the same way, and it keeps the paper-only banner in view.
 */
export default function GlobalError() {
  return (
    <html lang="en" className="dark">
      <body>
        <title>Something went wrong · Wheel</title>
        <section
          aria-label="Trading mode"
          data-testid="paper-banner"
          className="flex h-(--banner-height) items-center justify-center bg-paper px-4 pt-(--safe-top) text-caption font-medium text-paper-foreground"
        >
          Paper trading only — live orders are disabled
        </section>
        <main role="alert" className="mx-auto max-w-md px-(--gutter) py-20 text-center">
          <h1 className="text-section">This page could not be shown</h1>
          <p className="mt-2 text-body text-pretty text-muted-foreground">
            Reload to see the current state. If you had just approved or proposed something, check
            Approvals and the Ledger before you try again.
          </p>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="mt-6 min-h-11 rounded-control bg-primary px-4 text-body font-semibold text-on-primary"
          >
            Reload
          </button>
        </main>
      </body>
    </html>
  );
}
