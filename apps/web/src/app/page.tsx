import { HomeClient } from "@/components/home-client";
import { SiteHeader } from "@/components/site-header";
import { PageFrame } from "@/components/ui/primitives";

export default function Home() {
  return (
    <PageFrame className="landing-shell">
      <SiteHeader />
      <HomeClient />
    </PageFrame>
  );
}
