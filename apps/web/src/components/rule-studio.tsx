"use client";

import { mutationHeaders } from "@/lib/api-client";
import type { RulePackageResponse } from "@/server/rules/types";
import type {
  Role,
  RuleSimulationReport,
  RuleValidationReport,
  WerewolfRulePackConfig,
} from "@ai-arena/game-core";
import {
  ArrowLeft,
  Check,
  ChevronRight,
  CircleAlert,
  FlaskConical,
  History,
  LoaderCircle,
  LockKeyhole,
  Save,
  ShieldCheck,
  Upload,
} from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";

interface Inspection {
  validation: RuleValidationReport;
  simulation: RuleSimulationReport | null;
}

interface RuleStudioProps {
  initialConfig: WerewolfRulePackConfig;
  initialInspection: Inspection;
  initialRuleId?: string;
  initialVersion?: number;
}

const ROLE_ROWS: Array<{ role: Role; label: string; camp: string }> = [
  { role: "wolf", label: "狼人", camp: "狼队" },
  { role: "villager", label: "村民", camp: "好人" },
  { role: "seer", label: "预言家", camp: "神职" },
  { role: "witch", label: "女巫", camp: "神职" },
  { role: "hunter", label: "猎人", camp: "神职" },
  { role: "fool", label: "白痴", camp: "神职" },
];

function RuleLibrary({
  rules,
  activeId,
  onClassic,
  onSelect,
}: {
  rules: RulePackageResponse[];
  activeId?: string;
  onClassic: () => void;
  onSelect: (rule: RulePackageResponse) => void;
}) {
  return (
    <aside className="rule-library" aria-label="规则模板与草案">
      <Link href="/rooms/new" className="back-link"><ArrowLeft size={14} /> 返回创建牌局</Link>
      <div className="rule-rail-heading"><span>01</span><div><strong>规则模板</strong><small>受限基础包与我的草案</small></div></div>
      <button className={!activeId ? "rule-template active" : "rule-template"} onClick={onClassic}>
        <span>经典预女猎白</span><small>12 席 · 4 狼 · 预女猎白</small><ChevronRight size={14} />
      </button>
      <div className="rule-saved-heading"><History size={14} /><span>我的版本草案</span></div>
      <div className="rule-saved-list">
        {rules.length === 0 ? <p>保存首个草案后会显示在这里。</p> : rules.map((rule) => (
          <button className={activeId === rule.id ? "active" : ""} key={rule.id} onClick={() => onSelect(rule)}>
            <strong>{rule.name}</strong>
            <small>{rule.id} · v{rule.latestVersion}{rule.publishedVersion ? ` · 已发布 v${rule.publishedVersion}` : ""}</small>
          </button>
        ))}
      </div>
      <p className="rule-sandbox-note"><LockKeyhole size={13} /> 规则包只包含白名单字段，不执行脚本、表达式或模型生成代码。</p>
    </aside>
  );
}

function ValidationInspector({ inspection, dirty }: { inspection: Inspection | null; dirty: boolean }) {
  const passed = Boolean(inspection?.validation.valid && inspection.simulation?.failed === 0);
  return (
    <aside className="rule-inspector" aria-label="校验与仿真">
      <div className="rule-rail-heading"><span>03</span><div><strong>校验与仿真</strong><small>静态检查 + 8 局沙盒</small></div></div>
      <div className={passed && !dirty ? "validation-verdict passed" : "validation-verdict"}>
        {passed && !dirty ? <ShieldCheck size={25} /> : <CircleAlert size={25} />}
        <div><strong>{dirty ? "等待重新校验" : passed ? "规则可以执行" : "规则尚未通过"}</strong><small>{dirty ? "参数已发生变化" : passed ? "全部结构检查和沙盒对局通过" : "请根据下方提示修正"}</small></div>
      </div>
      <div className="validation-checks">
        {(inspection?.validation.checks ?? []).map((check) => (
          <div key={check.id} className={check.passed ? "passed" : "failed"}>
            <span>{check.passed ? <Check size={13} /> : <CircleAlert size={13} />}</span>
            <div><strong>{check.label}</strong><small>{check.detail}</small></div>
          </div>
        ))}
      </div>
      {inspection?.validation.issues.length ? (
        <div className="rule-issues">{inspection.validation.issues.map((issue) => <p key={`${issue.code}:${issue.path}`}>{issue.message}</p>)}</div>
      ) : null}
      <dl className="simulation-ledger">
        <div><dt>仿真局数</dt><dd>{inspection?.simulation?.runs ?? "—"}</dd></div>
        <div><dt>正常完局</dt><dd>{inspection?.simulation?.completed ?? "—"}</dd></div>
        <div><dt>失败 / 死锁</dt><dd>{inspection?.simulation?.failed ?? "—"}</dd></div>
        <div><dt>动作硬上限</dt><dd>{inspection?.simulation?.maxActions?.toLocaleString() ?? "—"}</dd></div>
      </dl>
    </aside>
  );
}

export function RuleStudio({ initialConfig, initialInspection, initialRuleId, initialVersion }: RuleStudioProps) {
  const [config, setConfig] = useState(initialConfig);
  const [inspection, setInspection] = useState<Inspection | null>(initialInspection);
  const [name, setName] = useState("经典预女猎白变体");
  const [description, setDescription] = useState("在经典十二人牌堆上调整对局上限、平票与自救规则。");
  const [current, setCurrent] = useState<RulePackageResponse | null>(null);
  const [drafts, setDrafts] = useState<RulePackageResponse[]>([]);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState<"validate" | "save" | "publish" | "create" | null>(null);
  const [error, setError] = useState("");

  function loadRule(rule: RulePackageResponse) {
    setCurrent(rule);
    setName(rule.name);
    setDescription(rule.description);
    setConfig(rule.config);
    setInspection({ validation: rule.validation, simulation: rule.simulation });
    setDirty(false);
    setError("");
  }

  useEffect(() => {
    let active = true;
    const listPromise = fetch("/api/rules?scope=mine", { cache: "no-store" }).then((response) => response.json());
    const selectedPromise = initialRuleId
      ? fetch(`/api/rules/${initialRuleId}${initialVersion ? `?version=${initialVersion}` : ""}`, { cache: "no-store" }).then(async (response) => {
        const data = await response.json();
        if (!response.ok) throw new Error(data.error ?? "规则草案读取失败");
        return data as RulePackageResponse;
      })
      : Promise.resolve(null);
    Promise.all([listPromise, selectedPromise])
      .then(([list, selected]) => {
        if (!active) return;
        setDrafts(list.rules ?? []);
        if (selected) loadRule(selected);
      })
      .catch((cause) => { if (active) setError(cause instanceof Error ? cause.message : "规则草案读取失败"); });
    return () => { active = false; };
  }, [initialRuleId, initialVersion]);

  function resetClassic() {
    setCurrent(null);
    setConfig(structuredClone(initialConfig));
    setName("经典预女猎白变体");
    setDescription("在经典十二人牌堆上调整对局上限、平票与自救规则。");
    setInspection(initialInspection);
    setDirty(false);
    setError("");
    window.history.replaceState(null, "", "/rules/new");
  }

  function updateRules<Key extends keyof WerewolfRulePackConfig["rules"]>(key: Key, value: WerewolfRulePackConfig["rules"][Key]) {
    setConfig((previous) => ({ ...previous, rules: { ...previous.rules, [key]: value } }));
    setDirty(true);
    setInspection(null);
  }

  async function validate(): Promise<Inspection | null> {
    setBusy("validate");
    setError("");
    try {
      const response = await fetch("/api/rules/validate", {
        method: "POST",
        headers: mutationHeaders(),
        body: JSON.stringify({ config }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error ?? "校验失败");
      setInspection(data);
      setDirty(false);
      return data;
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "校验失败");
      return null;
    } finally {
      setBusy(null);
    }
  }

  async function save(mode: "save" | "create" = "save"): Promise<RulePackageResponse | null> {
    setBusy(mode);
    setError("");
    try {
      const response = await fetch("/api/rules", {
        method: "POST",
        headers: mutationHeaders(),
        body: JSON.stringify({
          id: current?.id,
          expectedVersion: current?.latestVersion,
          name,
          description,
          config,
        }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error ?? "保存失败");
      const saved = data as RulePackageResponse;
      loadRule(saved);
      setDrafts((previous) => [saved, ...previous.filter((item) => item.id !== saved.id)]);
      window.history.replaceState(null, "", `/rules/new?ruleId=${saved.id}&version=${saved.version}`);
      return saved;
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "保存失败");
      return null;
    } finally {
      setBusy(null);
    }
  }

  async function publish() {
    if (!current) return;
    setBusy("publish");
    setError("");
    try {
      const response = await fetch(`/api/rules/${current.id}/publish`, {
        method: "POST",
        headers: mutationHeaders(),
        body: JSON.stringify({ version: current.version }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error ?? "发布失败");
      loadRule(data);
      setDrafts((previous) => [data, ...previous.filter((item) => item.id !== data.id)]);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "发布失败");
    } finally {
      setBusy(null);
    }
  }

  async function createRoom() {
    const selected = !current || dirty ? await save("create") : current;
    if (selected) window.location.href = `/rooms/new?ruleId=${selected.id}&version=${selected.version}`;
  }

  const isBusy = busy !== null;
  return (
    <div className="rules-workbench">
      <RuleLibrary rules={drafts} activeId={current?.id} onClassic={resetClassic} onSelect={loadRule} />
      <section className="rule-editor">
        <div className="rule-editor-heading">
          <div><span>02</span><div><strong>自定义规则</strong><small>{current ? `${current.id} · draft v${current.version}` : "未保存草案 · 基于经典预女猎白"}</small></div></div>
          {current?.publishedVersion ? <span className="published-note"><Upload size={13} /> 已发布 v{current.publishedVersion}</span> : null}
        </div>
        <div className="rule-meta-fields">
          <label><span>规则名称</span><input value={name} maxLength={60} onChange={(event) => { setName(event.target.value); setDirty(true); }} /></label>
          <label><span>规则说明</span><textarea value={description} maxLength={400} onChange={(event) => { setDescription(event.target.value); setDirty(true); }} /></label>
        </div>
        <div className="rule-section-heading"><div><strong>角色牌堆</strong><small>首版基础包锁定角色数量，避免能力与阶段图失配</small></div><span>总计 12 席</span></div>
        <div className="role-config-table">
          <div className="role-config-row role-config-head"><span>身份</span><span>阵营</span><span>数量</span><span>编辑状态</span></div>
          {ROLE_ROWS.map((row) => <div className="role-config-row" key={row.role}><strong>{row.label}</strong><span>{row.camp}</span><b>{config.roles[row.role]}</b><small><LockKeyhole size={11} /> 基础包锁定</small></div>)}
        </div>
        <div className="rule-section-heading"><div><strong>流程参数</strong><small>所有字段由规则引擎读取，不进入模型自由判断</small></div></div>
        <div className="rule-parameter-grid">
          <label><span>最大天数</span><input type="number" min={1} max={30} value={config.rules.maxDays} onChange={(event) => updateRules("maxDays", Number(event.target.value))} /><small>到达上限后强制平局</small></label>
          <label><span>女巫自救</span><select value={config.rules.witchSelfSave} onChange={(event) => updateRules("witchSelfSave", event.target.value as WerewolfRulePackConfig["rules"]["witchSelfSave"])}><option value="first-night">仅首夜</option><option value="always">始终允许</option><option value="never">不允许</option></select><small>只影响解药对自己的使用</small></label>
          <label><span>狼人平票</span><select value={config.rules.wolfTieMeansNoKill ? "none" : "first"} onChange={(event) => updateRules("wolfTieMeansNoKill", event.target.value === "none")}><option value="none">无人出局</option><option value="first">使用确定性裁定</option></select><small>夜间同票时的结果</small></label>
          <label><span>放逐复投平票</span><select value={config.rules.exileTieMeansNoExile ? "none" : "seed"} onChange={(event) => updateRules("exileTieMeansNoExile", event.target.value === "none")}><option value="none">无人出局</option><option value="seed">按种子确定性裁定</option></select><small>首轮同票固定进入 PK</small></label>
          <label className="rule-toggle"><span>狼人自爆</span><button type="button" className={config.rules.allowWolfSelfDestruct ? "on" : ""} onClick={() => updateRules("allowWolfSelfDestruct", !config.rules.allowWolfSelfDestruct)}><i />{config.rules.allowWolfSelfDestruct ? "允许" : "禁用"}</button><small>仅存活狼人可在发言时自爆</small></label>
        </div>
        {error ? <p className="inline-error rule-error" role="alert">{error}</p> : null}
        <div className="rule-actions">
          <button className="quiet" disabled={isBusy} onClick={() => void validate()}>{busy === "validate" ? <LoaderCircle className="spin" size={15} /> : <FlaskConical size={15} />} 校验并仿真</button>
          <button className="quiet" disabled={isBusy || !current} onClick={() => void publish()}>{busy === "publish" ? <LoaderCircle className="spin" size={15} /> : <Upload size={15} />} 发布此版本</button>
          <button className="save" disabled={isBusy} onClick={() => void save()}>{busy === "save" ? <LoaderCircle className="spin" size={15} /> : <Save size={15} />} 保存为新版本</button>
          <button className="create" disabled={isBusy} onClick={() => void createRoom()}>{busy === "create" ? <LoaderCircle className="spin" size={15} /> : <ShieldCheck size={15} />} 用此规则创建房间<ChevronRight size={15} /></button>
        </div>
      </section>
      <ValidationInspector inspection={inspection} dirty={dirty} />
    </div>
  );
}
