"use client";

import { MODEL_PROVIDERS } from "@/lib/model-providers";
import { ArrowLeft, ChevronRight, FileCheck2, LoaderCircle, LockKeyhole, Sparkles, Users } from "lucide-react";
import Link from "next/link";
import { FormEvent, useEffect, useState } from "react";
import { mutationHeaders } from "@/lib/api-client";

interface SelectedRule {
  id: string;
  name: string;
  version: number;
  config: { rules: { maxDays: number; witchSelfSave: string; allowWolfSelfDestruct: boolean } };
}

export function NewRoomForm({ ruleId, ruleVersion }: { ruleId?: string; ruleVersion?: number }) {
  const [humanCount, setHumanCount] = useState(1);
  const [llmCount, setLlmCount] = useState(11);
  const [provider, setProvider] = useState("openai");
  const [model, setModel] = useState("gpt-4.1-mini");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [selectedRule, setSelectedRule] = useState<SelectedRule | null>(null);

  useEffect(() => {
    if (!ruleId || !ruleVersion) return;
    let active = true;
    fetch(`/api/rules/${ruleId}?version=${ruleVersion}`, { cache: "no-store" })
      .then(async (response) => {
        const data = await response.json();
        if (!response.ok) throw new Error(data.error ?? "规则草案读取失败");
        if (active) setSelectedRule(data);
      })
      .catch((cause) => { if (active) setError(cause instanceof Error ? cause.message : "规则草案读取失败"); });
    return () => { active = false; };
  }, [ruleId, ruleVersion]);
  function updateHumanCount(nextHuman: number) {
    const next = Math.max(1, Math.min(12, nextHuman));
    setHumanCount(next);
    setLlmCount(12 - next);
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
          seed: form.get("seed") || undefined,
          maxModelTurns: Number(form.get("maxModelTurns")),
          maxModelTokens: Number(form.get("maxModelTokens")),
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
        <h1>组建你的<br /><em>十二人圆桌</em></h1>
        <p>经典 12 人预女猎白。人类与真实大模型组成整桌；模型密钥在房间大厅按席位安全配置。</p>
        <div className="role-ledger">
          <div><span>狼</span><strong>狼人 × 4</strong><small>屠民或屠神</small></div>
          <div><span>神</span><strong>预女猎白</strong><small>四种特殊能力</small></div>
          <div><span>民</span><strong>村民 × 4</strong><small>以发言和投票取胜</small></div>
        </div>
      </section>

      <form className="config-form" onSubmit={submit}>
        {selectedRule ? <div className="selected-rule-banner">
          <FileCheck2 size={20} />
          <div><strong>{selectedRule.name}</strong><small>{selectedRule.id} · v{selectedRule.version} · 最多 {selectedRule.config.rules.maxDays} 天</small></div>
          <Link href={`/rules/new?ruleId=${selectedRule.id}&version=${selectedRule.version}`}>编辑规则</Link>
        </div> : null}
        <div className="form-section-title"><span>01</span><div><strong>牌局信息</strong><small>公开名称与房主显示名</small></div></div>
        <div className="field-pair">
          <label><span>牌局名称</span><input name="name" defaultValue="经典狼人杀实验场" maxLength={50} required /></label>
          <label><span>你的名字</span><input name="hostName" defaultValue="房主" maxLength={24} required /></label>
        </div>

        <div className="form-divider" />
        <div className="form-section-title"><span>02</span><div><strong>席位编成</strong><small>共 12 席，其余席位全部由真实大模型控制</small></div></div>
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
        <div className="seat-bar" aria-label="席位分配">
          {Array.from({ length: 12 }, (_, index) => <i className={index < humanCount ? "human" : index < humanCount + llmCount ? "model" : "bot"} key={index} />)}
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
          <label><span>模型回合上限</span><input type="number" name="maxModelTurns" defaultValue="300" min="10" max="2000" required /></label>
          <label><span>累计 Token 上限</span><input type="number" name="maxModelTokens" defaultValue="2000000" min="10000" max="50000000" step="10000" required /></label>
        </div>

        <div className="form-divider" />
        <div className="field-pair compact-fields">
          <label><span>复现实验种子（可选）</span><input name="seed" placeholder="留空则自动生成" maxLength={100} /></label>
          <div className="toggle-stack">
            <label><input type="checkbox" name="isPublic" defaultChecked /><span>在大厅公开</span></label>
            <span className="secure-note"><LockKeyhole size={13} /> 身份会在全部 API 配置完成后随机发放</span>
          </div>
        </div>
        {error && <p className="inline-error" role="alert">{error}</p>}
        <button className="create-submit" disabled={submitting}>
          {submitting ? <LoaderCircle className="spin" size={18} /> : <Sparkles size={18} />}
          {submitting ? "正在分配身份…" : "创建十二人牌局"}<ChevronRight size={18} />
        </button>
      </form>
    </div>
  );
}
