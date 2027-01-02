import {
  Briefcase,
  ClipboardCheck,
  LayoutDashboard,
  OctagonPause,
  ScanSearch,
  ScrollText,
  Settings,
  type LucideIcon,
} from "lucide-react";

export interface NavItem {
  href: string;
  label: string;
  /** Shorter label for the bottom tab. */
  tab?: string;
  icon: LucideIcon;
}

export const TRADE: NavItem[] = [
  { href: "/", label: "Dashboard", tab: "Home", icon: LayoutDashboard },
  { href: "/screener", label: "Screener", icon: ScanSearch },
  { href: "/approvals", label: "Approvals", icon: ClipboardCheck },
  { href: "/positions", label: "Positions", icon: Briefcase },
];

export const ACTIVITY: NavItem[] = [{ href: "/ledger", label: "Ledger", icon: ScrollText }];

export const SYSTEM: NavItem[] = [
  { href: "/kill-switch", label: "Kill switch", icon: OctagonPause },
  { href: "/settings", label: "Settings", icon: Settings },
];

/** Routes that live behind the mobile More tab. */
export const MORE_ROUTES = ["/ledger", "/kill-switch", "/settings", "/connect/alpaca"];
