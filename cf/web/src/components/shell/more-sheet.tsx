"use client";

import { ChevronRight, Link2, Moon, Sun } from "lucide-react";
import Link from "next/link";
import { useId, type ReactNode } from "react";
import { AccountName, LocalUserSelect, useAccountName } from "@/components/shell/account";
import { ACTIVITY, SYSTEM, type NavItem } from "@/components/shell/nav";
import { Segmented } from "@/components/ui/segmented";
import { Sheet, SheetContent } from "@/components/ui/sheet";
import { useTheme, type Theme } from "@/lib/hooks";
import { useResource } from "@/lib/resource";
import type { Features } from "@/lib/types";

const row = "flex min-h-14 items-center gap-3 py-1.5 text-body";

export function MoreSheet({
  open,
  onOpenChange,
  pathname,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  pathname: string;
}) {
  const { name, local } = useAccountName();
  const { theme, setTheme } = useTheme();
  const features = useResource<Features>("/api/features");
  const selectId = useId();
  const links: NavItem[] = [
    ...ACTIVITY,
    ...SYSTEM,
    ...(features.data?.alpaca_oauth === true
      ? [{ href: "/connect/alpaca", label: "Connect Alpaca", icon: Link2 }]
      : []),
  ];
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent title="More" data-testid="more-sheet">
        <nav aria-label="More pages">
          <ul className="divide-y divide-divider">
            {links.map(({ href, label, icon: Icon }) => (
              <li key={href}>
                <Link
                  href={href}
                  aria-current={pathname === href ? "page" : undefined}
                  onClick={() => onOpenChange(false)}
                  className={`${row} -mx-2 rounded-control px-2 font-medium focus-visible:-outline-offset-2 aria-[current=page]:text-primary`}
                >
                  <Icon aria-hidden className="size-5 stroke-[1.75] text-muted-foreground" />
                  <span className="flex-1">{label}</span>
                  <ChevronRight aria-hidden className="size-5 stroke-[1.75] text-muted-foreground" />
                </Link>
              </li>
            ))}
          </ul>
        </nav>
        <div className="mt-2 divide-y divide-divider border-t border-divider">
          <SettingRow label="Theme">
            <Segmented<Theme>
              label="Theme"
              value={theme}
              onChange={setTheme}
              options={[
                { value: "dark", label: <><Moon aria-hidden className="size-4" /> Dark</> },
                { value: "light", label: <><Sun aria-hidden className="size-4" /> Light</> },
              ]}
            />
          </SettingRow>
          {local ? (
            <SettingRow label={<label htmlFor={selectId}>Local test user</label>}>
              <LocalUserSelect id={selectId} />
            </SettingRow>
          ) : (
            <SettingRow label="Account">
              <span className="block text-right text-muted-foreground [overflow-wrap:anywhere]">
                <AccountName name={name} />
              </span>
            </SettingRow>
          )}
        </div>
      </SheetContent>
    </Sheet>
  );
}

function SettingRow({ label, children }: { label: ReactNode; children: ReactNode }) {
  return (
    <div className={`${row} justify-between gap-6 py-2`}>
      <div className="shrink-0 font-medium">{label}</div>
      <div className="min-w-0">{children}</div>
    </div>
  );
}
