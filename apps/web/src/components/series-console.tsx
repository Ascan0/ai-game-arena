"use client";

import { mutationHeaders } from "@/lib/api-client";
import type { Role } from "@ai-arena/game-core";
import type { SeriesResponse } from "@/server/series/types";
import { ArrowLeft, CheckCircle2, ExternalLink, Gauge, LoaderCircle, LockKeyhole, Play, RotateCcw, ShieldCheck, Trash2 } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";

const roleNames: Record<Role, string> = { wolf: "狼人", villager: "村民", seer: "预言家", witch: "女巫", hunter: "猎人", fool: "白痴" };
const roleOrder: Role[] = ["wolf", "villager", "seer", "witch", "hunter", "fool"];
const roundStatus = { scheduled: "未开始", playing: "进行中", completed: "已验证" } as const;

export function SeriesConsole({ seriesId }: { seriesId: string }) {
  const [data, setData] = useState<SeriesResponse | null>(null);
  const [selectedEntrantId, setSelectedEntrantId] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const load = async () => {
      try {
        const response = await fetch(`/api/series/${seriesId}`, { cache: "no-store" });
        const body = await response.json();
        if (!response.ok) throw new Error(body.error ?? "读取系列赛失败");
        if (!active) return;
        setData(body);
        setSelectedEntrantId((current) => current || body.entrants[0]?.id || "");
        setError("");
      } catch (cause) {
        if (active) setError(cause instanceof Error ? cause.message : "读取系列赛失败");
      } finally {
        if (active) timer = setTimeout(load, 4_000);
      }
    };
    void load();
    return () => { active = false; if (timer) clearTimeout(timer); };
  }, [seriesId]);

  async function mutate(action: "advance" | "delete") {
    if (!data) return;
    if (action === "delete" && !window.confirm("删除系列赛会同时删除已生成房间、复盘和加密密钥，确定继续？")) return;
    setBusy(true);
    setError("");
    try {
      const response = await fetch(`/api/series/${seriesId}${action === "advance" ? "/advance" : ""}`, {
        method: action === "advance" ? "POST" : "DELETE", headers: mutationHeaders(), body: JSON.stringify({ expectedRevision: data.revision }),
      });
      if (action === "delete" && response.status === 204) { window.location.href = "/series"; return; }
      const body = await response.json();
      if (!response.ok) throw new Error(body.error ?? "操作失败");
      setData(body);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "操作失败"); }
    finally { setBusy(false); }
  }

  if (!data) return <main className="room-loading"><LoaderCircle className="spin" /><span>{error || "正在读取系列赛…"}</span></main>;
  const selected = data.entrants.find((entrant) => entrant.id === selectedEntrantId) ?? data.entrants[0];
  const standing = data.standings.find((item) => item.entrantId === selected?.id);
  const currentRound = data.rounds.find((round) => round.status === "playing");
  const progress = data.rounds.length ? Math.round((data.verifiedRounds / data.rounds.length) * 100) : 0;

  return <main className="series-console-shell">
    <header className="series-console-topbar"><Link href="/series"><ArrowLeft size={16} /> 系列赛</Link><div><strong>AI 博弈场</strong><span>{data.id}</span></div><span><LockKeyhole size={13} /> 未完成角色表仅服务端可见</span></header>
    <div className="series-console-grid">
      <aside className="series-entrant-rail">
        <div className="series-panel-heading"><strong>参赛模型</strong><span>12 / 12 凭据就绪</span></div>
        <div className="series-entrant-list">{data.entrants.map((entrant, index) => <button className={selected?.id === entrant.id ? "active" : ""} onClick={() => setSelectedEntrantId(entrant.id)} key={entrant.id}><span>{String(index + 1).padStart(2, "0")}</span><div><strong>{entrant.name}</strong><small>{entrant.model}</small></div><CheckCircle2 size={14} /></button>)}</div>
        <div className="series-rail-note"><ShieldCheck size={16} /><p>模型组合唯一；同一规则版本内评级。每局凭据重新绑定，密文不能跨席位重放。</p></div>
      </aside>

      <section className="series-schedule-panel">
        <header className="series-schedule-title"><div><small>{data.rulePackage.name} · v{data.rulePackage.version}</small><h1>{data.name}</h1><p>{data.format === "roles-12" ? "12 局全角色轮换" : "3 局阵营轮换"}</p></div><div className="series-metrics"><div><strong>{data.rounds.length}</strong><span>总局数</span></div><div><strong>{currentRound?.round ?? data.completedRounds}</strong><span>当前局</span></div><div><strong>{data.verifiedRounds} / {data.rounds.length}</strong><span>已验证</span></div><div><strong>{progress}%</strong><span>公平性覆盖</span></div></div></header>
        <div className="series-schedule-heading"><div><RotateCcw size={17} /><strong>对局赛程</strong><span>角色轮换表已锁定且不提前公开</span></div>{currentRound?.roomId ? <Link href={`/rooms/${currentRound.roomId}`}><ExternalLink size={14} /> 打开当前房间</Link> : null}</div>
        <div className="series-round-table" role="table" aria-label="系列赛轮次">
          <div className="series-round-row series-round-head" role="row"><span>局数</span><span>状态</span><span>房间</span><span>席位轮换</span><span>结果</span><span /></div>
          {data.rounds.map((round) => <div className={`series-round-row ${round.status}`} role="row" key={round.round}><span>{String(round.round).padStart(2, "0")}</span><span><i />{roundStatus[round.status]}</span><span>{round.roomId ?? "—"}</span><span>{round.seats ? round.seats.map((seat) => `${String(seat.seatId).padStart(2, "0")}→${seat.entrantId}`).join(" · ") : "公平轮换已锁定"}</span><span>{round.winner === "good" ? "好人胜" : round.winner === "wolves" ? "狼人胜" : round.winner === "draw" ? "平局" : "—"}</span><span>{round.roomId ? <Link href={round.status === "completed" ? `/replays/${round.roomId}` : `/rooms/${round.roomId}`} aria-label={`打开第${round.round}局`}><ExternalLink size={14} /></Link> : <LockKeyhole size={13} />}</span></div>)}
        </div>
        {error ? <p className="series-console-error" role="alert">{error}</p> : null}
        {data.owned ? <footer className="series-console-actions"><button disabled={busy || data.status === "completed"} onClick={() => void mutate("advance")}>{busy ? <LoaderCircle className="spin" size={16} /> : <Play size={16} />} {data.status === "ready" ? "创建第一局" : currentRound ? "检查本局并推进" : "创建下一局"}</button>{currentRound?.roomId ? <Link href={`/rooms/${currentRound.roomId}`}><ExternalLink size={15} /> 打开当前房间</Link> : null}<button className="danger" disabled={busy} onClick={() => void mutate("delete")}><Trash2 size={15} /> 删除系列赛与密钥</button></footer> : null}
      </section>

      <aside className="series-inspector">
        <div className="series-panel-heading"><strong>模型详情</strong><span>{selected?.id}</span></div>
        <section className="series-selected-model"><span>{selected?.id}</span><div><strong>{selected?.name}</strong><small>{selected?.provider} / {selected?.model}</small></div><CheckCircle2 size={16} /></section>
        <section className="series-coverage"><h2>角色覆盖</h2><small>已完成 / 本赛制目标</small>{roleOrder.map((role) => <div key={role}><span>{roleNames[role]}</span><strong>{standing?.completedRoles[role] ?? 0} / {standing?.targetRoles[role] ?? 0}</strong><i><b style={{ width: `${standing?.targetRoles[role] ? Math.min(100, ((standing.completedRoles[role] ?? 0) / standing.targetRoles[role]) * 100) : 0}%` }} /></i></div>)}</section>
        <section className="series-rating-card"><div><Gauge size={17} /><h2>规则版本隔离评级</h2></div><small>{data.rulePackage.name} · v{data.rulePackage.version}</small><strong>{Math.round(standing?.rating.rating ?? 1500)}</strong><span>RD ± {Math.round(standing?.rating.deviation ?? 350)} · {standing?.rating.games ?? 0} 局</span><dl><div><dt>胜 / 平 / 负</dt><dd>{standing?.wins ?? 0} / {standing?.draws ?? 0} / {standing?.losses ?? 0}</dd></div><div><dt>状态</dt><dd>{(standing?.rating.games ?? 0) < 6 ? "暂定" : "已评级"}</dd></div></dl></section>
      </aside>
    </div>
  </main>;
}
