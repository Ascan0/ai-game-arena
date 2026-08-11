"use client";

import { mutationHeaders } from "@/lib/api-client";
import type { RulePackageResponse } from "@/server/rules/types";
import type {
  GenericGameCategory,
  GenericRulePackConfig,
  Role,
  RulePackConfig,
  RuleSimulationReport,
  RuleValidationReport,
  WerewolfRulePackConfig,
} from "@ai-arena/game-core";
import { genericRulePackConfig } from "@ai-arena/game-core";
import {
  ArrowLeft,
  BadgeDollarSign,
  Check,
  ChevronRight,
  CircleAlert,
  FlaskConical,
  Gavel,
  Grid3X3,
  Handshake,
  History,
  Layers3,
  LoaderCircle,
  LockKeyhole,
  Save,
  Shapes,
  Sparkles,
  ShieldCheck,
  Upload,
  Users,
} from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { StatusNotice } from "./ui/primitives";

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

type AuthoringCategory = "social-deduction" | GenericGameCategory;

const CATEGORY_OPTIONS: Array<{
  id: AuthoringCategory;
  label: string;
  detail: string;
  example: string;
  icon: typeof Users;
}> = [
  { id: "social-deduction", label: "社交推理", detail: "狼人杀与阵营推理", example: "设计一个 10 人快节奏阵营推理玩法：3 个隐藏对手，最多 7 天结束。", icon: Users },
  { id: "economic-market", label: "经济市场", detail: "交易、定价与资产竞争", example: "设计一个 6 人虚拟商品市场。玩家拥有不同初始资产，可限价买卖，20 轮后按净资产排名。", icon: BadgeDollarSign },
  { id: "board-strategy", label: "棋盘策略", detail: "象棋、围棋与区域控制", example: "设计一个双人棋盘领地博弈，明确棋盘、合法落子、禁手、终局与计分规则。", icon: Grid3X3 },
  { id: "negotiation", label: "谈判联盟", detail: "协商、承诺与联盟背叛", example: "设计一个 5 人外交谈判游戏，每轮公开提案、私下选择支持，联盟可变化但裁判只结算合法协议。", icon: Handshake },
  { id: "auction-resource", label: "拍卖资源", detail: "竞价、预算与组合收益", example: "设计一个 4 人多轮密封拍卖，每人预算有限，拍品组合会影响最终得分。", icon: Gavel },
  { id: "card-strategy", label: "卡牌策略", detail: "手牌、构筑与行动顺序", example: "设计一个 3 人资源卡牌竞技，每轮抽牌并选择一项合法行动，先完成三个目标者获胜。", icon: Layers3 },
  { id: "custom", label: "其他竞技", detail: "自定义状态机蓝图", example: "描述一个原创竞技玩法，明确人数、初始状态、回合、合法动作、信息边界和胜利条件。", icon: Shapes },
];

const CATEGORY_LABELS = Object.fromEntries(CATEGORY_OPTIONS.map((item) => [item.id, item.label])) as Record<AuthoringCategory, string>;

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
      <Link href="/rules" className="back-link"><Upload size={14} /> 浏览创意大厅</Link>
      <div className="rule-rail-heading"><span>01</span><div><strong>玩法入口</strong><small>通用蓝图与我的草案</small></div></div>
      <button className={!activeId ? "rule-template active" : "rule-template"} onClick={onClassic}>
        <span>新建玩法</span><small>推理、市场、棋盘、谈判等类型</small><ChevronRight size={14} />
      </button>
      <div className="rule-saved-heading"><History size={14} /><span>我的版本草案</span></div>
      <div className="rule-saved-list">
        {rules.length === 0 ? <p>保存首个草案后会显示在这里。</p> : rules.map((rule) => (
          <button className={activeId === rule.id ? "active" : ""} key={rule.id} onClick={() => onSelect(rule)}>
            <strong>{rule.name}</strong>
            <small>{rule.config.base === "generic-strategy" ? CATEGORY_LABELS[rule.config.category] : "社交推理"} · {rule.id} · v{rule.latestVersion}{rule.publishedVersion ? ` · 已发布 v${rule.publishedVersion}` : ""}</small>
          </button>
        ))}
      </div>
      <p className="rule-sandbox-note"><LockKeyhole size={13} /> 平台模型只生成白名单配置与提示词，不执行脚本、表达式或模型生成代码。</p>
    </aside>
  );
}

function ValidationInspector({ inspection, dirty }: { inspection: Inspection | null; dirty: boolean }) {
  const passed = Boolean(inspection?.validation.valid && inspection.simulation?.failed === 0);
  const structural = inspection?.simulation?.mode === "structural";
  return (
    <aside className="rule-inspector" aria-label="校验与仿真">
      <div className="rule-rail-heading"><span>03</span><div><strong>校验与仿真</strong><small>{structural ? "结构检查 · 引擎待适配" : "静态检查 + 8 局沙盒"}</small></div></div>
      <div className={passed && !dirty ? "validation-verdict passed" : "validation-verdict"}>
        {passed && !dirty ? <ShieldCheck size={25} /> : <CircleAlert size={25} />}
        <div><strong>{dirty ? "等待重新校验" : passed ? structural ? "蓝图可以保存" : "规则可以执行" : "规则尚未通过"}</strong><small>{dirty ? "参数已发生变化" : passed ? structural ? "信息边界和规则结构检查通过" : "全部结构检查和沙盒对局通过" : "请根据下方提示修正"}</small></div>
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
        <div><dt>{structural ? "校验模式" : "仿真局数"}</dt><dd>{structural ? "蓝图" : inspection?.simulation?.runs ?? "—"}</dd></div>
        <div><dt>{structural ? "裁判引擎" : "正常完局"}</dt><dd>{structural ? "待适配" : inspection?.simulation?.completed ?? "—"}</dd></div>
        <div><dt>失败 / 死锁</dt><dd>{inspection?.simulation?.failed ?? "—"}</dd></div>
        <div><dt>动作硬上限</dt><dd>{inspection?.simulation?.maxActions?.toLocaleString() ?? "—"}</dd></div>
      </dl>
      {inspection?.simulation?.note ? <p className="rule-sandbox-note"><LockKeyhole size={13} /> {inspection.simulation.note}</p> : null}
    </aside>
  );
}

export function RuleStudio({ initialConfig, initialInspection, initialRuleId, initialVersion }: RuleStudioProps) {
  const [config, setConfig] = useState<RulePackConfig>(initialConfig);
  const [inspection, setInspection] = useState<Inspection | null>(initialInspection);
  const [name, setName] = useState("经典预女猎白变体");
  const [description, setDescription] = useState("在经典十二人牌堆上调整对局上限、平票与自救规则。");
  const [naturalDescription, setNaturalDescription] = useState("设计一个 10 人快节奏玩法：3 狼、3 民、预言家、女巫、猎人、白痴。发言要更重视前后矛盾，最多 7 天结束。");
  const [compiledChanges, setCompiledChanges] = useState<string[]>([]);
  const [current, setCurrent] = useState<RulePackageResponse | null>(null);
  const [drafts, setDrafts] = useState<RulePackageResponse[]>([]);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState<"compile" | "validate" | "save" | "publish" | "create" | null>(null);
  const [error, setError] = useState("");

  function loadRule(rule: RulePackageResponse) {
    setCurrent(rule.owned ? rule : null);
    setName(rule.owned ? rule.name : `${rule.name} · 改编`);
    setDescription(rule.description);
    setConfig(rule.config);
    setInspection({ validation: rule.validation, simulation: rule.simulation });
    setDirty(!rule.owned);
    setCompiledChanges(rule.owned ? [] : ["已从创意大厅载入；保存时会创建属于你的独立副本"]);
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
    setCompiledChanges([]);
    setDirty(false);
    setError("");
    window.history.replaceState(null, "", "/rules/new");
  }

  function selectCategory(category: AuthoringCategory) {
    setCurrent(null);
    if (category === "social-deduction") {
      setConfig(structuredClone(initialConfig));
      setName("经典预女猎白变体");
      setDescription("在经典十二人牌堆上调整对局上限、平票与自救规则。");
      setInspection(initialInspection);
    } else {
      const count = category === "board-strategy" ? 2 : category === "economic-market" ? 6 : 4;
      setConfig(genericRulePackConfig(category, count));
      setName(`${CATEGORY_LABELS[category]}新玩法`);
      setDescription("由自然语言生成的通用博弈规则蓝图。");
      setInspection(null);
    }
    setNaturalDescription(CATEGORY_OPTIONS.find((item) => item.id === category)?.example ?? "");
    setCompiledChanges([]);
    setDirty(category !== "social-deduction");
    setError("");
    window.history.replaceState(null, "", "/rules/new");
  }

  function updateRules<Key extends keyof WerewolfRulePackConfig["rules"]>(key: Key, value: WerewolfRulePackConfig["rules"][Key]) {
    setConfig((previous) => previous.base === "generic-strategy" ? previous : ({ ...previous, rules: { ...previous.rules, [key]: value } }));
    setDirty(true);
    setInspection(null);
  }

  function updateRole(role: Role, count: number) {
    setConfig((previous) => previous.base === "generic-strategy" ? previous : ({
        ...previous,
        base: "werewolf-flex",
        roles: { ...previous.roles, [role]: Math.max(0, Math.min(18, Math.trunc(count) || 0)) },
      }));
    setDirty(true);
    setInspection(null);
  }

  function updatePlayerCount(count: number) {
    setConfig((previous) => {
      if (previous.base === "generic-strategy") {
        const playerCount = ["go-v1", "xiangqi-v1"].includes(previous.blueprint.adapter) ? 2 : Math.max(2, Math.min(32, Math.trunc(count) || 2));
        return { ...previous, playerCount };
      }
      const playerCount = Math.max(6, Math.min(18, Math.trunc(count) || 6));
      const otherRoles = previous.roles.wolf + previous.roles.seer + previous.roles.witch + previous.roles.hunter + previous.roles.fool;
      return { ...previous, base: "werewolf-flex", playerCount, roles: { ...previous.roles, villager: Math.max(0, playerCount - otherRoles) } };
    });
    setDirty(true);
    setInspection(null);
  }

  function updateGenericBlueprint<Key extends keyof GenericRulePackConfig["blueprint"]>(key: Key, value: GenericRulePackConfig["blueprint"][Key]) {
    setConfig((previous) => previous.base !== "generic-strategy" ? previous : ({ ...previous, blueprint: { ...previous.blueprint, [key]: value } }));
    setDirty(true);
    setInspection(null);
  }

  function updateGenericPrompts<Key extends keyof GenericRulePackConfig["prompts"]>(key: Key, value: GenericRulePackConfig["prompts"][Key]) {
    setConfig((previous) => previous.base !== "generic-strategy" ? previous : ({ ...previous, prompts: { ...previous.prompts, [key]: value } }));
    setDirty(true);
    setInspection(null);
  }

  async function compileNaturalRule() {
    setBusy("compile");
    setError("");
    try {
      const response = await fetch("/api/rules/compile", {
        method: "POST",
        headers: mutationHeaders(),
        body: JSON.stringify({
          description: naturalDescription,
          playerCount: config.playerCount,
          category: config.base === "generic-strategy" ? config.category : "social-deduction",
          currentConfig: config,
        }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error ?? "玩法生成失败");
      if (current && current.base !== data.config.base) setCurrent(null);
      setName(data.name);
      setDescription(data.description);
      setConfig(data.config);
      setCompiledChanges(data.changes ?? []);
      setInspection(null);
      setDirty(true);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "玩法生成失败");
    } finally {
      setBusy(null);
    }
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
    if (config.base === "generic-strategy" && config.engineStatus !== "ready") {
      setError("该玩法尚未接入可执行的裁判适配器。");
      return;
    }
    const selected = !current || dirty ? await save("create") : current;
    if (selected) window.location.href = `/rooms/new?ruleId=${selected.id}&version=${selected.version}`;
  }

  const isBusy = busy !== null;
  const activeCategory: AuthoringCategory = config.base === "generic-strategy" ? config.category : "social-deduction";
  return (
    <div className="rules-workbench">
      <RuleLibrary rules={drafts} activeId={current?.id} onClassic={resetClassic} onSelect={loadRule} />
      <section className="rule-editor">
        <div className="rule-editor-heading">
          <div><span>02</span><div><strong>自定义规则</strong><small>{current ? `${current.id} · draft v${current.version}` : `未保存草案 · ${CATEGORY_LABELS[activeCategory]}`}</small></div></div>
          {current?.publishedVersion ? <span className="published-note"><Upload size={13} /> 已发布 v{current.publishedVersion}</span> : null}
        </div>
        <div className="rule-category-section">
          <div className="rule-section-heading"><div><strong>选择博弈类型</strong><small>先确定裁判模型与信息结构，再由平台 AI 编译玩法蓝图</small></div><span>7 类</span></div>
          <div className="rule-category-grid">
            {CATEGORY_OPTIONS.map((item) => {
              const Icon = item.icon;
              return <button type="button" className={activeCategory === item.id ? "active" : ""} key={item.id} onClick={() => selectCategory(item.id)}>
                <Icon size={16} /><span><strong>{item.label}</strong><small>{item.detail}</small></span>
              </button>;
            })}
          </div>
        </div>
        <div className="rule-ai-author">
          <div className="rule-section-heading"><div><strong><Sparkles size={16} /> 用自然语言设计玩法</strong><small>由平台大模型编译，不需要填写玩家 API Key</small></div><span>受限 JSON</span></div>
          <div className="rule-ai-grid">
            <label><span><Users size={14} /> 入局人数</span><input type="number" min={config.base === "generic-strategy" ? 2 : 6} max={config.base === "generic-strategy" ? 32 : 18} value={config.playerCount} onChange={(event) => updatePlayerCount(Number(event.target.value))} /><small>{config.base === "generic-strategy" ? "通用蓝图支持 2–32 人" : "狼人杀引擎支持 6–18 人"}</small></label>
            <label className="rule-ai-description"><span>描述你想要的玩法、节奏和智能体策略</span><textarea value={naturalDescription} maxLength={2000} onChange={(event) => setNaturalDescription(event.target.value)} /></label>
            <button type="button" disabled={isBusy || naturalDescription.trim().length < 10} onClick={() => void compileNaturalRule()}>{busy === "compile" ? <LoaderCircle className="spin" size={16} /> : <Sparkles size={16} />} AI 生成规则</button>
          </div>
          {compiledChanges.length > 0 ? <ul className="rule-ai-changes">{compiledChanges.map((change) => <li key={change}>{change}</li>)}</ul> : null}
        </div>
        <div className="rule-meta-fields">
          <label><span>规则名称</span><input value={name} maxLength={60} onChange={(event) => { setName(event.target.value); setDirty(true); }} /></label>
          <label><span>规则说明</span><textarea value={description} maxLength={400} onChange={(event) => { setDescription(event.target.value); setDirty(true); }} /></label>
        </div>
        {config.base === "generic-strategy" ? <>
          <div className="rule-section-heading"><div><strong>通用博弈蓝图</strong><small>声明式描述状态、回合和合法动作，不执行模型生成代码</small></div><span>DESIGN BLUEPRINT</span></div>
          <div className="rule-parameter-grid generic-blueprint-grid">
            <label><span>确定性裁判</span><select value={config.blueprint.adapter} onChange={(event) => {
              const adapter = event.target.value as GenericRulePackConfig["blueprint"]["adapter"];
              updateGenericBlueprint("adapter", adapter);
              if (["go-v1", "xiangqi-v1"].includes(adapter)) updatePlayerCount(2);
            }}>{config.category === "economic-market" ? <option value="market-v1">经济市场</option> : config.category === "board-strategy" ? <><option value="go-v1">9 路围棋</option><option value="xiangqi-v1">中国象棋</option></> : <option value="strategy-v1">通用策略计分</option>}</select><small>裁判负责状态、合法动作与终局结算</small></label>
            <label><span>回合模式</span><select value={config.blueprint.turnMode} onChange={(event) => updateGenericBlueprint("turnMode", event.target.value as GenericRulePackConfig["blueprint"]["turnMode"])}><option value="turn-based">顺序回合</option><option value="simultaneous" disabled={["go-v1", "xiangqi-v1"].includes(config.blueprint.adapter)}>同时行动</option><option value="round-based" disabled={["go-v1", "xiangqi-v1"].includes(config.blueprint.adapter)}>分阶段轮次</option></select><small>同时行动会隐藏提交并按席位顺序结算；棋类固定交替行动</small></label>
            <label><span>最大轮数</span><input type="number" min={1} max={500} value={config.blueprint.limits.maxRounds} onChange={(event) => updateGenericBlueprint("limits", { ...config.blueprint.limits, maxRounds: Number(event.target.value) })} /><small>到达上限后进入计分或平局裁定</small></label>
            <label><span>每回合动作上限</span><input type="number" min={1} max={20} disabled={["go-v1", "xiangqi-v1"].includes(config.blueprint.adapter)} value={config.blueprint.limits.maxActionsPerTurn} onChange={(event) => updateGenericBlueprint("limits", { ...config.blueprint.limits, maxActionsPerTurn: Number(event.target.value) })} /><small>达到上限自动交出回合，也可提前结束</small></label>
            <label><span>行动时限（秒）</span><input type="number" min={10} max={600} value={config.blueprint.limits.actionTimeoutSeconds} onChange={(event) => updateGenericBlueprint("limits", { ...config.blueprint.limits, actionTimeoutSeconds: Number(event.target.value) })} /><small>持久化 Worker 到期提交可重放的超时裁决</small></label>
          </div>
          <div className="rule-prompt-preview generic-blueprint-fields">
            <label><span>初始状态</span><textarea value={config.blueprint.setup} onChange={(event) => updateGenericBlueprint("setup", event.target.value)} /></label>
            <label><span>回合结构（每行一项）</span><textarea value={config.blueprint.turnStructure.join("\n")} onChange={(event) => updateGenericBlueprint("turnStructure", event.target.value.split("\n").map((value) => value.trim()).filter(Boolean))} /></label>
            <label><span>公开状态（每行一项）</span><textarea value={config.blueprint.publicState.join("\n")} onChange={(event) => updateGenericBlueprint("publicState", event.target.value.split("\n").map((value) => value.trim()).filter(Boolean))} /></label>
            <label><span>私有状态（每行一项；没有时填写“无”）</span><textarea value={config.blueprint.privateState.join("\n")} onChange={(event) => updateGenericBlueprint("privateState", event.target.value.split("\n").map((value) => value.trim()).filter(Boolean))} /></label>
            <label><span>合法动作（每行一项）</span><textarea value={config.blueprint.legalActions.join("\n")} onChange={(event) => updateGenericBlueprint("legalActions", event.target.value.split("\n").map((value) => value.trim()).filter(Boolean))} /></label>
            <label><span>胜利条件（每行一项）</span><textarea value={config.blueprint.victoryConditions.join("\n")} onChange={(event) => updateGenericBlueprint("victoryConditions", event.target.value.split("\n").map((value) => value.trim()).filter(Boolean))} /></label>
            <label><span>平局与同分规则（每行一项）</span><textarea value={config.blueprint.tieBreakers.join("\n")} onChange={(event) => updateGenericBlueprint("tieBreakers", event.target.value.split("\n").map((value) => value.trim()).filter(Boolean))} /></label>
          </div>
          <div className="rule-prompt-preview">
            <div className="rule-section-heading"><div><strong>智能体玩法提示</strong><small>只影响观察与策略，不能修改合法动作或读取其他玩家私有状态</small></div></div>
            <label><span>公开玩法摘要</span><textarea value={config.prompts.publicSummary} onChange={(event) => updateGenericPrompts("publicSummary", event.target.value)} /></label>
            <label><span>最终胜利目标</span><textarea value={config.prompts.agentObjective} onChange={(event) => updateGenericPrompts("agentObjective", event.target.value)} /></label>
            <label><span>信息观察指引</span><textarea value={config.prompts.observationGuidance} onChange={(event) => updateGenericPrompts("observationGuidance", event.target.value)} /></label>
            <label><span>决策指引</span><textarea value={config.prompts.decisionGuidance} onChange={(event) => updateGenericPrompts("decisionGuidance", event.target.value)} /></label>
          </div>
          <p className="generic-engine-notice"><ShieldCheck size={14} /> 已接入确定性裁判：大模型只能从合法动作白名单中决策，状态、信息边界与胜负均由服务器结算。</p>
        </> : <>
          <div className="rule-section-heading"><div><strong>角色牌堆</strong><small>可调整数量；特殊角色当前各最多 1 名</small></div><span>总计 {Object.values(config.roles).reduce((sum, count) => sum + count, 0)} / {config.playerCount} 席</span></div>
          <div className="role-config-table">
            <div className="role-config-row role-config-head"><span>身份</span><span>阵营</span><span>数量</span><span>编辑状态</span></div>
            {ROLE_ROWS.map((row) => <div className="role-config-row" key={row.role}><strong>{row.label}</strong><span>{row.camp}</span><input aria-label={`${row.label}数量`} type="number" min={row.role === "wolf" || row.role === "villager" ? 1 : 0} max={row.role === "wolf" || row.role === "villager" ? 17 : 1} value={config.roles[row.role]} onChange={(event) => updateRole(row.role, Number(event.target.value))} /><small>白名单角色</small></div>)}
          </div>
          <div className="rule-section-heading"><div><strong>流程参数</strong><small>所有字段由规则引擎读取，不进入模型自由判断</small></div></div>
          <div className="rule-parameter-grid">
            <label><span>最大天数</span><input type="number" min={1} max={30} value={config.rules.maxDays} onChange={(event) => updateRules("maxDays", Number(event.target.value))} /><small>到达上限后强制平局</small></label>
            <label><span>女巫自救</span><select value={config.rules.witchSelfSave} onChange={(event) => updateRules("witchSelfSave", event.target.value as WerewolfRulePackConfig["rules"]["witchSelfSave"])}><option value="first-night">仅首夜</option><option value="always">始终允许</option><option value="never">不允许</option></select><small>只影响解药对自己的使用</small></label>
            <label><span>狼人平票</span><select value={config.rules.wolfTieMeansNoKill ? "none" : "first"} onChange={(event) => updateRules("wolfTieMeansNoKill", event.target.value === "none")}><option value="none">无人出局</option><option value="first">使用确定性裁定</option></select><small>夜间同票时的结果</small></label>
            <label><span>放逐复投平票</span><select value={config.rules.exileTieMeansNoExile ? "none" : "seed"} onChange={(event) => updateRules("exileTieMeansNoExile", event.target.value === "none")}><option value="none">无人出局</option><option value="seed">按种子确定性裁定</option></select><small>首轮同票固定进入 PK</small></label>
            <label className="rule-toggle"><span>狼人自爆</span><button type="button" className={config.rules.allowWolfSelfDestruct ? "on" : ""} onClick={() => updateRules("allowWolfSelfDestruct", !config.rules.allowWolfSelfDestruct)}><i />{config.rules.allowWolfSelfDestruct ? "允许" : "禁用"}</button><small>仅存活狼人可在发言时自爆</small></label>
          </div>
          <div className="rule-prompt-preview">
            <div className="rule-section-heading"><div><strong>智能体玩法提示</strong><small>平台模型生成；不能覆盖裁判动作与信息边界</small></div></div>
            <label><span>公开玩法摘要</span><textarea value={config.rules.prompts?.publicSummary ?? ""} onChange={(event) => updateRules("prompts", { ...config.rules.prompts!, publicSummary: event.target.value })} /></label>
            <label><span>智能体胜利策略</span><textarea value={config.rules.prompts?.agentObjective ?? ""} onChange={(event) => updateRules("prompts", { ...config.rules.prompts!, agentObjective: event.target.value })} /></label>
          </div>
        </>}
        {error ? <StatusNotice className="rule-error" tone="danger">{error}</StatusNotice> : null}
        <div className="rule-actions">
          <button className="quiet" disabled={isBusy} onClick={() => void validate()}>{busy === "validate" ? <LoaderCircle className="spin" size={15} /> : <FlaskConical size={15} />} {config.base === "generic-strategy" ? "校验蓝图" : "校验并仿真"}</button>
          <button className="quiet" disabled={isBusy || !current || dirty} onClick={() => void publish()}>{busy === "publish" ? <LoaderCircle className="spin" size={15} /> : <Upload size={15} />} 分享到创意大厅</button>
          <button className="save" disabled={isBusy} onClick={() => void save()}>{busy === "save" ? <LoaderCircle className="spin" size={15} /> : <Save size={15} />} 保存为新版本</button>
          <button className="create" disabled={isBusy || (config.base === "generic-strategy" && config.engineStatus !== "ready")} onClick={() => void createRoom()}>{busy === "create" ? <LoaderCircle className="spin" size={15} /> : <ShieldCheck size={15} />} 用此规则创建房间<ChevronRight size={15} /></button>
        </div>
      </section>
      <ValidationInspector inspection={inspection} dirty={dirty} />
    </div>
  );
}
