import { AccountClient } from "@/components/account-client";
import { SiteHeader } from "@/components/site-header";
import { PageFrame } from "@/components/ui/primitives";

export const metadata = { title: "账号与设备" };

export default function AccountPage() {
  return (
    <PageFrame className="account-shell">
      <SiteHeader />
      <AccountClient />
    </PageFrame>
  );
}
