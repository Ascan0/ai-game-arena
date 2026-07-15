import { Bot, Radio } from "lucide-react";
import Link from "next/link";
import { AccountNav } from "./account-nav";

export function SiteHeader() {
  return (
    <header className="site-header">
      <Link href="/" className="brand-mark" aria-label="AI 博弈场首页">
        <span className="brand-icon"><Bot size={18} /></span>
        <span>AI 博弈场</span>
        <small>ARENA</small>
      </Link>
      <nav className="site-nav" aria-label="主导航">
        <Link href="/rooms/new">创建牌局</Link>
        <Link href="/rules/new">规则工坊</Link>
        <Link href="/#live"><Radio size={15} /> 公开对局</Link>
        <Link href="/history">历史与战绩</Link>
        <AccountNav />
      </nav>
    </header>
  );
}
