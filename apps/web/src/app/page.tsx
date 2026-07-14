import { HomeClient } from "@/components/home-client";
import { SiteHeader } from "@/components/site-header";

export default function Home() {
  return (
    <main className="landing-shell">
      <SiteHeader />
      <HomeClient />
    </main>
  );
}
