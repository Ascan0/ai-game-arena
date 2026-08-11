import { AccountTokenClient } from "@/components/account-token-client";
import { SiteHeader } from "@/components/site-header";
import { PageFrame } from "@/components/ui/primitives";

export const metadata = { title: "重置密码" };

export default function ResetPasswordPage() {
  return <PageFrame className="account-shell"><SiteHeader /><AccountTokenClient mode="reset" /></PageFrame>;
}
