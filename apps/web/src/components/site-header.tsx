import { Bot, GitFork, Radio } from "lucide-react";
import Link from "next/link";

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
        <a href="#live"><Radio size={15} /> 公开对局</a>
        <a href="https://github.com" target="_blank" rel="noreferrer" aria-label="GitHub">
          <GitFork size={17} />
        </a>
      </nav>
    </header>
  );
}
