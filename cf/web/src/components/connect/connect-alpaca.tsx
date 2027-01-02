"use client";

import {
  FlaskConical,
  KeyRound,
  Link2,
  LockKeyhole,
  ShieldBan,
  type LucideIcon,
} from "lucide-react";
import Link from "next/link";
import { Suspense } from "react";
import { CallbackAlert, useConnection } from "@/components/connect/connection";
import { PageHeader } from "@/components/domain/page-header";
import { WheelGlyph } from "@/components/domain/wheel";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardBody } from "@/components/ui/card";
import { FailureAlert, Loading, Skeleton } from "@/components/ui/feedback";
import { useResource } from "@/lib/resource";
import type { Features } from "@/lib/types";
import { cn } from "@/lib/utils";

export function ConnectAlpaca() {
  return (
    <div data-testid="connect-alpaca" className="mx-auto max-w-[720px]">
      <PageHeader
        title="Connect Alpaca"
        description="Link your Alpaca paper account by signing in, without copying API keys."
      />
      <Suspense>
        <CallbackAlert />
      </Suspense>
      <Card className="divide-y divide-divider">
        <Start />
        <Steps />
        <Permissions />
      </Card>
    </div>
  );
}

function Start() {
  const features = useResource<Features>("/api/features");
  const { keys, connected = false } = useConnection();
  const loading = features.loading || keys.loading;
  const enabled = !features.error && features.data?.alpaca_oauth === true;
  return (
    <CardBody className="flex flex-col items-center py-8 text-center md:py-10">
      <LinkVisual connected={connected} />
      {loading ? (
        <StartSkeleton />
      ) : (
        <>
          {features.error ? (
            <FailureAlert
              tone="warning"
              className="mt-8 w-full text-left"
              title="Wheel could not check whether Connect is on"
              error={features.error}
              retry={features.reload}
              retrying={features.fetching}
            />
          ) : (
            <Offer enabled={enabled} connected={connected} />
          )}
          <Actions enabled={enabled} connected={connected} />
        </>
      )}
    </CardBody>
  );
}

function Offer({ enabled, connected }: { enabled: boolean; connected: boolean }) {
  return (
    <div className="mx-auto mt-6 max-w-md space-y-1.5 text-body text-balance text-muted-foreground">
      <h2 className="text-section text-foreground">
        {connected
          ? "Alpaca is connected"
          : enabled
            ? "Sign in with Alpaca"
            : "Connect is off for the beta"}
      </h2>
      {connected && <p>Wheel uses this connection instead of saved API keys.</p>}
      {enabled && !connected && (
        <p>You approve access on Alpaca&apos;s site. Wheel never sees your password.</p>
      )}
      {!enabled && (
        <p data-testid="oauth-disabled">
          {connected
            ? "New connections are off for the beta until the compliance review finishes."
            : "It stays off until the compliance review finishes. Use paper API keys until then."}
        </p>
      )}
    </div>
  );
}

/** Starting is a plain link: the server redirects to Alpaca, so nothing may prefetch it. */
function Actions({ enabled, connected }: { enabled: boolean; connected: boolean }) {
  const startFirst = enabled && !connected;
  const label = (
    <>
      <Link2 aria-hidden />
      {connected ? "Connect again" : "Connect with Alpaca"}
    </>
  );
  const start = enabled ? (
    <Button asChild size="lg" variant={startFirst ? "primary" : "outline"}>
      <a href="/api/alpaca/oauth/start" data-testid="oauth-start">
        {label}
      </a>
    </Button>
  ) : (
    <Button size="lg" disabled data-testid="oauth-start">
      {label}
    </Button>
  );
  return (
    <div className="mt-6 flex w-full flex-col gap-3 sm:flex-row sm:justify-center">
      {startFirst && start}
      <Button asChild size="lg" variant={startFirst ? "outline" : "primary"}>
        {connected ? (
          <Link href="/">Go to dashboard</Link>
        ) : (
          <Link href="/settings#alpaca">
            <KeyRound aria-hidden />
            Use paper API keys
          </Link>
        )}
      </Button>
      {!startFirst && start}
    </div>
  );
}

function StartSkeleton() {
  return (
    <Loading label="Checking whether Connect is turned on" className="mt-6 w-full">
      <Skeleton className="mx-auto h-6 w-56" />
      <Skeleton className="mx-auto mt-3 h-4 w-72 max-w-full" />
      <Skeleton className="mx-auto mt-2 h-4 w-48" />
      <div className="mt-6 grid gap-3 sm:flex sm:justify-center">
        <Skeleton className="h-12 rounded-control sm:w-48" />
        <Skeleton className="h-12 rounded-control sm:w-52" />
      </div>
    </Loading>
  );
}

function LinkVisual({ connected }: { connected: boolean }) {
  const tile =
    "flex size-16 items-center justify-center rounded-card border border-divider bg-subtle";
  return (
    <div
      role="img"
      aria-label={`Wheel ${connected ? "is connected" : "connects"} to an Alpaca paper account`}
      className="flex w-full max-w-80 items-start"
    >
      <div aria-hidden className="w-16 text-center">
        <span className={tile}>
          <WheelGlyph className="size-8" />
        </span>
        <span className="mt-2 block text-secondary font-medium">Wheel</span>
      </div>
      <div aria-hidden className="relative flex h-16 flex-1 items-center justify-center">
        <span
          className={cn("absolute inset-x-0 border-t border-input", !connected && "border-dashed")}
        />
        <Badge icon={FlaskConical} className="relative border border-divider bg-card">
          Paper
        </Badge>
      </div>
      <div aria-hidden className="w-16 text-center">
        <span className={`${tile} text-title`}>A</span>
        <span className="mt-2 block text-secondary font-medium">Alpaca</span>
      </div>
    </div>
  );
}

const STEPS = [
  { title: "Start here", body: "Connect with Alpaca takes you to Alpaca's site." },
  {
    title: "Approve on Alpaca",
    body: "Sign in and allow access to your paper account within 10 minutes.",
  },
  { title: "Return to Wheel", body: "You land in Settings once the connection is saved." },
];

function Steps() {
  return (
    <section aria-labelledby="steps">
      <CardBody>
        <h2 id="steps" className="text-section">
          How it works
        </h2>
        <ol className="mt-5 md:grid md:grid-cols-3 md:gap-6">
          {STEPS.map((step, index) => (
            <li
              key={step.title}
              className="relative flex gap-4 pb-6 last:pb-0 md:block md:pb-0"
            >
              {/* The rail between numbers: down the side on phones, across the top from 768px. */}
              {index < STEPS.length - 1 && (
                <span
                  aria-hidden
                  className="absolute top-9 bottom-1 left-4 border-l border-input md:top-4 md:-right-4 md:bottom-auto md:left-10 md:border-t md:border-l-0"
                />
              )}
              <span className="num flex size-8 shrink-0 items-center justify-center rounded-full border border-input text-secondary font-semibold">
                {index + 1}
              </span>
              <div className="min-w-0 pt-1 md:pt-3">
                <h3 className="text-body font-medium">{step.title}</h3>
                <p className="mt-0.5 text-secondary text-pretty text-muted-foreground">
                  {step.body}
                </p>
              </div>
            </li>
          ))}
        </ol>
      </CardBody>
    </section>
  );
}

const PERMISSIONS: Array<{ icon: LucideIcon; title: string; body: string }> = [
  {
    icon: FlaskConical,
    title: "Paper trading access only",
    body: "Wheel asks for trading, account and market data access on your paper account.",
  },
  {
    icon: ShieldBan,
    title: "Live trading is disabled",
    body: "Wheel refuses to send orders to Alpaca's live trading service.",
  },
  {
    icon: LockKeyhole,
    title: "Access token is stored encrypted",
    body: "It is encrypted before it is saved and is never shown.",
  },
];

function Permissions() {
  return (
    <section aria-labelledby="permissions">
      <CardBody>
        <h2 id="permissions" className="text-section">
          What you allow
        </h2>
        <ul className="mt-4 space-y-4">
          {PERMISSIONS.map(({ icon: Icon, title, body }) => (
            <li key={title} className="flex gap-3">
              <Icon
                aria-hidden
                className="mt-0.5 size-5 shrink-0 stroke-[1.75] text-muted-foreground lg:mt-px lg:size-[18px]"
              />
              <div className="min-w-0">
                <h3 className="text-body font-medium">{title}</h3>
                <p className="mt-0.5 text-secondary text-pretty text-muted-foreground">{body}</p>
              </div>
            </li>
          ))}
        </ul>
      </CardBody>
    </section>
  );
}
