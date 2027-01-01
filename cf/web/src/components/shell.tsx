"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import {
  LayoutDashboard,
  ScanSearch,
  ClipboardCheck,
  Briefcase,
  ScrollText,
  OctagonAlert,
  Settings,
  Moon,
  Sun,
} from "lucide-react";
import { apiJson } from "@/lib/api";
import { cn } from "@/lib/utils";
import { currentUser, setCurrentUser } from "@/lib/api";

const NAV = [
  { href: "/", label: "Dashboard", icon: LayoutDashboard },
  { href: "/screener", label: "Screener", icon: ScanSearch },
  { href: "/approvals", label: "Approvals", icon: ClipboardCheck },
  { href: "/positions", label: "Positions", icon: Briefcase },
  { href: "/ledger", label: "Ledger", icon: ScrollText },
  { href: "/kill-switch", label: "Kill", icon: OctagonAlert },
  { href: "/settings", label: "Settings", icon: Settings },
];

export function Shell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const [paper, setPaper] = useState(true);
  const [liveOptIn, setLiveOptIn] = useState(false);
  const [theme, setTheme] = useState<"dark" | "light">("dark");
  const [user, setUser] = useState("alice");
  const [email, setEmail] = useState<string | null>(null);
  const [devSwitch, setDevSwitch] = useState(false);

  useEffect(() => {
    const stored = window.localStorage.getItem("wheel-theme");
    const next = stored === "light" ? "light" : "dark";
    setTheme(next);
    document.documentElement.classList.toggle("dark", next === "dark");
    setUser(currentUser());
  }, []);

  useEffect(() => {
    apiJson<{ paper?: boolean; live_trading_opt_in?: boolean }>("/api/account")
      .then((data) => {
        setPaper(data.paper !== false);
        setLiveOptIn(Boolean(data.live_trading_opt_in));
      })
      .catch(() => {
        setPaper(true);
        setLiveOptIn(false);
      });
    apiJson<{ email: string | null }>("/api/me")
      .then((data) => setEmail(data.email))
      .catch(() => setEmail(null));
    apiJson<{ dev_user_switch?: boolean }>("/api/features")
      .then((data) => setDevSwitch(Boolean(data.dev_user_switch)))
      .catch(() => setDevSwitch(false));
  }, [user]);

  function toggleTheme() {
    const next = theme === "dark" ? "light" : "dark";
    setTheme(next);
    window.localStorage.setItem("wheel-theme", next);
    document.documentElement.classList.toggle("dark", next === "dark");
  }

  function switchUser(next: string) {
    setCurrentUser(next);
    setUser(next);
    window.location.reload();
  }

  return (
    <div className="min-h-screen bg-background text-foreground">
      <div
        data-testid="paper-banner"
        className="sticky top-0 z-40 border-b border-border bg-primary px-4 py-2 text-center text-sm font-semibold text-primary-foreground"
      >
        {paper && !liveOptIn
          ? "Paper trading only — live orders are disabled"
          : "Paper banner: live trading is not enabled"}
      </div>
      <div className="flex min-h-[calc(100vh-40px)]">
        <aside className="hidden w-60 shrink-0 border-r border-border bg-sidebar p-4 md:flex md:flex-col">
          <div className="mb-6 text-lg font-semibold tracking-tight">Wheel</div>
          <nav className="flex flex-1 flex-col gap-1">
            {NAV.map((item) => {
              const Icon = item.icon;
              const active = pathname === item.href;
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  className={cn(
                    "flex items-center gap-2 rounded-lg px-3 py-2 text-sm",
                    active ? "bg-primary text-primary-foreground" : "hover:bg-accent",
                  )}
                >
                  <Icon className="size-4" />
                  {item.label}
                </Link>
              );
            })}
          </nav>
        </aside>
        <div className="flex min-w-0 flex-1 flex-col">
          <header className="flex items-center justify-between gap-3 border-b border-border px-4 py-3">
            <div>
              <div className="text-sm font-medium">Wheel desk</div>
              <div className="text-xs text-muted-foreground">{email || user}</div>
            </div>
            <div className="flex items-center gap-2">
              {devSwitch && (
                <select
                  data-testid="user-switch"
                  className="h-11 rounded-lg border border-input bg-background px-2 text-sm"
                  value={user}
                  onChange={(event) => switchUser(event.target.value)}
                >
                  <option value="alice">alice</option>
                  <option value="bob">bob</option>
                </select>
              )}
              <button
                type="button"
                data-testid="theme-toggle"
                onClick={toggleTheme}
                className="inline-flex size-11 items-center justify-center rounded-lg hover:bg-accent"
                aria-label="Toggle theme"
              >
                {theme === "dark" ? <Sun className="size-5" /> : <Moon className="size-5" />}
              </button>
            </div>
          </header>
          <main className="flex-1 p-4 pb-[calc(7rem+env(safe-area-inset-bottom,0px))] md:pb-6">
            {children}
          </main>
        </div>
      </div>
      <nav
        data-testid="mobile-tab-bar"
        className="fixed inset-x-0 bottom-0 z-40 grid grid-cols-7 border-t border-border bg-card pb-[env(safe-area-inset-bottom,0px)] md:hidden"
      >
        {NAV.map((item) => {
          const Icon = item.icon;
          const active = pathname === item.href;
          return (
            <Link
              key={item.href}
              href={item.href}
              className={cn(
                "flex min-h-11 flex-col items-center justify-center gap-1 py-2 text-[11px]",
                active ? "text-primary" : "text-muted-foreground",
              )}
            >
              <Icon className="size-5" />
              {item.label}
            </Link>
          );
        })}
      </nav>
    </div>
  );
}
