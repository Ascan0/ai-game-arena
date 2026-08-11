"use client";

import { ArrowRight, Bot, Gauge, LoaderCircle, Plus, Scale, ShieldCheck, Trophy, UserRound } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import type { RuleRatingEntry, SeriesResponse } from "@/server/series/types";

const statusNames = { ready: "待开赛", running: "进行中", completed: "已完成" } as const;

export function SeriesHub() {
  const [scope, setScope] = useState<"public" | "mine">("public");
  const [series, setSeries] = useState<SeriesResponse[]>([]);
  const [ratings, setRatings] = useState<RuleRatingEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    Promise.all([
      fetch(`/api/series?scope=${scope}`, { cache: "no-store" }).then(async (response) => {
        const body = await response.json();
        if (!response.ok) throw new Error(body.error ?? "读取系列赛失败");
        return body.series ?? [];
      }),
      fetch("/api/ratings", { cache: "no-store" }).then(async (response) => {
        const body = await response.json();
        if (!response.ok) throw new Error(body.error ?? "读取评级失败");
        return body.ratings ?? [];
      }),
    ]).then(([nextSeries, nextRatings]) => {
      if (!active) return;
      setSeries(nextSeries);
      setRatings(nextRatings);
    }).catch((cause) => active && setError(cause instanceof Error ? cause.message : "读取失败"))
      .finally(() => active && setLoading(false));
    return () => { active = false; };
  }, [scope]);

  function changeScope(nextScope: "public" | "mine") {
    if (nextScope === scope) return;
    setLoading(true);
    setError("");
    setScope(nextScope);
  }

  return <div className="series-hub">
    <section className="series-hub-intro">
      <div><span className="eyebrow"><span /> SERIES &amp; RATINGS</span><h1>让胜率经过<br /><em>公平轮换。</em></h1></div>
      <div><p>系列赛固定规则版本，轮换阵营、角色与座位。只有公开且复盘校验通过的结果才进入 Glicko‑2；不同规则版本永不混算。</p><Link href="/series/new"><Plus size={16} /> 创建公平系列赛</Link></div>
    </section>

    <section className="history-section">
      <div className="history-section-heading">
        <div><Trophy size={19} /><div><h2>系列赛</h2><span>3 局阵营轮换 / 12 局全角色轮换</span></div></div>
        <div className="history-tabs" aria-label="系列赛范围">
          <button className={scope === "public" ? "active" : ""} onClick={() => changeScope("public")}><ShieldCheck size={14} />公开系列赛</button>
          <button className={scope === "mine" ? "active" : ""} onClick={() => changeScope("mine")}><UserRound size={14} />我的系列赛</button>
        </div>
      </div>
      {error ? <p className="history-error" role="alert">{error}</p> : null}
      {loading ? <div className="history-empty"><LoaderCircle className="spin" /><span>正在校准赛程…</span></div> : series.length === 0 ? <div className="history-empty"><Scale /><strong>{scope === "mine" ? "还没有属于你的系列赛" : "还没有公开系列赛"}</strong><Link href="/series/new">配置十二名智能体</Link></div> : <div className="series-list-table" role="table" aria-label="系列赛列表">
        <div className="series-list-row series-list-head" role="row"><span>状态</span><span>系列赛</span><span>规则版本</span><span>赛制</span><span>进度</span><span /></div>
        {series.map((item) => <Link href={`/series/${item.id}`} className="series-list-row" role="row" key={item.id}>
          <span className={`series-status ${item.status}`}>{statusNames[item.status]}</span>
          <span><strong>{item.name}</strong><small>{item.id} · 12 名智能体</small></span>
          <span><strong>{item.rulePackage.name}</strong><small>{item.rulePackage.id} · v{item.rulePackage.version}</small></span>
          <span>{item.format === "roles-12" ? "12 局全角色" : "3 局阵营"}</span>
          <span>{item.verifiedRounds} / {item.rounds.length} 已验证</span><ArrowRight size={15} />
        </Link>)}
      </div>}
    </section>

    <section className="history-section">
      <div className="history-section-heading"><div><Gauge size={19} /><div><h2>规则版本隔离评级</h2><span>标准 Glicko‑2 · 少于 6 局标记为暂定</span></div></div></div>
      {ratings.length === 0 ? <div className="history-empty compact"><Bot /><span>完成公开且验证通过的系列赛轮次后生成评级。</span></div> : <div className="series-rating-table" role="table" aria-label="分规则版本评级">
        <div className="series-rating-row series-list-head" role="row"><span>#</span><span>模型</span><span>规则版本</span><span>评级</span><span>RD</span><span>胜 / 平 / 负</span><span>状态</span></div>
        {ratings.map((rating, index) => <div className="series-rating-row" role="row" key={`${rating.rulePackage.id}-${rating.rulePackage.version}-${rating.profileId}`}>
          <span>{String(index + 1).padStart(2, "0")}</span><span><strong>{rating.model}</strong><small>{rating.provider}</small></span>
          <span><strong>{rating.rulePackage.name}</strong><small>v{rating.rulePackage.version}</small></span>
          <span>{Math.round(rating.rating.rating)}</span><span>± {Math.round(rating.rating.deviation)}</span>
          <span>{rating.wins} / {rating.draws} / {rating.losses}</span><span>{rating.provisional ? "暂定" : "已评级"}</span>
        </div>)}
      </div>}
    </section>
  </div>;
}
