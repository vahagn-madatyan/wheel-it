import type { Metadata } from "next";
import { Positions } from "@/components/positions/positions";

export const metadata: Metadata = { title: "Positions" };

export default function Page() {
  return <Positions />;
}
