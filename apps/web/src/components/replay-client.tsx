"use client";

import { ArrowLeft, CheckCircle2, CircleStop, Clock3, LoaderCircle, Pause, Play, RotateCcw, ShieldCheck } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";

interface Replay {
  id: string;
  name: string;
  endedAt: string;
  winner: "good" | "wolves" | "players" | "draw";
  winningReason: string;
  gameKind?: string;
  winningSeatIds?: number[];
  generic?: { adapter: string; category: string; maxRounds: number; finalRound: number };
  day: number;
  replayVerified: boolean;
  actionCount: number;
  rules: { maxDays: number; witchSelfSave: string; wolfTieMeansNoKill: boolean; exileTieMeansNoExile: boolean; allowWolfSelfDestruct: boolean };
  seats: Array<{
    seatId: number; name: string; controller: "human" | "bot" | "llm"; role: string; faction: string; result: "win" | "loss" | "draw";
    provider?: string; model?: string; calls: number; inputTokens: number; outputTokens: number;
  }>;
  publicEvents: Array<{ id: string; sequence: number; day: number; phase: string; type: string; message: string; createdAt: string }>;
}

const roleNames: Record<string, string> = { wolf: "狼人", villager: "村民", seer: "预言家", witch: "女巫", hunter: "猎人", fool: "白痴" };
const controllerNames = { human: "人类", bot: "规则机器人", llm: "大语言模型" };
const phaseNames: Record<string, string> = { night_wolf_vote: "狼人行动", night_seer: "预言家查验", night_witch: "女巫行动", sheriff_nomination: "警长竞选", sheriff_speech: "竞选发言", sheriff_vote: "警长投票", dawn: "天亮", last_words: "遗言", day_speech: "白天发言", day_vote: "放逐投票", day_pk_speech: "平票发言", day_pk_vote: "平票投票", hunter_shot: "猎人开枪", badge_transfer: "移交警徽", generic_turn: "策略行动", ended: "终局" };
const gameKindNames: Record<string, string> = { strategy: "通用策略", market: "经济市场", go: "9 路围棋", xiangqi: "中国象棋" };
const adapterNames: Record<string, string> = { "strategy-v1": "通用策略裁判", "market-v1": "经济市场裁判", "go-v1": "9 路围棋裁判", "xiangqi-v1": "中国象棋裁判" };

export function ReplayClient({ matchId }: { matchId: string }) {
  const [replay, setReplay] = useState<Replay | null>(null);
  const [error, setError] = useState("");
  const [cursor, setCursor] = useState(0);
  const [playing, setPlaying] = useState(false);

  useEffect(() => {
    fetch(`/api/replays/${matchId}`, { cache: "no-store" }).then(async (response) => {
      const body = await response.json();
      if (!response.ok) throw new Error(body.error ?? "读取复盘失败");
      setReplay(body);
      setCursor(Math.max(0, (body.publicEvents?.length ?? 1) - 1));
    }).catch((cause) => setError(cause instanceof Error ? cause.message : "读取复盘失败"));
  }, [matchId]);

  useEffect(() => {
    if (!playing || !replay?.publicEvents.length) return;
    const timer = window.setInterval(() => setCursor((current) => {
      if (current >= replay.publicEvents.length - 1) { setPlaying(false); return current; }
      return current + 1;
    }), 800);
    return () => window.clearInterval(timer);
  }, [playing, replay]);

  if (error) return <div className="replay-state"><CircleStop /><strong>{error}</strong><Link href="/history">返回对局历史</Link></div>;
  if (!replay) return <div className="replay-state"><LoaderCircle className="spin" /><span>正在校验复盘档案…</span></div>;
  const isGeneric = Boolean(replay.gameKind && replay.gameKind !== "werewolf");
  const displayRound = replay.generic?.finalRound ?? replay.day;
  const winnerName = replay.winner === "good" ? "好人胜利" : replay.winner === "wolves" ? "狼人胜利" : replay.winner === "players" ? `${replay.winningSeatIds?.join("、") ?? "玩家"} 号胜利` : "对局平局";
  const visibleEvents = replay.publicEvents.slice(0, cursor + 1);
  const currentEvent = replay.publicEvents[cursor];
  const eventLabel = (event: Replay["publicEvents"][number]) => `第 ${isGeneric ? Math.min(event.day, displayRound) : event.day} ${isGeneric ? "轮" : "天"} · ${phaseNames[event.phase] ?? event.phase}`;

  return <div className="replay-layout">
    <header className={`replay-verdict ${replay.winner}`}>
      <Link href="/history"><ArrowLeft size={15} />全部历史</Link>
      <div><span>赛后复盘 · {replay.id}</span><h1>{winnerName}</h1><p>{replay.winningReason}</p></div>
      <dl><div><dt>结束</dt><dd>第 {displayRound} {isGeneric ? "轮" : "天"}</dd></div><div><dt>动作</dt><dd>{replay.actionCount}</dd></div><div><dt>完整性</dt><dd>{replay.replayVerified ? <><CheckCircle2 size={14} /> 已验证</> : "未通过"}</dd></div></dl>
    </header>

    <section className="replay-console">
      <div className="replay-playback">
        <div className="playback-heading"><div><Clock3 size={17} /><span>公开事件时间线</span></div><strong>{currentEvent ? eventLabel(currentEvent) : "无公开事件"}</strong></div>
        <div className="playback-controls">
          <button aria-label="从头播放" onClick={() => { setCursor(0); setPlaying(true); }}><RotateCcw size={15} /></button>
          <button aria-label={playing ? "暂停" : "播放"} onClick={() => { if (cursor >= replay.publicEvents.length - 1) setCursor(0); setPlaying((value) => !value); }}>{playing ? <Pause size={16} fill="currentColor" /> : <Play size={16} fill="currentColor" />}</button>
          <input aria-label="复盘进度" type="range" min="0" max={Math.max(0, replay.publicEvents.length - 1)} value={cursor} onChange={(event) => { setPlaying(false); setCursor(Number(event.target.value)); }} />
          <span>{replay.publicEvents.length ? cursor + 1 : 0} / {replay.publicEvents.length}</span>
        </div>
        <div className="replay-events" aria-live="polite">
          {visibleEvents.length === 0 ? <p>本局没有可公开展示的事件。</p> : visibleEvents.map((event, index) => <article className={index === visibleEvents.length - 1 ? "current" : ""} key={event.id}>
            <time>{String(event.sequence).padStart(3, "0")}</time><i className={`event-${event.type}`} />
            <div><span>{eventLabel(event)}</span><p>{event.message}</p></div>
          </article>)}
        </div>
      </div>

      <aside className="replay-rules">
        <ShieldCheck size={20} /><h2>档案边界</h2><p>页面只展示终局身份和公开事件。模型密钥、策略提示、智能体私有记忆以及夜间原始动作从未写入该档案。</p>
        {isGeneric ? <dl>
          <div><dt>玩法类型</dt><dd>{gameKindNames[replay.gameKind ?? ""] ?? "通用竞技"}</dd></div>
          <div><dt>裁判适配器</dt><dd>{adapterNames[replay.generic?.adapter ?? ""] ?? "确定性裁判"}</dd></div>
          <div><dt>终局轮次</dt><dd>{displayRound}{replay.generic?.maxRounds ? ` / ${replay.generic.maxRounds}` : ""}</dd></div>
          <div><dt>公开事件</dt><dd>{replay.publicEvents.length}</dd></div>
        </dl> : <dl><div><dt>最大天数</dt><dd>{replay.rules.maxDays}</dd></div><div><dt>狼人平票</dt><dd>{replay.rules.wolfTieMeansNoKill ? "无人出局" : "规则裁定"}</dd></div><div><dt>放逐平票</dt><dd>{replay.rules.exileTieMeansNoExile ? "无人出局" : "进入 PK"}</dd></div><div><dt>自爆</dt><dd>{replay.rules.allowWolfSelfDestruct ? "允许" : "关闭"}</dd></div></dl>}
      </aside>
    </section>

    <section className="identity-reveal">
      <div className="history-section-heading"><div><ShieldCheck size={19} /><div><h2>{isGeneric ? "终局席位" : "终局身份"}</h2><span>胜负由规则引擎裁定</span></div></div></div>
      <div className="identity-table" role="table">
        <div className="identity-row identity-head" role="row"><span>席位</span><span>玩家</span><span>控制器</span><span>{isGeneric ? "参赛身份" : "身份"}</span><span>结果</span><span>模型调用</span></div>
        {replay.seats.map((seat) => <div className="identity-row" role="row" key={seat.seatId}>
          <span>{String(seat.seatId).padStart(2, "0")}</span><span><strong>{seat.name}</strong>{seat.model && <small>{seat.provider} / {seat.model}</small>}</span>
          <span>{controllerNames[seat.controller]}</span><span className={!isGeneric && seat.role === "wolf" ? "wolf-role" : ""}>{isGeneric ? "玩家" : roleNames[seat.role] ?? seat.role}</span>
          <span className={`match-result ${seat.result}`}>{seat.result === "win" ? "胜利" : seat.result === "loss" ? "落败" : "平局"}</span><span>{seat.controller === "llm" ? `${seat.calls} 次 · ${(seat.inputTokens + seat.outputTokens).toLocaleString("zh-CN")} tokens` : "—"}</span>
        </div>)}
      </div>
    </section>
  </div>;
}
