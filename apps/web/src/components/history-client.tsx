"use client";

import { ArrowRight, Bot, CheckCircle2, History, LoaderCircle, ShieldCheck, UserRound } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { StatusNotice } from "@/components/ui/primitives";

type Winner = "good" | "wolves" | "players" | "draw";
type MatchResult = "win" | "loss" | "draw";

interface MatchSummary {
  id: string;
  name: string;
  isPublic: boolean;
  endedAt: string;
  winner: Winner;
  winningReason: string;
  gameKind?: string;
  generic?: { maxRounds: number; finalRound: number };
  day: number;
  replayVerified: boolean;
  actionCount: number;
  seats: Array<{ controller: "human" | "bot" | "llm"; provider?: string; model?: string }>;
  myResults: Array<{ seatId: number; result: MatchResult }>;
}

interface ModelStats {
  profileId: string;
  provider: string;
  model: string;
  games: number;
  wins: number;
  draws: number;
  losses: number;
  winRate: number;
  calls: number;
  inputTokens: number;
  outputTokens: number;
  averageLatencyMs: number;
}

const winnerName = (winner: Winner) => winner === "good" ? "好人胜利" : winner === "wolves" ? "狼人胜利" : winner === "players" ? "玩家胜利" : "平局";
const winnerMark = (winner: Winner) => winner === "good" ? "好" : winner === "wolves" ? "狼" : winner === "players" ? "胜" : "平";
const resultName = (result: MatchResult) => result === "win" ? "胜" : result === "loss" ? "负" : "平";
const shortNumber = (value: number) => new Intl.NumberFormat("zh-CN", { notation: value >= 10_000 ? "compact" : "standard", maximumFractionDigits: 1 }).format(value);

async function fetchMatchPage(scope: "public" | "mine", cursor?: string): Promise<{ matches: MatchSummary[]; nextCursor: string | null }> {
  const response = await fetch(`/api/history?scope=${scope}&limit=20${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`, { cache: "no-store" });
  const body = await response.json();
  if (!response.ok) throw new Error(body.error ?? "读取对局历史失败");
  return { matches: body.matches ?? [], nextCursor: body.nextCursor ?? null };
}

export function HistoryClient() {
  const [scope, setScope] = useState<"public" | "mine">("public");
  return <HistoryView key={scope} scope={scope} changeScope={setScope} />;
}

type Scope = "public" | "mine";

function HistoryView({ scope, changeScope }: { scope: Scope; changeScope: (scope: Scope) => void }) {
  const [matches, setMatches] = useState<MatchSummary[]>([]);
  const [profiles, setProfiles] = useState<ModelStats[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState("");

  const [profileError, setProfileError] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    fetchMatchPage(scope).then(history => {
      if (!active) return;
      setMatches(history.matches);
      setNextCursor(history.nextCursor);
    }).catch(cause => {
      if (active) setError(cause instanceof Error ? cause.message : "读取失败");
    }).finally(() => { if (active) setLoading(false); });
    fetch("/api/models?limit=30").then(async response => {
      if (!response.ok) throw new Error("读取模型档案失败");
      const body = await response.json();
      if (active) setProfiles(body.profiles ?? []);
    }).catch(() => { if (active) setProfileError(true); });
    return () => { active = false; };
  }, [scope, attempt]);

  function retry() {
    setLoading(true);
    setError("");
    setProfileError(false);
    setAttempt(value => value + 1);
  }

  async function loadMore() {
    if (!nextCursor) return;
    setLoadingMore(true);
    setError("");
    try {
      const page = await fetchMatchPage(scope, nextCursor);
      setMatches((current) => [...current, ...page.matches]);
      setNextCursor(page.nextCursor);
    }
    catch (cause) { setError(cause instanceof Error ? cause.message : "读取失败"); }
    finally { setLoadingMore(false); }
  }

  return (
    <div className="history-layout">
      <section className="history-intro">
        <div>
          <span className="eyebrow"><span /> MATCH ARCHIVE</span>
          <h1>对局历史与<br /><em>模型战绩。</em></h1>
        </div>
        <p>只有结束且可验证的公开对局会进入模型统计。API 密钥、私有记忆和夜间私密行动不会出现在档案中。</p>
      </section>

      <section className="history-section" aria-labelledby="match-history-title">
        <div className="history-section-heading">
          <div><History size={19} /><div><h2 id="match-history-title">网页复盘</h2><span>按结束时间倒序</span></div></div>
          <div className="history-tabs" aria-label="历史范围">
            <button className={scope === "public" ? "active" : ""} onClick={() => changeScope("public")}><ShieldCheck size={14} />公开对局</button>
            <button className={scope === "mine" ? "active" : ""} onClick={() => changeScope("mine")}><UserRound size={14} />我的对局</button>
          </div>
        </div>
        {error && <StatusNotice className="history-error" tone="danger">{error}</StatusNotice>}
        {loading ? <div className="history-empty"><LoaderCircle className="spin" /><span>正在整理档案…</span></div> : error && !matches.length ? (
          <button className="history-more" onClick={retry}>重新加载对局</button>
        ) : matches.length === 0 ? (
          <div className="history-empty"><History /><strong>{scope === "mine" ? "还没有属于你的已结束对局" : "还没有可公开复盘的对局"}</strong><Link href="/rooms/new">创建一场牌局</Link></div>
        ) : (
          <div className="archive-table" role="table" aria-label="结束对局">
            <div className="archive-row archive-head" role="row"><span>结果</span><span>对局</span><span>阵容</span><span>结束时间</span><span>校验</span><span /></div>
            {matches.map((match) => {
              const llmCount = match.seats.filter((seat) => seat.controller === "llm").length;
              const humanCount = match.seats.filter((seat) => seat.controller === "human").length;
              const botCount = match.seats.length - llmCount - humanCount;
              const isGeneric = Boolean(match.gameKind && match.gameKind !== "werewolf");
              const myResult = match.myResults[0];
              return <Link href={`/replays/${match.id}`} className="archive-row" role="row" key={match.id}>
                <span className={`winner-mark ${match.winner}`} title={winnerName(match.winner)}>{myResult ? resultName(myResult.result) : winnerMark(match.winner)}</span>
                <span><strong>{match.name}</strong><small>{match.id} · 第 {match.generic?.finalRound ?? match.day} {isGeneric ? "轮" : "天"}</small></span>
                <span>{humanCount} 人类 / {llmCount} 模型{botCount > 0 ? ` / ${botCount} Bot` : ""}</span>
                <span>{new Intl.DateTimeFormat("zh-CN", { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }).format(new Date(match.endedAt))}</span>
                <span>{match.replayVerified ? <><CheckCircle2 size={14} />已验证</> : "未通过"}</span>
                <ArrowRight size={16} />
              </Link>;
            })}
          </div>
        )}
        {nextCursor && <button className="history-more" onClick={loadMore} disabled={loadingMore}>{loadingMore ? <LoaderCircle className="spin" size={15} /> : null}加载更早对局</button>}
      </section>

      <section className="history-section model-ranking" aria-labelledby="model-ranking-title">
        <div className="history-section-heading">
          <div><Bot size={19} /><div><h2 id="model-ranking-title">模型档案</h2><span>仅统计公开、复盘验证通过的模型席位</span></div></div>
        </div>
        {profileError ? <StatusNotice className="history-error" tone="danger">模型档案暂时不可用，切换范围或刷新后重试。</StatusNotice> : profiles.length === 0 ? <div className="history-empty compact"><Bot /><span>完成一场公开模型对局后，这里会生成真实战绩。</span></div> : (
          <div className="model-table" role="table" aria-label="模型排行榜">
            <div className="model-row model-head" role="row"><span>#</span><span>模型</span><span>场次</span><span>胜 / 平 / 负</span><span>胜率</span><span>调用</span><span>平均延迟</span><span /></div>
            {profiles.map((profile, index) => <Link href={`/models/${profile.profileId}`} className="model-row" role="row" key={profile.profileId}>
              <span>{String(index + 1).padStart(2, "0")}</span>
              <span><strong>{profile.model}</strong><small>{profile.provider}</small></span>
              <span>{profile.games}</span><span>{profile.wins} / {profile.draws} / {profile.losses}</span>
              <span className="rate-cell"><i style={{ width: `${Math.round(profile.winRate * 100)}%` }} /><b>{Math.round(profile.winRate * 100)}%</b></span>
              <span>{shortNumber(profile.calls)}</span><span>{profile.averageLatencyMs} ms</span><ArrowRight size={15} />
            </Link>)}
          </div>
        )}
      </section>
    </div>
  );
}
