"use client";

import type { RulePackageResponse } from "@/server/rules/types";
import { ArrowRight, Bot, Copy, LoaderCircle, ShieldCheck, Sparkles, Users } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { Card, StatusNotice } from "@/components/ui/primitives";

const CATEGORY_LABELS: Record<string, string> = {
  "economic-market": "经济市场",
  "board-strategy": "棋盘策略",
  negotiation: "谈判联盟",
  "auction-resource": "拍卖资源",
  "card-strategy": "卡牌策略",
  custom: "其他竞技",
};

export function CreativeRuleHall() {
  const [rules, setRules] = useState<RulePackageResponse[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    fetch("/api/rules?scope=public", { cache: "no-store" })
      .then(async (response) => {
        const body = await response.json();
        if (!response.ok) throw new Error(body.error ?? "读取创意玩法失败");
        if (active) setRules(body.rules ?? []);
      })
      .catch((cause) => { if (active) setError(cause instanceof Error ? cause.message : "读取创意玩法失败"); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, []);

  return <div className="creative-hall">
    <section className="creative-hall-intro">
      <div><span className="eyebrow"><span /> COMMUNITY RULE LAB</span><h1>把一句灵感，<br /><em>变成可玩的规则。</em></h1></div>
      <div><p>这里是发现与试玩入口：从狼人杀到经济市场、棋盘策略、谈判与拍卖，公开玩法都经过字段白名单、胜利条件、信息边界和确定性裁判检查。制作与编辑统一在规则工坊完成。</p><Link href="/rules/new"><Sparkles size={16} /> 进入工坊创作</Link></div>
    </section>

    <section className="creative-hall-list" aria-labelledby="creative-hall-title">
      <div className="creative-hall-heading"><div><ShieldCheck size={19} /><div><h2 id="creative-hall-title">创意玩法大厅</h2><span>公开版本固定保存，后续修改会生成新版本</span></div></div><strong>{rules.length} 个玩法</strong></div>
      {error ? <StatusNotice className="history-error" tone="danger">{error}</StatusNotice> : null}
      {loading ? <div className="history-empty"><LoaderCircle className="spin" /><span>正在读取玩法档案…</span></div> : rules.length === 0 ? <div className="history-empty"><Bot /><strong>还没有公开的创意玩法</strong><Link href="/rules/new">发布第一个玩法</Link></div> : <div className="creative-rule-grid">
        {rules.map((rule) => {
          if (rule.config.base === "generic-strategy") return <Card className="creative-rule-card" key={`${rule.id}:${rule.version}`}>
            <div className="creative-card-top"><span>{CATEGORY_LABELS[rule.config.category]} · {rule.config.playerCount}P</span><small>{rule.id} · v{rule.version}</small></div>
            <h3>{rule.name}</h3>
            <p>{rule.description || rule.config.prompts.publicSummary}</p>
            <div className="creative-role-line"><span><Users size={13} /> {rule.config.playerCount} 人</span><span>{rule.config.blueprint.turnMode === "simultaneous" ? "同时行动" : rule.config.blueprint.turnMode === "round-based" ? "分阶段轮次" : "顺序回合"}</span><span>上限 {rule.config.blueprint.limits.maxRounds} 轮</span><span>{rule.config.blueprint.adapter}</span></div>
            <div className="creative-card-actions"><Link href={`/rooms/new?ruleId=${rule.id}&version=${rule.version}`}>立即试玩 <ArrowRight size={14} /></Link><Link href={`/rules/new?ruleId=${rule.id}&version=${rule.version}`}><Copy size={13} /> 复制到工坊改编</Link></div>
          </Card>;
          const godCount = rule.config.roles.seer + rule.config.roles.witch + rule.config.roles.hunter + rule.config.roles.fool;
          return <Card className="creative-rule-card" key={`${rule.id}:${rule.version}`}>
            <div className="creative-card-top"><span>社交推理 · {rule.config.playerCount}P</span><small>{rule.id} · v{rule.version}</small></div>
            <h3>{rule.name}</h3>
            <p>{rule.description || rule.config.rules.prompts?.publicSummary}</p>
            <div className="creative-role-line"><span><Users size={13} /> {rule.config.playerCount} 人</span><span>狼 {rule.config.roles.wolf}</span><span>民 {rule.config.roles.villager}</span><span>神 {godCount}</span></div>
            <div className="creative-card-actions"><Link href={`/rooms/new?ruleId=${rule.id}&version=${rule.version}`}>立即试玩 <ArrowRight size={14} /></Link><Link href={`/rules/new?ruleId=${rule.id}&version=${rule.version}`}><Copy size={13} /> 复制到工坊改编</Link></div>
          </Card>;
        })}
      </div>}
    </section>
  </div>;
}
