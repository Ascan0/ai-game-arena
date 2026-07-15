import { NewRoomForm } from "@/components/new-room-form";
import { SiteHeader } from "@/components/site-header";

export const metadata = { title: "创建牌局" };

export default async function NewRoomPage({ searchParams }: { searchParams: Promise<{ ruleId?: string; version?: string }> }) {
  const query = await searchParams;
  const version = Number(query.version);
  return (
    <main className="configure-shell">
      <SiteHeader />
      <NewRoomForm ruleId={query.ruleId} ruleVersion={Number.isInteger(version) && version > 0 ? version : undefined} />
    </main>
  );
}
