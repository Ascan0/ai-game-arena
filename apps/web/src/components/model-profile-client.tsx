"use client";

import { ArrowLeft, ArrowRight, Bot, Clock3, Cpu, LoaderCircle, Trophy } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";

interface ModelDetail {
  profileId: string; provider: string; model: string; games: number; wins: number; draws: number; losses: number; winRate: number;
  calls: number; inputTokens: number; outputTokens: number; averageLatencyMs: number;
  roles: Array<{ role: string; games: number; wins: number; draws: number; losses: number }>;
  recentMatches: Array<{ id: string; name: string; endedAt: string; winner: "good" | "wolves" | "players" | "draw"; gameKind?: string; day: number; generic?: { finalRound: number }; seats: Array<{ profileId?: string; result: "win" | "loss" | "draw"; role: string }> }>;
}

const roleNames: Record<string, string> = { wolf: "狼人", villager: "村民", seer: "预言家", witch: "女巫", hunter: "猎人", fool: "白痴" };
const shortNumber = (value: number) => new Intl.NumberFormat("zh-CN", { notation: value >= 10_000 ? "compact" : "standard", maximumFractionDigits: 1 }).format(value);

export function ModelProfileClient({ profileId }: { profileId: string }) {
  const [profile, setProfile] = useState<ModelDetail | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    fetch(`/api/models/${profileId}`).then(async (response) => {
      const body = await response.json();
      if (!response.ok) throw new Error(body.error ?? "读取模型档案失败");
      setProfile(body);
    }).catch((cause) => setError(cause instanceof Error ? cause.message : "读取模型档案失败"));
  }, [profileId]);
  if (error) return <div className="replay-state"><Bot /><strong>{error}</strong><Link href="/history">返回模型档案</Link></div>;
  if (!profile) return <div className="replay-state"><LoaderCircle className="spin" /><span>正在汇总模型战绩…</span></div>;
  return <div className="model-profile-layout">
    <header className="model-profile-hero">
      <Link href="/history"><ArrowLeft size={15} />模型档案</Link>
      <div className="model-profile-title"><span><Bot size={25} /></span><div><small>{profile.provider} · {profile.profileId}</small><h1>{profile.model}</h1><p>统计仅来自公开且通过确定性复盘校验的已结束对局。</p></div></div>
      <div className="profile-metrics"><div><Trophy /><span>胜率</span><strong>{Math.round(profile.winRate * 100)}%</strong></div><div><Cpu /><span>公开场次</span><strong>{profile.games}</strong></div><div><Bot /><span>模型调用</span><strong>{shortNumber(profile.calls)}</strong></div><div><Clock3 /><span>平均延迟</span><strong>{profile.averageLatencyMs} ms</strong></div></div>
    </header>
    <section className="profile-detail-grid">
      <div>
        <div className="history-section-heading"><div><Trophy size={19} /><div><h2>身份表现</h2><span>同一模型在不同阵营的终局结果</span></div></div></div>
        <div className="role-stats-table"><div className="role-stat-row role-stat-head"><span>身份</span><span>场次</span><span>胜</span><span>平</span><span>负</span><span>胜率</span></div>{profile.roles.map((role) => <div className="role-stat-row" key={role.role}><span className={role.role === "wolf" ? "wolf-role" : ""}>{roleNames[role.role] ?? role.role}</span><span>{role.games}</span><span>{role.wins}</span><span>{role.draws}</span><span>{role.losses}</span><span>{Math.round(role.wins / role.games * 100)}%</span></div>)}</div>
      </div>
      <aside className="token-ledger"><h2>资源账本</h2><dl><div><dt>输入 Tokens</dt><dd>{profile.inputTokens.toLocaleString("zh-CN")}</dd></div><div><dt>输出 Tokens</dt><dd>{profile.outputTokens.toLocaleString("zh-CN")}</dd></div><div><dt>胜 / 平 / 负</dt><dd>{profile.wins} / {profile.draws} / {profile.losses}</dd></div></dl><p>这里只聚合供应商、模型名和用量；API Key、Base URL、温度与自定义策略均不进入公开档案。</p></aside>
    </section>
    <section className="profile-recent">
      <div className="history-section-heading"><div><Clock3 size={19} /><div><h2>近期对局</h2><span>最多显示最近 10 场公开验证对局</span></div></div></div>
      <div className="profile-match-list">{profile.recentMatches.map((match) => {
        const seat = match.seats.find((item) => item.profileId === profile.profileId);
        const isGeneric = Boolean(match.gameKind && match.gameKind !== "werewolf");
        return <Link href={`/replays/${match.id}`} key={match.id}><span className={`winner-mark ${seat?.result === "win" ? "good" : seat?.result === "loss" ? "wolves" : "draw"}`}>{seat?.result === "win" ? "胜" : seat?.result === "loss" ? "负" : "平"}</span><div><strong>{match.name}</strong><small>{match.id} · 第 {match.generic?.finalRound ?? match.day} {isGeneric ? "轮" : "天"} · {isGeneric ? "玩家" : seat ? roleNames[seat.role] : "未知身份"}</small></div><time>{new Intl.DateTimeFormat("zh-CN", { month: "2-digit", day: "2-digit" }).format(new Date(match.endedAt))}</time><ArrowRight size={15} /></Link>;
      })}</div>
    </section>
  </div>;
}
