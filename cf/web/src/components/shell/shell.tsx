"use client";

import { Ellipsis, FlaskConical, OctagonPause } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { AccountMenu, ThemeToggle } from "@/components/shell/account";
import { MoreSheet } from "@/components/shell/more-sheet";
import { ACTIVITY, MORE_ROUTES, SYSTEM, TRADE, type NavItem } from "@/components/shell/nav";
import { SHELL_POLL, usePendingCount, useTradingState } from "@/components/shell/status";
import { WheelGlyph } from "@/components/domain/wheel";
import { Button } from "@/components/ui/button";
import { Toaster } from "@/components/ui/toaster";
import { Tooltip, TooltipProvider } from "@/components/ui/tooltip";
import { useMediaQuery } from "@/lib/hooks";
import { stopReason } from "@/lib/labels";
import { usePolling } from "@/lib/resource";
import { cn } from "@/lib/utils";

export function Shell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  usePolling(SHELL_POLL, 30_000);
  return (
    <TooltipProvider delayDuration={200}>
      <a
        href="#main"
        className="fixed top-(--banner-height) left-4 z-70 -translate-y-96 rounded-control bg-primary px-4 py-3 text-body font-semibold text-on-primary focus-visible:translate-y-2"
      >
        Skip to content
      </a>
      <PaperBanner />
      <div className="md:flex">
        <SideNav pathname={pathname} />
        <div className="min-w-0 flex-1">
          <MobileBar pathname={pathname} />
          <StoppedAlert pathname={pathname} />
          <main
            id="main"
            tabIndex={-1}
            className={cn(
              "mx-auto max-w-[1344px] outline-none",
              "pt-6 pr-[calc(var(--gutter)+var(--safe-right))] pl-[calc(var(--gutter)+var(--safe-left))] lg:pt-10",
              "pb-[calc(var(--tab-bar-height)+16px)] md:pb-16 md:pl-(--gutter)",
            )}
          >
            {children}
          </main>
        </div>
      </div>
      <BottomTabs pathname={pathname} />
      <Toaster />
    </TooltipProvider>
  );
}

/** Fixed text and no dismiss control. Overlays stack below it (see `.sheet-surface`). */
function PaperBanner() {
  return (
    <section
      aria-label="Trading mode"
      data-testid="paper-banner"
      className="sticky top-0 z-60 flex h-(--banner-height) items-center justify-center gap-2 bg-paper px-4 pt-(--safe-top) text-caption font-medium text-paper-foreground"
    >
      <FlaskConical aria-hidden className="size-4 shrink-0 stroke-[1.75]" />
      <span>Paper trading only — live orders are disabled</span>
    </section>
  );
}

function CountBadge({ count, className }: { count: number | undefined; className?: string }) {
  if (!count) return null;
  return (
    <span
      className={cn(
        "num flex h-5 min-w-5 items-center justify-center rounded-full bg-primary px-1.5 text-caption font-semibold text-on-primary",
        className,
      )}
    >
      {count}
      <span className="sr-only"> waiting for a decision</span>
    </span>
  );
}

/** 72px icon rail from 768px, full 232px sidebar from 1024px. */
function SideNav({ pathname }: { pathname: string }) {
  const pending = usePendingCount();
  const section = (items: NavItem[], heading?: string) => (
    <div>
      {heading && (
        <div className="mb-1 hidden px-3 text-caption font-medium text-muted-foreground lg:block">
          {heading}
        </div>
      )}
      <ul className="space-y-0.5">
        {items.map((item) => (
          <li key={item.href}>
            <SideLink
              item={item}
              active={pathname === item.href}
              count={item.href === "/approvals" ? pending : undefined}
            />
          </li>
        ))}
      </ul>
    </div>
  );
  return (
    <aside className="sticky top-(--banner-height) hidden h-[calc(100dvh-var(--banner-height))] w-[calc(72px+var(--safe-left))] shrink-0 flex-col overflow-y-auto border-r border-divider bg-card pb-3 pl-(--safe-left) md:flex lg:w-[calc(232px+var(--safe-left))]">
      <div className="flex h-18 items-center justify-center lg:justify-start lg:px-6">
        <Brand />
      </div>
      <nav aria-label="Main" className="flex flex-1 flex-col gap-6 px-3">
        {section(TRADE, "Trade")}
        {section(ACTIVITY, "Activity")}
        <div className="mt-auto">{section(SYSTEM)}</div>
      </nav>
      <div className="mx-3 mt-3 border-t border-divider pt-3 lg:flex lg:items-center lg:gap-1">
        <div className="lg:hidden">
          <AccountMenu compact />
        </div>
        <div className="hidden min-w-0 flex-1 lg:block">
          <AccountMenu />
        </div>
        <ThemeToggle className="hidden w-full text-muted-foreground md:inline-flex lg:size-11 [&_svg]:size-[18px]" />
      </div>
    </aside>
  );
}

function SideLink({ item, active, count }: { item: NavItem; active: boolean; count?: number }) {
  const Icon = item.icon;
  return (
    <RailTooltip label={item.label}>
      <Link
        href={item.href}
        aria-current={active ? "page" : undefined}
        className={cn(
          "relative flex h-11 items-center justify-center gap-3 rounded-control text-sm font-medium text-muted-foreground lg:justify-start lg:px-3",
          "transition-colors duration-140 hover:bg-subtle hover:text-foreground",
          active && "bg-primary-soft text-foreground hover:bg-primary-soft",
        )}
      >
        <Icon
          aria-hidden
          className={cn("size-[18px] shrink-0 stroke-[1.75]", active && "text-primary")}
        />
        <span className="sr-only lg:not-sr-only lg:flex-1">{item.label}</span>
        <CountBadge count={count} className="absolute top-1 right-0.5 lg:static" />
      </Link>
    </RailTooltip>
  );
}

/** Labels are already visible in the full sidebar, so the tooltip only helps the icon rail. */
function RailTooltip({ label, children }: { label: string; children: ReactNode }) {
  const full = useMediaQuery("(min-width: 1024px)");
  const [open, setOpen] = useState(false);
  return (
    <Tooltip label={label} open={open && !full} onOpenChange={setOpen}>
      {children}
    </Tooltip>
  );
}

function Brand() {
  return (
    <Link
      href="/"
      aria-label="Wheel, go to dashboard"
      className="flex min-h-11 min-w-11 items-center justify-center gap-2.5 rounded-control lg:justify-start"
    >
      <WheelGlyph className="size-7" />
      <span className="text-section md:hidden lg:inline">Wheel</span>
    </Link>
  );
}

function MobileBar({ pathname }: { pathname: string }) {
  const { lastKnownStopped } = useTradingState();
  return (
    <header className="sticky top-(--banner-height) z-40 flex h-14 items-center justify-between border-b border-divider bg-background pr-[calc(var(--gutter)+var(--safe-right))] pl-[calc(var(--gutter)+var(--safe-left))] md:hidden">
      <Brand />
      {!lastKnownStopped && pathname !== "/kill-switch" && (
        <Button asChild variant="danger-outline" className="px-3">
          <Link href="/kill-switch">
            <OctagonPause aria-hidden />
            Stop trading
          </Link>
        </Button>
      )}
    </header>
  );
}

/** Shown on every route while trading is stopped. One failed status read does not remove it. */
function StoppedAlert({ pathname }: { pathname: string }) {
  const { state, reason, lastKnownStopped } = useTradingState();
  if (!lastKnownStopped) return null;
  const detail = state === "unknown" ? "Could not refresh this status." : reason && stopReason(reason);
  return (
    <div
      role="alert"
      data-testid="trading-stopped"
      className="sticky top-[calc(var(--banner-height)+56px)] z-30 flex items-center gap-3 border-b border-loss/40 bg-loss-soft py-1.5 pr-[calc(var(--gutter)+var(--safe-right))] pl-[calc(var(--gutter)+var(--safe-left))] md:top-(--banner-height) md:pl-(--gutter)"
    >
      <OctagonPause aria-hidden className="size-5 shrink-0 stroke-[1.75] text-loss" />
      <div className="min-w-0 flex-1 py-1.5">
        <p className="text-body font-semibold">Trading stopped</p>
        {detail && <p className="truncate text-secondary text-muted-foreground">{detail}</p>}
      </div>
      {pathname !== "/kill-switch" && (
        <Button asChild variant="danger-outline" className="px-3">
          <Link href="/kill-switch">Review</Link>
        </Button>
      )}
    </div>
  );
}

function BottomTabs({ pathname }: { pathname: string }) {
  const [more, setMore] = useState(false);
  const pending = usePendingCount();
  const previous = useRef(pathname);
  useEffect(() => {
    if (previous.current !== pathname) setMore(false);
    previous.current = pathname;
  }, [pathname]);
  const moreActive = MORE_ROUTES.includes(pathname);
  const tab = (active: boolean) =>
    cn(
      "relative flex h-14 w-full flex-col items-center justify-center gap-1 text-caption font-medium",
      "focus-visible:-outline-offset-2",
      // The bar marks the current tab without relying on color.
      active
        ? "text-primary before:absolute before:inset-x-4 before:top-0 before:h-0.5 before:rounded-full before:bg-primary"
        : "text-muted-foreground",
    );
  return (
    <>
      <nav
        aria-label="Main"
        data-testid="mobile-tab-bar"
        className="fixed inset-x-0 bottom-0 z-40 border-t border-divider bg-card pr-(--safe-right) pb-(--safe-bottom) pl-(--safe-left) md:hidden"
      >
        <ul className="grid grid-cols-5">
          {TRADE.map(({ href, label, tab: short, icon: Icon }) => (
            <li key={href}>
              <Link
                href={href}
                aria-current={pathname === href ? "page" : undefined}
                className={tab(pathname === href)}
              >
                <Icon aria-hidden className="size-5 stroke-[1.75]" />
                {short ?? label}
                {href === "/approvals" && (
                  <CountBadge count={pending} className="absolute top-1 left-1/2 ml-1" />
                )}
              </Link>
            </li>
          ))}
          <li>
            <button
              type="button"
              data-testid="more-tab"
              aria-haspopup="dialog"
              aria-expanded={more}
              aria-current={moreActive ? "true" : undefined}
              onClick={() => setMore(true)}
              className={tab(moreActive)}
            >
              <Ellipsis aria-hidden className="size-5 stroke-[1.75]" />
              More
            </button>
          </li>
        </ul>
      </nav>
      <MoreSheet open={more} onOpenChange={setMore} pathname={pathname} />
    </>
  );
}
