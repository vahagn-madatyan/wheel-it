import type { Metadata } from "next";
import { KillSwitch } from "@/components/kill-switch/kill-switch";

export const metadata: Metadata = { title: "Kill switch" };

export default function Page() {
  return <KillSwitch />;
}
