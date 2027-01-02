"use client";

import { ChevronsUpDown, Moon, Sun, UserRound } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { NativeSelect } from "@/components/ui/field";
import { Tooltip } from "@/components/ui/tooltip";
import { currentUser, setCurrentUser } from "@/lib/api";
import { useTheme } from "@/lib/hooks";
import { useResource } from "@/lib/resource";
import type { Features } from "@/lib/types";
import { cn } from "@/lib/utils";

const LOCAL_USERS = ["alice", "bob"];

function switchUser(next: string) {
  setCurrentUser(next);
  // A full reload drops every cached response, so nothing from one user is shown to the next.
  window.location.reload();
}

export function useAccountName(): { name: string; local: boolean } {
  const me = useResource<{ email: string | null }>("/api/me");
  const features = useResource<Features>("/api/features");
  const local = features.data?.dev_user_switch === true;
  const name = me.data?.email || (local ? currentUser() : "Signed in");
  return { name: me.loading ? "Account" : name, local };
}

/** An email that wraps before the @ when it does not fit on one line. */
export function AccountName({ name }: { name: string }) {
  const at = name.indexOf("@");
  if (at < 0) return name;
  return (
    <>
      {name.slice(0, at)}
      <wbr />
      {name.slice(at)}
    </>
  );
}

const avatar = (
  <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-subtle text-muted-foreground">
    <UserRound aria-hidden className="size-4 stroke-[1.75]" />
  </span>
);

/** Who is signed in. It becomes a user switcher only behind the local feature flag. */
export function AccountMenu({ compact = false }: { compact?: boolean }) {
  const { name, local } = useAccountName();
  const row = cn(
    "flex min-h-11 w-full items-center gap-2.5 rounded-control px-2.5 text-left text-sm",
    compact && "justify-center px-0",
  );
  if (!local) {
    return (
      <div className={row} title={name}>
        {avatar}
        <span
          className={
            compact ? "sr-only" : "line-clamp-4 min-w-0 flex-1 text-secondary [overflow-wrap:anywhere]"
          }
        >
          <AccountName name={name} />
        </span>
      </div>
    );
  }
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label={`Local test user: ${name}`}
        className={cn(row, "transition-colors duration-140 hover:bg-subtle")}
      >
        {avatar}
        {!compact && (
          <>
            <span className="min-w-0 flex-1 truncate">{name}</span>
            <ChevronsUpDown
              aria-hidden
              className="size-4 shrink-0 stroke-[1.75] text-muted-foreground"
            />
          </>
        )}
      </DropdownMenuTrigger>
      <DropdownMenuContent side={compact ? "right" : "top"} align={compact ? "end" : "start"}>
        <DropdownMenuLabel>Local test user</DropdownMenuLabel>
        <DropdownMenuRadioGroup value={currentUser()} onValueChange={switchUser}>
          {LOCAL_USERS.map((user) => (
            <DropdownMenuRadioItem key={user} value={user} data-testid={`user-option-${user}`}>
              {user}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function LocalUserSelect({ id }: { id: string }) {
  return (
    <NativeSelect
      id={id}
      data-testid="user-switch"
      className="w-auto"
      value={currentUser()}
      onChange={(event) => switchUser(event.target.value)}
    >
      {LOCAL_USERS.map((user) => (
        <option key={user} value={user}>
          {user}
        </option>
      ))}
    </NativeSelect>
  );
}

export function ThemeToggle({ className }: { className?: string }) {
  const { theme, setTheme } = useTheme();
  const next = theme === "dark" ? "light" : "dark";
  return (
    <Tooltip label={`Use ${next} theme`}>
      <Button
        variant="ghost"
        size="icon"
        data-testid="theme-toggle"
        aria-label={`Use ${next} theme`}
        onClick={() => setTheme(next)}
        className={className}
      >
        {next === "light" ? <Sun aria-hidden /> : <Moon aria-hidden />}
      </Button>
    </Tooltip>
  );
}
