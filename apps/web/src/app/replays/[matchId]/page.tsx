import type { Metadata } from "next";
import { ReplayClient } from "@/components/replay-client";
import { SiteHeader } from "@/components/site-header";
import { PageFrame } from "@/components/ui/primitives";

export const metadata: Metadata = { title: "网页复盘" };

export default async function ReplayPage({ params }: { params: Promise<{ matchId: string }> }) {
  const { matchId } = await params;
  return <PageFrame className="archive-shell replay-shell"><SiteHeader /><ReplayClient matchId={matchId.toUpperCase()} /></PageFrame>;
}
