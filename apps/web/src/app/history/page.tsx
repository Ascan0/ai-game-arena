import type { Metadata } from "next";
import { HistoryClient } from "@/components/history-client";
import { SiteHeader } from "@/components/site-header";

export const metadata: Metadata = { title: "对局历史" };

export default function HistoryPage() {
  return <main className="archive-shell"><SiteHeader /><HistoryClient /></main>;
}
