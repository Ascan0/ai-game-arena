"use client";

import { MODEL_PROVIDERS } from "@/lib/model-providers";
import { ArrowLeft, ChevronRight, FileCheck2, LoaderCircle, LockKeyhole, Sparkles, Users } from "lucide-react";
import Link from "next/link";
import { FormEvent, useEffect, useState } from "react";
import { mutationHeaders } from "@/lib/api-client";
import type { RulePackConfig } from "@ai-arena/game-core";
import { Field, StatusNotice } from "./ui/primitives";

interface SelectedRule {
  id: string;
  name: string;
  version: number;
  config: RulePackConfig;
}

export function NewRoomForm({ ruleId, ruleVersion }: { ruleId?: string; ruleVersion?: number }) {
  const [humanCount, setHumanCount] = useState(1);
  const [llmCount, setLlmCount] = useState(11);
  const [provider, setProvider] = useState("openai");
  const [model, setModel] = useState("gpt-4.1-mini");
  const [roomName, setRoomName] = useState("经典狼人杀实验场");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [selectedRule, setSelectedRule] = useState<SelectedRule | null>(null);
  const playerCount = selectedRule?.config.playerCount ?? 12;
  const genericConfig = selectedRule?.config.base === "generic-strategy" ? selectedRule.config : null;
  const werewolfConfig = selectedRule?.config.base !== "generic-strategy" ? selectedRule?.config : null;
  const ruleSummary = genericConfig?.prompts.publicSummary ?? werewolfConfig?.rules.prompts?.publicSummary ?? "经典 12 人预女猎白。";

  useEffect(() => {
    if (!ruleId || !ruleVersion) return;
    let active = true;
    fetch(`/api/rules/${ruleId}?version=${ruleVersion}`, { cache: "no-store" })
      .then(async (response) => {
        const data = await response.json();
        if (!response.ok) throw new Error(data.error ?? "规则草案读取失败");
        if (active) {
          setSelectedRule(data);
          setRoomName(data.name);
          setHumanCount((current) => {
            const next = Math.min(current, data.config.playerCount);
            setLlmCount(data.config.playerCount - next);
            return next;
          });
        }
      })
      .catch((cause) => { if (active) setError(cause instanceof Error ? cause.message : "规则草案读取失败"); });
    return () => { active = false; };
  }, [ruleId, ruleVersion]);
  function updateHumanCount(nextHuman: number) {
    const next = Math.max(1, Math.min(playerCount, nextHuman));
    setHumanCount(next);
    setLlmCount(playerCount - next);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSubmitting(true);
    setError("");
    const form = new FormData(event.currentTarget);
    try {
      const response = await fetch("/api/rooms", {
        method: "POST",
        headers: mutationHeaders(),
        body: JSON.stringify({
          name: form.get("name"),
          hostName: form.get("hostName"),
          humanCount,
          llmCount,
          isPublic: form.get("isPublic") === "on",
          autoStart: false,
          maxModelTurns: Number(form.get("maxModelTurns")),
          maxModelTokens: Number(form.get("maxModelTokens")),
          maxModelOutputTokens: Number(form.get("maxModelOutputTokens")),
          model: llmCount > 0 ? { provider, model } : undefined,
          rulePackage: selectedRule ? { id: selectedRule.id, version: selectedRule.version } : undefined,
        }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error ?? "创建失败");
      window.location.href = `/rooms/${data.roomId}`;
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "创建失败");
      setSubmitting(false);
    }
  }

  return (
    <div className="config-layout">
      <section className="config-intro">
        <Link href="/" className="back-link"><ArrowLeft size={15} /> 返回大厅</Link>
        <span className="eyebrow"><span /> NEW EXPERIMENT</span>
        <h1>组建你的<br /><em>{playerCount} 人圆桌</em></h1>
        <p>{ruleSummary} 人类与真实大模型组成整桌；模型密钥在房间大厅按席位安全配置。</p>
        {genericConfig ? <div className="role-ledger">
          <div><span>裁</span><strong>{genericConfig.blueprint.adapter}</strong><small>服务器确定性裁判</small></div>
          <div><span>轮</span><strong>{genericConfig.blueprint.limits.maxRounds} 轮上限</strong><small>超限后自动结算</small></div>
          <div><span>席</span><strong>{genericConfig.playerCount} 名玩家</strong><small>人类与大模型混合</small></div>
        </div> : <div className="role-ledger">
          <div><span>狼</span><strong>狼人 × {werewolfConfig?.roles.wolf ?? 4}</strong><small>屠民或屠神</small></div>
          <div><span>神</span><strong>神职 × {werewolfConfig ? werewolfConfig.roles.seer + werewolfConfig.roles.witch + werewolfConfig.roles.hunter + werewolfConfig.roles.fool : 4}</strong><small>固定能力阶段</small></div>
          <div><span>民</span><strong>村民 × {werewolfConfig?.roles.villager ?? 4}</strong><small>以发言和投票取胜</small></div>
        </div>}
      </section>

      <form className="config-form" onSubmit={submit}>
        {selectedRule ? <div className="selected-rule-banner">
          <FileCheck2 size={20} />
          <div><strong>{selectedRule.name}</strong><small>{selectedRule.id} · v{selectedRule.version} · {genericConfig ? `${genericConfig.blueprint.adapter} · 最多 ${genericConfig.blueprint.limits.maxRounds} 轮` : `最多 ${werewolfConfig?.rules.maxDays} 天`}</small></div>
          <Link href={`/rules/new?ruleId=${selectedRule.id}&version=${selectedRule.version}`}>编辑规则</Link>
        </div> : null}
        <div className="form-section-title"><span>01</span><div><strong>牌局信息</strong><small>公开名称与房主显示名</small></div></div>
        <div className="field-pair">
          <label><span>牌局名称</span><input name="name" value={roomName} onChange={(event) => setRoomName(event.target.value)} maxLength={50} required /></label>
          <label><span>你的名字</span><input name="hostName" defaultValue="房主" maxLength={24} required /></label>
        </div>

        <div className="form-divider" />
        <div className="form-section-title"><span>02</span><div><strong>席位编成</strong><small>共 {playerCount} 席，其余席位全部由真实大模型控制</small></div></div>
        <div className="seat-composer">
          <label className="count-control human-count">
            <span><Users size={17} /> 人类玩家</span>
            <div><button type="button" onClick={() => updateHumanCount(humanCount - 1)}>−</button><strong>{humanCount}</strong><button type="button" onClick={() => updateHumanCount(humanCount + 1)}>+</button></div>
          </label>
          <label className="count-control model-count">
            <span><Sparkles size={17} /> 大模型玩家</span>
            <div><strong>{llmCount}</strong></div>
          </label>
        </div>
        <div className="seat-bar" aria-label="席位分配" style={{ gridTemplateColumns: `repeat(${playerCount}, 1fr)` }}>
          {Array.from({ length: playerCount }, (_, index) => <i className={index < humanCount ? "human" : index < humanCount + llmCount ? "model" : "bot"} key={index} />)}
        </div>

        {llmCount > 0 && <div className="model-config">
          <label><span>默认模型协议</span><select value={provider} onChange={(event) => {
            const nextProvider = event.target.value;
            setProvider(nextProvider);
            setModel(MODEL_PROVIDERS.find((item) => item.id === nextProvider)?.defaultModel ?? "");
          }}>{MODEL_PROVIDERS.map((item) => <option value={item.id} key={item.id}>{item.label}</option>)}</select></label>
          <label><span>模型名称</span><input value={model} onChange={(event) => setModel(event.target.value)} maxLength={100} /></label>
          <p><LockKeyhole size={14} /> 这是席位模板。创建后可为每个模型席位分别填写提供商、模型与 API Key；未配置不能开局。</p>
        </div>}

        <div className="form-divider" />
        <div className="form-section-title"><span>03</span><div><strong>调用预算</strong><small>达到上限后暂停，不再产生新的模型请求</small></div></div>
        <div className="field-pair compact-fields">
          <Field label="模型回合上限"><input type="number" name="maxModelTurns" defaultValue="300" min="10" max="2000" required /></Field>
          <Field label="累计 Token 硬上限"><input type="number" name="maxModelTokens" defaultValue="2000000" min="10000" max="50000000" step="10000" required /></Field>
        </div>
        <Field className="full-field" label="单次输出 Token 上限" hint="包含模型思考/生成的服务商硬限制；不足的剩余总额不会发起请求。"><input type="number" name="maxModelOutputTokens" defaultValue="900" min="64" max="8192" step="64" required /></Field>

        <div className="form-divider" />
        <div className="toggle-stack">
          <label><input type="checkbox" name="isPublic" defaultChecked /><span>在大厅公开</span></label>
          <span className="secure-note"><LockKeyhole size={13} /> {genericConfig ? "私有状态只对所属席位可见；随机种子由服务器生成" : "身份会在全部 API 配置完成后由服务器安全随机发放"}</span>
        </div>
        {error && <StatusNotice tone="danger">{error}</StatusNotice>}
        <button className="create-submit" disabled={submitting}>
          {submitting ? <LoaderCircle className="spin" size={18} /> : <Sparkles size={18} />}
          {submitting ? "正在创建对局…" : `创建 ${playerCount} 人对局`}<ChevronRight size={18} />
        </button>
      </form>
    </div>
  );
}
