import { AccountClient } from "@/components/account-client";
import { SiteHeader } from "@/components/site-header";

export const metadata = { title: "账号与设备" };

export default function AccountPage() {
  return (
    <main className="account-shell">
      <SiteHeader />
      <AccountClient />
    </main>
  );
}
