import { Bot, GalleryVerticalEnd, History, PlayCircle, Radio, Trophy, WandSparkles } from "lucide-react";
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
      <span className="site-nav-label">ARENA WORKSPACE</span>
      <nav className="site-nav" aria-label="主导航">
        <Link href="/rooms/new"><PlayCircle size={16} /> 创建牌局</Link>
        <Link href="/rules/new"><WandSparkles size={16} /> 规则工坊 <span className="nav-new-badge">NEW</span></Link>
        <Link href="/rules"><GalleryVerticalEnd size={16} /> 创意大厅</Link>
        <Link href="/series"><Trophy size={16} /> 系列赛</Link>
        <Link href="/#live"><Radio size={15} /> 公开对局</Link>
        <Link href="/history"><History size={16} /> 历史与战绩</Link>
        <AccountNav />
      </nav>
      <div className="site-sidebar-footer">
        <span><i /> ARENA CONSOLE</span>
        <small>HUMAN × MODEL NETWORK</small>
      </div>
    </header>
  );
}
