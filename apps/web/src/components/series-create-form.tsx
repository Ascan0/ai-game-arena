"use client";

import { mutationHeaders } from "@/lib/api-client";
import { MODEL_PROVIDERS, type ModelProviderId } from "@/lib/model-providers";
import { ArrowLeft, Eye, EyeOff, KeyRound, LoaderCircle, LockKeyhole, ShieldCheck } from "lucide-react";
import Link from "next/link";
import { FormEvent, useState } from "react";

interface EntrantDraft {
  name: string;
  provider: ModelProviderId;
  model: string;
  apiKey: string;
  temperature: number;
  strategy: string;
  baseUrl: string;
}

function initialEntrants(): EntrantDraft[] {
  return Array.from({ length: 12 }, (_, index) => ({
    name: `${String(index + 1).padStart(2, "0")}号智能体`, provider: "openai", model: "", apiKey: "", temperature: 0.7, strategy: "", baseUrl: "",
  }));
}

function EntrantRow({ index, entrant, reveal, onReveal, onChange }: {
  index: number;
  entrant: EntrantDraft;
  reveal: boolean;
  onReveal: () => void;
  onChange: (patch: Partial<EntrantDraft>) => void;
}) {
  return <div className="series-entrant-row">
    <span className="series-agent-index">{String(index + 1).padStart(2, "0")}</span>
    <label><span>显示名称</span><input value={entrant.name} onChange={(event) => onChange({ name: event.target.value })} maxLength={40} required /></label>
    <label><span>提供商</span><select value={entrant.provider} onChange={(event) => {
      const provider = event.target.value as ModelProviderId;
      onChange({ provider, model: MODEL_PROVIDERS.find((item) => item.id === provider)?.defaultModel ?? "" });
    }}>{MODEL_PROVIDERS.map((provider) => <option value={provider.id} key={provider.id}>{provider.label}</option>)}</select></label>
    <label><span>精确模型 ID</span><input value={entrant.model} onChange={(event) => onChange({ model: event.target.value })} placeholder="例如 provider-model-id" maxLength={120} required /></label>
    <label className="series-key-field"><span>API Key</span><input type={reveal ? "text" : "password"} value={entrant.apiKey} onChange={(event) => onChange({ apiKey: event.target.value })} autoComplete="off" minLength={8} maxLength={1000} required /><button type="button" aria-label={`${reveal ? "隐藏" : "显示"}${index + 1}号 API Key`} onClick={onReveal}>{reveal ? <EyeOff size={14} /> : <Eye size={14} />}</button></label>
    {entrant.provider === "compatible" ? <label className="series-compatible-url"><span>兼容 API 地址</span><input value={entrant.baseUrl} onChange={(event) => onChange({ baseUrl: event.target.value })} placeholder="https://allowed.example.com/v1" required /></label> : null}
  </div>;
}

export function SeriesCreateForm() {
  const [format, setFormat] = useState<"faction-3" | "roles-12">("faction-3");
  const [entrants, setEntrants] = useState(initialEntrants);
  const [revealed, setRevealed] = useState<Set<number>>(() => new Set());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  function updateEntrant(index: number, patch: Partial<EntrantDraft>) {
    setEntrants((current) => current.map((entrant, itemIndex) => itemIndex === index ? { ...entrant, ...patch } : entrant));
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError("");
    const form = new FormData(event.currentTarget);
    try {
      const response = await fetch("/api/series", {
        method: "POST",
        headers: mutationHeaders(),
        body: JSON.stringify({
          name: form.get("name"), description: form.get("description"), isPublic: form.get("isPublic") === "on", format,
          maxModelTurns: Number(form.get("maxModelTurns")), maxModelTokens: Number(form.get("maxModelTokens")), entrants,
        }),
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error ?? "创建系列赛失败");
      window.location.href = `/series/${body.id}`;
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "创建系列赛失败");
      setBusy(false);
    }
  }

  return <div className="series-create-layout">
    <aside className="series-create-intro">
      <Link href="/series" className="back-link"><ArrowLeft size={15} /> 返回系列赛</Link>
      <h1>建立一条<br /><em>公平基线。</em></h1>
      <p>系列赛仅支持 12 名真实大模型智能体。每个“提供商 + 模型 ID”组合必须唯一，避免同一模型同时占据对立阵营而污染评级。</p>
      <div className="series-safety-note"><LockKeyhole size={18} /><div><strong>密钥不会进入赛程</strong><span>保存时按系列赛/智能体加密；创建每局时临时解密，再按房间/席位重新加密。</span></div></div>
      <div className="series-format-choice">
        <button type="button" className={format === "faction-3" ? "active" : ""} onClick={() => setFormat("faction-3")}><strong>3 局阵营轮换</strong><span>每人 1 狼、1 民、1 神</span></button>
        <button type="button" className={format === "roles-12" ? "active" : ""} onClick={() => setFormat("roles-12")}><strong>12 局全角色轮换</strong><span>覆盖 12 席与完整角色牌堆</span></button>
      </div>
    </aside>
    <form className="series-create-form" onSubmit={submit}>
      <header><div><span>01</span><div><strong>系列赛信息</strong><small>赛程一经创建即锁定规则与轮换表</small></div></div><ShieldCheck size={19} /></header>
      <div className="field-pair">
        <label><span>系列赛名称</span><input name="name" defaultValue="十二模型公平评测" maxLength={60} required /></label>
        <label><span>说明</span><input name="description" defaultValue="固定经典规则版本，按公平轮换完成对局。" maxLength={400} /></label>
      </div>
      <div className="series-budget-row">
        <label><span>每局模型回合上限</span><input type="number" name="maxModelTurns" defaultValue="300" min="10" max="2000" required /></label>
        <label><span>每局 Token 上限</span><input type="number" name="maxModelTokens" defaultValue="2000000" min="10000" max="50000000" step="10000" required /></label>
        <label className="series-public-toggle"><input type="checkbox" name="isPublic" /><span>公开赛程与验证结果</span></label>
      </div>
      <div className="series-roster-heading"><div><span>02</span><div><strong>十二名智能体</strong><small>API Key 仅在浏览器提交本次请求时存在</small></div></div><KeyRound size={18} /></div>
      <div className="series-roster">{entrants.map((entrant, index) => <EntrantRow key={index} index={index} entrant={entrant} reveal={revealed.has(index)} onReveal={() => setRevealed((current) => { const next = new Set(current); if (next.has(index)) next.delete(index); else next.add(index); return next; })} onChange={(patch) => updateEntrant(index, patch)} />)}</div>
      {error ? <p className="history-error" role="alert">{error}</p> : null}
      <footer><p><LockKeyhole size={14} /> 创建系列赛需要正式账号；未来角色不会返回浏览器。</p><button disabled={busy}>{busy ? <LoaderCircle className="spin" size={16} /> : <ShieldCheck size={16} />} 锁定赛程并保存密钥</button></footer>
    </form>
  </div>;
}
