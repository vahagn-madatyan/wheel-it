import type { Metadata } from "next";
import { ConnectAlpaca } from "@/components/connect/connect-alpaca";

export const metadata: Metadata = { title: "Connect Alpaca" };

export default function Page() {
  return <ConnectAlpaca />;
}
