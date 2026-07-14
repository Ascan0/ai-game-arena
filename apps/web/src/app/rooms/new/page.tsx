import { NewRoomForm } from "@/components/new-room-form";
import { SiteHeader } from "@/components/site-header";

export const metadata = { title: "创建牌局" };

export default function NewRoomPage() {
  return (
    <main className="configure-shell">
      <SiteHeader />
      <NewRoomForm />
    </main>
  );
}
