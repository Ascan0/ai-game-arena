"use client";

import { ArrowLeft, Bot, ChevronRight, LoaderCircle, LockKeyhole, Sparkles, Users } from "lucide-react";
import Link from "next/link";
import { FormEvent, useMemo, useState } from "react";

export function NewRoomForm() {
  const [humanCount, setHumanCount] = useState(1);
  const [llmCount, setLlmCount] = useState(4);
  const [provider, setProvider] = useState("openai");
  const [model, setModel] = useState("gpt-4.1-mini");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const botCount = useMemo(() => 12 - humanCount - llmCount, [humanCount, llmCount]);

  function clampLlm(nextHuman: number, nextLlm: number) {
    return Math.max(0, Math.min(12 - nextHuman, nextLlm));
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSubmitting(true);
    setError("");
    const form = new FormData(event.currentTarget);
    try {
      const response = await fetch("/api/rooms", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: form.get("name"),
          hostName: form.get("hostName"),
          humanCount,
          llmCount,
          isPublic: form.get("isPublic") === "on",
          autoStart: humanCount === 1 && form.get("autoStart") === "on",
          seed: form.get("seed") || undefined,
          model: llmCount > 0 ? { provider, model } : undefined,
        }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error ?? "创建失败");
      localStorage.setItem(`arena:${data.roomId}:host`, data.hostToken);
      localStorage.setItem(`arena:${data.roomId}:seat`, data.seatToken);
      localStorage.setItem(`arena:${data.roomId}:invites`, JSON.stringify(data.invites));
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
        <p>经典 12 人预女猎白。你只决定谁入座，规则裁决、身份隔离与回合推进由系统接管。</p>
        <div className="role-ledger">
          <div><span>狼</span><strong>狼人 × 4</strong><small>屠民或屠神</small></div>
          <div><span>神</span><strong>预女猎白</strong><small>四种特殊能力</small></div>
          <div><span>民</span><strong>村民 × 4</strong><small>以发言和投票取胜</small></div>
        </div>
      </section>

      <form className="config-form" onSubmit={submit}>
        <div className="form-section-title"><span>01</span><div><strong>牌局信息</strong><small>公开名称与房主显示名</small></div></div>
        <div className="field-pair">
          <label><span>牌局名称</span><input name="name" defaultValue="经典狼人杀实验场" maxLength={50} required /></label>
          <label><span>你的名字</span><input name="hostName" defaultValue="房主" maxLength={24} required /></label>
        </div>

        <div className="form-divider" />
        <div className="form-section-title"><span>02</span><div><strong>席位编成</strong><small>共 12 席，规则 Bot 会补足空位</small></div></div>
        <div className="seat-composer">
          <label className="count-control human-count">
            <span><Users size={17} /> 人类玩家</span>
            <div><button type="button" onClick={() => { const n = Math.max(1, humanCount - 1); setHumanCount(n); setLlmCount(clampLlm(n, llmCount)); }}>−</button><strong>{humanCount}</strong><button type="button" onClick={() => { const n = Math.min(12, humanCount + 1); setHumanCount(n); setLlmCount(clampLlm(n, llmCount)); }}>+</button></div>
          </label>
          <label className="count-control model-count">
            <span><Sparkles size={17} /> 大模型玩家</span>
            <div><button type="button" onClick={() => setLlmCount(Math.max(0, llmCount - 1))}>−</button><strong>{llmCount}</strong><button type="button" onClick={() => setLlmCount(Math.min(12 - humanCount, llmCount + 1))}>+</button></div>
          </label>
          <div className="count-control bot-count">
            <span><Bot size={17} /> 规则 Bot</span>
            <strong>{botCount}</strong>
          </div>
        </div>
        <div className="seat-bar" aria-label="席位分配">
          {Array.from({ length: 12 }, (_, index) => <i className={index < humanCount ? "human" : index < humanCount + llmCount ? "model" : "bot"} key={index} />)}
        </div>

        {llmCount > 0 && <div className="model-config">
          <label><span>模型协议</span><select value={provider} onChange={(event) => setProvider(event.target.value)}><option value="openai">OpenAI</option><option value="anthropic">Anthropic</option><option value="gemini">Google Gemini</option><option value="compatible">OpenAI 兼容接口</option></select></label>
          <label><span>模型名称</span><input value={model} onChange={(event) => setModel(event.target.value)} maxLength={100} /></label>
          <p><LockKeyhole size={14} /> API Key 只从服务器环境变量读取；未配置时自动降级到本地规则 Bot。</p>
        </div>}

        <div className="form-divider" />
        <div className="field-pair compact-fields">
          <label><span>复现实验种子（可选）</span><input name="seed" placeholder="留空则自动生成" maxLength={100} /></label>
          <div className="toggle-stack">
            <label><input type="checkbox" name="isPublic" defaultChecked /><span>在大厅公开</span></label>
            <label className={humanCount !== 1 ? "disabled" : ""}><input type="checkbox" name="autoStart" defaultChecked disabled={humanCount !== 1} /><span>创建后立即开始</span></label>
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
