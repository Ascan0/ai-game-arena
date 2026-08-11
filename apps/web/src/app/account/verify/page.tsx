import { AccountTokenClient } from "@/components/account-token-client";
import { SiteHeader } from "@/components/site-header";
import { PageFrame } from "@/components/ui/primitives";

export const metadata = { title: "验证邮箱" };

export default function VerifyEmailPage() {
  return <PageFrame className="account-shell"><SiteHeader /><AccountTokenClient mode="verify" /></PageFrame>;
}
