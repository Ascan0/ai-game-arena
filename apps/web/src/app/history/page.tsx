import type { Metadata } from "next";
import { HistoryClient } from "@/components/history-client";
import { SiteHeader } from "@/components/site-header";
import { PageFrame } from "@/components/ui/primitives";

export const metadata: Metadata = { title: "对局历史" };

export default function HistoryPage() {
  return <PageFrame className="archive-shell"><SiteHeader /><HistoryClient /></PageFrame>;
}
