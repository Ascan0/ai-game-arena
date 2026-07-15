"use client";

import { MODEL_PROVIDERS } from "@/lib/model-providers";
import { mutationHeaders } from "@/lib/api-client";
import type { ActionRequest, GameAction, GameEvent, GameView, Role } from "@ai-arena/game-core";
import {
  Activity,
  AlertTriangle,
  ArrowLeft,
  Bot,
  Check,
  Copy,
  Crown,
  Download,
  Eye,
  KeyRound,
  LoaderCircle,
  LogIn,
  Moon,
  Play,
  RefreshCw,
  Shield,
  Settings2,
  Skull,
  Sparkles,
  Sun,
  Trash2,
  User,
  Users,
} from "lucide-react";
import Link from "next/link";
import { FormEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";

interface RoomSummary {
  id: string;
  name: string;
  isPublic: boolean;
  status: GameView["status"];
  day: number;
  occupiedHumans: number;
  totalHumans: number;
}

interface RoomResponse {
  revision: number;
  room: RoomSummary;
  view: GameView;
  viewerSeatId: number | null;
  viewerMode: "host" | "player" | "spectator";
  isHost: boolean;
  inviteAvailableSeatIds: number[];
  modelReadySeatIds: number[];
  modelConfigurations: ModelConfiguration[];
  automation: {
    pending: boolean;
    blocked: { seatId: number; message: string; createdAt: string } | null;
  };
  modelRuns: Array<{ seatId: number; provider: string; model: string; latencyMs: number; inputTokens?: number; outputTokens?: number; status: "success" | "error"; error?: string; createdAt: string }>;
  modelBudget: { maxTurns: number; maxTokens: number; turnsStarted: number; inputTokens: number; outputTokens: number } | null;
}

type ConnectionState = "connecting" | "live" | "reconnecting" | "fallback";

const CONNECTION_LABELS: Record<ConnectionState, string> = {
  connecting: "连接中",
  live: "实时",
  reconnecting: "重连中",
  fallback: "降级同步",
};

interface ModelConfiguration {
  seatId: number;
  provider: string;
  model: string;
  temperature: number;
  baseUrl?: string;
  strategy?: string;
  configured: boolean;
  updatedAt?: string;
}

const ROLE_LABELS: Record<Role, string> = {
  wolf: "狼人",
  villager: "村民",
  seer: "预言家",
  witch: "女巫",
  hunter: "猎人",
  fool: "白痴",
};

const PHASE_LABELS: Record<GameView["phase"], string> = {
  lobby: "等待入座",
  night_wolf_vote: "狼人行动",
  night_seer: "预言家查验",
  night_witch: "女巫行动",
  sheriff_nomination: "警长竞选报名",
  sheriff_speech: "警上发言",
  sheriff_vote: "警长投票",
  dawn: "天亮结算",
  last_words: "遗言",
  day_speech: "轮流发言",
  day_vote: "放逐投票",
  day_pk_speech: "PK 发言",
  day_pk_vote: "PK 投票",
  hunter_shot: "猎人开枪",
  badge_transfer: "警徽移交",
  ended: "牌局结束",
};

function controllerLabel(controller: string) {
  return controller === "human" ? "人类" : controller === "llm" ? "大模型" : "规则 Bot";
}

function controllerIcon(controller: string) {
  return controller === "human" ? <User size={13} /> : controller === "llm" ? <Sparkles size={13} /> : <Bot size={13} />;
}

function latestPublicSpeech(events: GameEvent[], seatId: number): string | null {
  return events.toReversed().find((event) => event.type === "speech" && event.seatId === seatId)?.message ?? null;
}

export function GameRoom({ roomId }: { roomId: string }) {
  const [data, setData] = useState<RoomResponse | null>(null);
  const dataRef = useRef<RoomResponse | null>(null);
  const [inviteToken, setInviteToken] = useState("");
  const [hydrated, setHydrated] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [speech, setSpeech] = useState("");
  const [selectedTarget, setSelectedTarget] = useState<number | null>(null);
  const [copied, setCopied] = useState<number | null>(null);
  const [generatedInvite, setGeneratedInvite] = useState<{ seatId: number; url: string } | null>(null);
  const [connectionState, setConnectionState] = useState<ConnectionState>("connecting");

  useEffect(() => {
    dataRef.current = data;
  }, [data]);

  useEffect(() => {
    let cancelled = false;
    const syncInviteFromLocation = () => {
      const fragmentInvite = new URLSearchParams(window.location.hash.slice(1)).get("invite");
      const nextInvite = fragmentInvite ?? new URLSearchParams(window.location.search).get("invite") ?? "";
      setInviteToken(nextInvite);
      if (nextInvite) setError("");
    };
    syncInviteFromLocation();
    window.addEventListener("hashchange", syncInviteFromLocation);
    queueMicrotask(async () => {
      const legacyHostToken = localStorage.getItem(`arena:${roomId}:host`) ?? undefined;
      const legacySeatToken = localStorage.getItem(`arena:${roomId}:seat`) ?? undefined;
      if (legacyHostToken || legacySeatToken) {
        try {
          const response = await fetch(`/api/rooms/${roomId}/claim`, {
            method: "POST",
            headers: mutationHeaders(),
            body: JSON.stringify({ legacyHostToken, legacySeatToken }),
          });
          if (response.ok) {
            localStorage.removeItem(`arena:${roomId}:host`);
            localStorage.removeItem(`arena:${roomId}:seat`);
            localStorage.removeItem(`arena:${roomId}:invites`);
          }
        } catch {
          // 旧版凭据迁移失败时保留原值，方便用户稍后重试。
        }
      }
      if (!cancelled) setHydrated(true);
    });
    return () => {
      cancelled = true;
      window.removeEventListener("hashchange", syncInviteFromLocation);
    };
  }, [roomId]);

  const refresh = useCallback(async () => {
    if (!hydrated) return;
    try {
      const response = await fetch(`/api/rooms/${roomId}`, {
        cache: "no-store",
      });
      const body = await response.json();
      if (!response.ok) {
        if (response.status === 403 || response.status === 404) {
          dataRef.current = null;
          setData(null);
        }
        throw new Error(body.error ?? "读取牌局失败");
      }
      setData((current) => !current || body.revision >= current.revision ? body : current);
      setError("");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "读取牌局失败");
    }
  }, [hydrated, roomId]);

  useEffect(() => {
    if (!hydrated || inviteToken) return;
    const initial = window.setTimeout(() => void refresh(), 0);
    return () => window.clearTimeout(initial);
  }, [hydrated, inviteToken, refresh]);

  const hasRoomData = data !== null;
  useEffect(() => {
    if (!hydrated || inviteToken || !hasRoomData) return;
    let closed = false;
    let fallbackTimer: number | undefined;
    let fallbackPoll: number | undefined;
    const after = dataRef.current?.revision ?? 0;
    const source = new EventSource(`/api/rooms/${roomId}/events?after=${after}`);

    const stopFallback = () => {
      if (fallbackTimer !== undefined) window.clearTimeout(fallbackTimer);
      if (fallbackPoll !== undefined) window.clearInterval(fallbackPoll);
      fallbackTimer = undefined;
      fallbackPoll = undefined;
    };
    const scheduleFallback = () => {
      if (fallbackTimer !== undefined || fallbackPoll !== undefined) return;
      fallbackTimer = window.setTimeout(() => {
        fallbackTimer = undefined;
        if (closed) return;
        setConnectionState("fallback");
        void refresh();
        fallbackPoll = window.setInterval(() => void refresh(), 5_000);
      }, 4_000);
    };
    const receiveRevision = (event: Event) => {
      try {
        const payload = JSON.parse((event as MessageEvent<string>).data) as { revision?: number };
        if (typeof payload.revision === "number" && payload.revision > (dataRef.current?.revision ?? -1)) {
          void refresh();
        }
      } catch {
        // 畸形通知不参与状态更新，下一次心跳或回退轮询会恢复一致性。
      }
    };

    source.onopen = () => {
      if (closed) return;
      stopFallback();
      setConnectionState("live");
    };
    source.onerror = () => {
      if (closed) return;
      setConnectionState(fallbackPoll === undefined ? "reconnecting" : "fallback");
      scheduleFallback();
    };
    source.addEventListener("ready", receiveRevision);
    source.addEventListener("room", receiveRevision);
    source.addEventListener("unavailable", () => {
      source.close();
      setConnectionState("fallback");
      void refresh();
    });
    scheduleFallback();

    return () => {
      closed = true;
      stopFallback();
      source.close();
    };
  }, [hasRoomData, hydrated, inviteToken, refresh, roomId]);

  useEffect(() => {
    if (!hydrated || !data?.viewerSeatId) return;
    const heartbeat = () => fetch(`/api/rooms/${roomId}/heartbeat`, {
      method: "POST",
      headers: mutationHeaders(false),
    }).catch(() => undefined);
    void heartbeat();
    const timer = window.setInterval(() => void heartbeat(), 15_000);
    return () => window.clearInterval(timer);
  }, [data?.viewerSeatId, hydrated, roomId]);

  const ownSeat = useMemo(
    () => data?.view.seats.find((seat) => seat.id === data.viewerSeatId) ?? null,
    [data],
  );

  async function join(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    const playerName = String(new FormData(event.currentTarget).get("playerName") ?? "");
    try {
      const response = await fetch(`/api/rooms/${roomId}/join`, {
        method: "POST",
        headers: mutationHeaders(),
        body: JSON.stringify({ inviteToken, playerName }),
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error ?? "入座失败");
      setInviteToken("");
      window.history.replaceState({}, "", `/rooms/${roomId}`);
      await refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "入座失败");
    } finally {
      setBusy(false);
    }
  }

  async function post(path: string, body?: unknown) {
    setBusy(true);
    setError("");
    try {
      const response = await fetch(`/api/rooms/${roomId}/${path}`, {
        method: "POST",
        headers: mutationHeaders(),
        body: body ? JSON.stringify(body) : undefined,
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error ?? "操作失败");
      setSelectedTarget(null);
      setSpeech("");
      await refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "操作失败");
    } finally {
      setBusy(false);
    }
  }

  async function submitAction(action: GameAction) {
    await post("actions", { action, expectedVersion: data?.view.version, mutationId: crypto.randomUUID() });
  }

  async function saveModelConfiguration(seatIds: number[], input: {
    provider: string;
    model: string;
    apiKey?: string;
    baseUrl?: string;
    temperature: number;
    strategy?: string;
  }) {
    setBusy(true);
    setError("");
    try {
      for (const seatId of seatIds) {
        const response = await fetch(`/api/rooms/${roomId}/models/${seatId}`, {
          method: "PUT",
          headers: mutationHeaders(),
          body: JSON.stringify(input),
        });
        const body = await response.json();
        if (!response.ok) throw new Error(body.error ?? `保存 ${seatId} 号模型失败`);
      }
      await refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "保存模型配置失败");
      throw cause;
    } finally {
      setBusy(false);
    }
  }

  async function clearModelConfiguration(seatId: number) {
    setBusy(true);
    setError("");
    try {
      const response = await fetch(`/api/rooms/${roomId}/models/${seatId}`, {
        method: "DELETE",
        headers: mutationHeaders(false),
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error ?? `清除 ${seatId} 号模型失败`);
      await refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "清除模型配置失败");
    } finally {
      setBusy(false);
    }
  }

  async function removeRoom() {
    if (!window.confirm("确定删除这个房间吗？加密保存的所有模型 API Key 和对局数据都会永久删除。")) return;
    setBusy(true);
    try {
      const response = await fetch(`/api/rooms/${roomId}`, { method: "DELETE", headers: mutationHeaders(false) });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error ?? "删除房间失败");
      window.location.assign("/");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "删除房间失败");
      setBusy(false);
    }
  }

  async function updateBudget(maxTurns: number, maxTokens: number) {
    setBusy(true);
    setError("");
    try {
      const response = await fetch(`/api/rooms/${roomId}`, {
        method: "PATCH",
        headers: mutationHeaders(),
        body: JSON.stringify({ maxTurns, maxTokens }),
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error ?? "更新预算失败");
      await refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "更新预算失败");
    } finally {
      setBusy(false);
    }
  }

  async function downloadReplay() {
    setBusy(true);
    setError("");
    try {
      const response = await fetch(`/api/rooms/${roomId}/replay`, {
        cache: "no-store",
      });
      if (!response.ok) {
        const body = await response.json();
        throw new Error(body.error ?? "导出复盘失败");
      }
      const url = URL.createObjectURL(await response.blob());
      const link = document.createElement("a");
      link.href = url;
      link.download = `ai-arena-${roomId}-replay.json`;
      link.click();
      URL.revokeObjectURL(url);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "导出复盘失败");
    } finally {
      setBusy(false);
    }
  }

  function actionWithTarget(request: ActionRequest, targetId: number | null): GameAction | null {
    switch (request.type) {
      case "wolf_vote": return { type: request.type, seatId: request.seatId, targetId };
      case "seer_check": return { type: request.type, seatId: request.seatId, targetId };
      case "sheriff_vote": return { type: request.type, seatId: request.seatId, targetId };
      case "vote": return { type: request.type, seatId: request.seatId, targetId };
      case "hunter_shoot": return { type: request.type, seatId: request.seatId, targetId };
      case "badge_transfer": return { type: request.type, seatId: request.seatId, targetId };
      default: return null;
    }
  }

  async function copyInvite(seatId: number) {
    setBusy(true);
    setError("");
    try {
      const response = await fetch(`/api/rooms/${roomId}/invites/${seatId}`, {
        method: "POST",
        headers: mutationHeaders(false),
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error ?? "生成邀请失败");
      const url = `${window.location.origin}/rooms/${roomId}#invite=${encodeURIComponent(body.inviteToken)}`;
      setGeneratedInvite({ seatId, url });
      try {
        await navigator.clipboard.writeText(url);
        setCopied(seatId);
        window.setTimeout(() => setCopied(null), 1400);
      } catch {
        // 页面内仍会展示完整链接，剪贴板权限不是分享邀请的前置条件。
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "生成邀请失败");
    } finally {
      setBusy(false);
    }
  }

  if (hydrated && inviteToken && !data?.viewerSeatId) {
    return (
      <main className="join-shell">
        <div className="join-card">
          <span className="join-emblem"><Users size={26} /></span>
          <small>ROOM {roomId}</small>
          <h1>你收到一张<br />圆桌邀请函</h1>
          <p>加入「{data?.room.name ?? "这张私密圆桌"}」，身份会在房主开始牌局后私密发放。</p>
          <form onSubmit={join}>
            <label>玩家名称<input name="playerName" placeholder="输入你的桌面昵称" maxLength={24} required autoFocus /></label>
            <button disabled={busy}>{busy ? <LoaderCircle className="spin" size={17} /> : <LogIn size={17} />} 确认入座</button>
          </form>
          {error && <p className="inline-error">{error}</p>}
        </div>
      </main>
    );
  }

  if (!hydrated || !data) {
    return <main className="room-loading"><LoaderCircle className="spin" /><span>{error || "正在进入圆桌…"}</span></main>;
  }

  if (data.view.status === "lobby") {
    const modelsReady = data.modelConfigurations.every((configuration) => configuration.configured);
    return (
      <main className="lobby-shell">
        <header className="room-topbar">
          <Link href="/"><ArrowLeft size={17} /> 大厅</Link>
          <div><strong>{data.room.name}</strong><span>ROOM {roomId}</span></div>
          <span className={`connection-pill connection-${connectionState}`}><i /> {CONNECTION_LABELS[connectionState]}</span>
        </header>
        <div className="lobby-layout">
          <section className="lobby-heading">
            <span className="eyebrow"><span /> ASSEMBLING TABLE</span>
            <h1>等待所有人<br /><em>围桌而坐</em></h1>
            <p>{data.room.occupiedHumans}/{data.room.totalHumans} 名人类已入座，{data.modelReadySeatIds.length}/{data.view.seats.filter((seat) => seat.controller === "llm").length} 个模型 API 已就绪。</p>
            {data.isHost && <button className="primary-action" disabled={busy || data.room.occupiedHumans < data.room.totalHumans || !modelsReady} onClick={() => post("start")}>
              {busy ? <LoaderCircle className="spin" size={17} /> : <Play size={17} fill="currentColor" />} 开始发牌
            </button>}
            {data.isHost && <button className="danger-text" disabled={busy} onClick={() => void removeRoom()}><Trash2 size={15} /> 删除房间与密钥</button>}
            {!data.isHost && <div className="waiting-note">{data.viewerMode === "spectator" ? <Eye size={16} /> : <LoaderCircle className="spin" size={16} />} {data.viewerMode === "spectator" ? "公开观战中，私密身份与行动不会显示" : "等待房主开始牌局"}</div>}
            {error && <p className="inline-error">{error}</p>}
          </section>
          <section className="lobby-seats">
            {data.view.seats.map((seat) => {
              const canInvite = data.isHost && data.inviteAvailableSeatIds.includes(seat.id);
              const modelConfiguration = data.modelConfigurations.find((item) => item.seatId === seat.id);
              const ready = seat.controller === "llm" ? data.modelReadySeatIds.includes(seat.id) : seat.connected;
              return <div className={`lobby-seat ${ready ? "occupied" : ""}`} key={seat.id}>
                <span className="seat-index">{String(seat.id).padStart(2, "0")}</span>
                <span className="seat-controller">{controllerIcon(seat.controller)}</span>
                <div><strong>{seat.name}</strong><small>{controllerLabel(seat.controller)} · {seat.controller === "llm" ? (ready ? `${modelConfiguration?.provider ?? seat.model?.provider ?? "模型"} / ${modelConfiguration?.model ?? seat.model?.model ?? "已配置"}` : "等待 API 配置") : (seat.connected ? "已就绪" : "等待加入")}</small></div>
                {canInvite && <button aria-label={`生成并复制 ${seat.id} 号邀请`} disabled={busy} onClick={() => void copyInvite(seat.id)}>{copied === seat.id ? <Check size={15} /> : <Copy size={15} />}</button>}
                {ready && <Check size={15} className="ready-check" />}
              </div>;
            })}
          </section>
          {generatedInvite && <section className="invite-share-panel" aria-label="一次性邀请链接">
            <div><strong>{String(generatedInvite.seatId).padStart(2, "0")} 号席邀请已生成</strong><small>重新生成会立即使上一条邀请失效。</small></div>
            <input aria-label="邀请链接" readOnly value={generatedInvite.url} onFocus={(event) => event.currentTarget.select()} />
            <button type="button" onClick={() => {
              void navigator.clipboard.writeText(generatedInvite.url).then(() => {
                setCopied(generatedInvite.seatId);
                window.setTimeout(() => setCopied(null), 1400);
              }).catch(() => undefined);
            }}>{copied === generatedInvite.seatId ? <Check size={15} /> : <Copy size={15} />} {copied === generatedInvite.seatId ? "已复制" : "复制"}</button>
            <button type="button" className="quiet" onClick={() => setGeneratedInvite(null)}>关闭</button>
          </section>}
          {data.isHost && data.modelConfigurations.length > 0 && <ModelSetupPanel
            configurations={data.modelConfigurations}
            seats={data.view.seats}
            busy={busy}
            onSave={saveModelConfiguration}
            onClear={clearModelConfiguration}
          />}
        </div>
      </main>
    );
  }

  return (
    <main className={`game-shell ${data.view.phase.startsWith("night") ? "night" : "day"}`}>
      <header className="game-topbar">
        <Link href="/"><ArrowLeft size={17} /></Link>
        <div className="game-title"><strong>{data.room.name}</strong><span>ROOM {roomId}</span></div>
        <div className="phase-chip">{data.view.phase.startsWith("night") ? <Moon size={15} /> : <Sun size={15} />} 第 {data.view.day} {data.view.phase.startsWith("night") ? "夜" : "天"} · {PHASE_LABELS[data.view.phase]}</div>
        <div className="topbar-right"><span><Activity size={14} /> {data.automation.pending && !data.automation.blocked ? "模型思考中" : `V${data.view.version}`}</span><span className={`connection-pill connection-${connectionState}`}><i /> {CONNECTION_LABELS[connectionState]}</span></div>
      </header>

      <div className="game-layout">
        <aside className="identity-panel">
          <span className="panel-kicker">{data.viewerMode === "spectator" ? "PUBLIC SPECTATOR" : "PRIVATE VIEW"}</span>
          <div className={`role-seal role-${ownSeat?.role ?? "unknown"}`}>
            {ownSeat?.role === "wolf" ? <Skull size={26} /> : ownSeat?.role === "seer" ? <Eye size={26} /> : <Shield size={26} />}
          </div>
          <small>你的身份</small>
          <h2>{ownSeat?.role ? ROLE_LABELS[ownSeat.role] : "观战者"}</h2>
          <p>{ownSeat ? `${String(ownSeat.id).padStart(2, "0")} 号席 · ${ownSeat.name}` : "仅可查看公开信息"}</p>
          <div className="private-facts">
            {data.view.privateFacts.map((fact) => <div key={fact}><span />{fact}</div>)}
            {data.viewerMode === "spectator" && <div><Eye size={12} />实时流仅包含公开发言、死亡与规则裁决</div>}
          </div>
          <div className="rule-mini"><strong>胜利条件</strong><span>狼人屠民或屠神；好人放逐全部狼人。</span></div>
        </aside>

        <section className="council-stage">
          <div className="table-aura" />
          <div className="council-table">
            {data.view.seats.map((seat, index) => {
              const current = data.view.actionRequest?.seatId === seat.id;
              const recent = latestPublicSpeech(data.view.events, seat.id);
              return (
                <div className={`table-seat ${!seat.alive ? "dead" : ""} ${current ? "current" : ""}`} style={{ "--angle": `${index * 30}deg` } as React.CSSProperties} key={seat.id}>
                  <div className="seat-inner">
                    {current && <span className="turn-marker">行动</span>}
                    <span className="avatar">{controllerIcon(seat.controller)}</span>
                    <div><strong>{String(seat.id).padStart(2, "0")} · {seat.name}</strong><small>{seat.role ? ROLE_LABELS[seat.role] : controllerLabel(seat.controller)} {seat.sheriff ? "· 警长" : ""}</small></div>
                    {seat.sheriff && <Crown size={14} className="sheriff-crown" />}
                    {!seat.alive && <Skull size={14} className="death-mark" />}
                    {recent && <span className="seat-speech">{recent.slice(0, 28)}{recent.length > 28 ? "…" : ""}</span>}
                  </div>
                </div>
              );
            })}
            <div className="table-center">
              <small>{data.view.phase.startsWith("night") ? "NIGHT" : "DAY"}</small>
              <strong>{String(data.view.day).padStart(2, "0")}</strong>
              <span>{PHASE_LABELS[data.view.phase]}</span>
            </div>
          </div>
        </section>

        <aside className="chronicle-panel">
          <div className="panel-heading"><div><span className="panel-kicker">CHRONICLE</span><strong>可见纪事</strong></div><button onClick={() => void refresh()} aria-label="刷新"><RefreshCw size={15} /></button></div>
          {data.isHost && data.modelBudget && <ModelOperations
            budget={data.modelBudget}
            runs={data.modelRuns}
            busy={busy}
            onUpdateBudget={updateBudget}
          />}
          <div className="event-stream">
            {data.view.events.toReversed().slice(0, 32).map((event) => (
              <div className={`event-line event-${event.type}`} key={event.id}>
                <span>{event.sequence}</span>
                <div><small>第 {event.day} 天 · {PHASE_LABELS[event.phase]}</small><p>{event.seatId ? <b>{String(event.seatId).padStart(2, "0")}号 </b> : null}{event.message}</p></div>
              </div>
            ))}
          </div>
        </aside>
      </div>

      {data.viewerMode === "spectator" ? <div className="action-dock waiting spectator-dock"><Eye size={17} /><div><strong>公开观战模式</strong><span>角色、夜间行动和阵营频道始终由服务端隔离。</span></div></div> : <ActionDock
        request={data.view.actionRequest}
        view={data.view}
        busy={busy}
        speech={speech}
        setSpeech={setSpeech}
        selectedTarget={selectedTarget}
        setSelectedTarget={setSelectedTarget}
        submit={submitAction}
        makeTargetAction={actionWithTarget}
      />}

      {data.automation.blocked && <div className="automation-blocked" role="alert">
        <AlertTriangle size={17} />
        <div><strong>{String(data.automation.blocked.seatId).padStart(2, "0")} 号模型调用已暂停</strong><span>{data.automation.blocked.message}</span></div>
        {data.isHost && <button disabled={busy} onClick={() => post("advance", { force: true })}><RefreshCw size={14} /> 重试本回合</button>}
      </div>}

      {error && <div className="game-error" role="alert">{error}</div>}
      {data.view.status === "ended" && <div className="result-banner"><small>FINAL VERDICT</small><strong>{data.view.winner === "good" ? "好人胜利" : data.view.winner === "wolves" ? "狼人胜利" : "平局"}</strong><span>{data.view.winningReason}</span><div className="result-actions"><button disabled={busy} onClick={() => void downloadReplay()}><Download size={15} /> 导出复盘</button><Link href="/rooms/new">再开一局</Link></div></div>}
    </main>
  );
}

function ModelOperations({
  budget,
  runs,
  busy,
  onUpdateBudget,
}: {
  budget: NonNullable<RoomResponse["modelBudget"]>;
  runs: RoomResponse["modelRuns"];
  busy: boolean;
  onUpdateBudget: (maxTurns: number, maxTokens: number) => Promise<void>;
}) {
  const [editing, setEditing] = useState(false);
  const [maxTurns, setMaxTurns] = useState(budget.maxTurns);
  const [maxTokens, setMaxTokens] = useState(budget.maxTokens);
  const tokens = budget.inputTokens + budget.outputTokens;
  const percent = Math.min(100, Math.max(budget.turnsStarted / budget.maxTurns, tokens / budget.maxTokens) * 100);
  const recent = runs.slice(-5).toReversed();

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    await onUpdateBudget(maxTurns, maxTokens);
    setEditing(false);
  }

  return <section className={`model-operations ${percent >= 80 ? "warning" : ""}`}>
    <div className="operations-heading"><strong>模型运行</strong><button type="button" onClick={() => setEditing((value) => !value)}>预算</button></div>
    <div className="budget-track"><i style={{ width: `${percent}%` }} /></div>
    <div className="budget-values"><span>{budget.turnsStarted}/{budget.maxTurns} 回合</span><span>{tokens.toLocaleString()}/{budget.maxTokens.toLocaleString()} Token</span></div>
    {editing && <form className="budget-form" onSubmit={submit}>
      <label>回合<input type="number" min="10" max="2000" value={maxTurns} onChange={(event) => setMaxTurns(Number(event.target.value))} /></label>
      <label>Token<input type="number" min="10000" max="50000000" step="10000" value={maxTokens} onChange={(event) => setMaxTokens(Number(event.target.value))} /></label>
      <button disabled={busy}>保存</button>
    </form>}
    <div className="run-list">
      {recent.length === 0 ? <small>尚无模型调用</small> : recent.map((run) => <div key={`${run.seatId}-${run.createdAt}`}>
        <i className={run.status} /><span>{String(run.seatId).padStart(2, "0")} · {run.model}</span><small>{run.status === "success" ? `${run.latencyMs}ms · ${(run.inputTokens ?? 0) + (run.outputTokens ?? 0)}t` : run.error}</small>
      </div>)}
    </div>
  </section>;
}

function ModelSetupPanel({
  configurations,
  seats,
  busy,
  onSave,
  onClear,
}: {
  configurations: ModelConfiguration[];
  seats: GameView["seats"];
  busy: boolean;
  onSave: (seatIds: number[], input: {
    provider: string;
    model: string;
    apiKey?: string;
    baseUrl?: string;
    temperature: number;
    strategy?: string;
  }) => Promise<void>;
  onClear: (seatId: number) => Promise<void>;
}) {
  const [activeSeatId, setActiveSeatId] = useState(() => configurations.find((item) => !item.configured)?.seatId ?? configurations[0]?.seatId ?? 1);
  const active = configurations.find((item) => item.seatId === activeSeatId) ?? configurations[0];
  const [provider, setProvider] = useState(active?.provider ?? "openai");
  const [model, setModel] = useState(active?.model ?? "gpt-4.1-mini");
  const [apiKey, setApiKey] = useState("");
  const [baseUrl, setBaseUrl] = useState(active?.baseUrl ?? "");
  const [temperature, setTemperature] = useState(active?.temperature ?? 0.7);
  const [strategy, setStrategy] = useState(active?.strategy ?? "");
  const [copyToUnconfigured, setCopyToUnconfigured] = useState(false);

  function selectSeat(seatId: number) {
    const next = configurations.find((item) => item.seatId === seatId);
    if (!next) return;
    setActiveSeatId(seatId);
    setProvider(next.provider);
    setModel(next.model);
    setApiKey("");
    setBaseUrl(next.baseUrl ?? "");
    setTemperature(next.temperature);
    setStrategy(next.strategy ?? "");
    setCopyToUnconfigured(false);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const targets = copyToUnconfigured
      ? configurations.filter((item) => !item.configured || item.seatId === activeSeatId).map((item) => item.seatId)
      : [activeSeatId];
    await onSave(targets, {
      provider,
      model,
      apiKey: apiKey || undefined,
      baseUrl: provider === "compatible" ? baseUrl : undefined,
      temperature,
      strategy: strategy || undefined,
    });
    setApiKey("");
    setCopyToUnconfigured(false);
  }

  if (!active) return null;
  const seat = seats.find((item) => item.id === activeSeatId);
  return (
    <section className="model-setup-panel">
      <div className="model-setup-heading">
        <div><span className="panel-kicker">MODEL CREDENTIALS</span><h2><KeyRound size={19} /> 按席位接入大模型 API</h2></div>
        <p>密钥经 HTTPS 提交后只在服务端加密保存，不会回传浏览器，也不会进入提示词或对局日志。</p>
      </div>
      <div className="model-seat-tabs">
        {configurations.map((configuration) => <button
          type="button"
          className={`${configuration.seatId === activeSeatId ? "active" : ""} ${configuration.configured ? "configured" : ""}`}
          onClick={() => selectSeat(configuration.seatId)}
          key={configuration.seatId}
        >
          <span>{String(configuration.seatId).padStart(2, "0")}</span>
          {configuration.configured ? <Check size={13} /> : <Settings2 size={13} />}
        </button>)}
      </div>
      <form className="model-seat-form" onSubmit={submit}>
        <div className="model-form-title"><strong>{String(activeSeatId).padStart(2, "0")} 号 · {seat?.name}</strong><span>{active.configured ? "已配置，留空密钥可保持原值" : "尚未配置"}</span></div>
        <label><span>API 提供商</span><select value={provider} onChange={(event) => {
          const next = event.target.value;
          setProvider(next);
          setModel(MODEL_PROVIDERS.find((item) => item.id === next)?.defaultModel ?? "");
        }}>{MODEL_PROVIDERS.map((item) => <option value={item.id} key={item.id}>{item.label}</option>)}</select></label>
        <label><span>模型 ID</span><input value={model} onChange={(event) => setModel(event.target.value)} maxLength={120} required /></label>
        <label><span>API Key</span><input type="password" value={apiKey} onChange={(event) => setApiKey(event.target.value)} placeholder={active.configured ? "••••••••（留空保持原值）" : "仅本次提交使用"} maxLength={1000} required={!active.configured || copyToUnconfigured} autoComplete="off" spellCheck={false} /></label>
        {provider === "compatible" && <label><span>兼容 API Base URL</span><input type="url" value={baseUrl} onChange={(event) => setBaseUrl(event.target.value)} placeholder="https://your-allowed-host.example/v1" maxLength={300} required /></label>}
        <label><span>温度 · {temperature.toFixed(1)}</span><input type="range" min="0" max="2" step="0.1" value={temperature} onChange={(event) => setTemperature(Number(event.target.value))} /></label>
        <label className="strategy-field"><span>策略偏好（可选）</span><textarea value={strategy} onChange={(event) => setStrategy(event.target.value)} placeholder="例如：发言简洁、重视票型；不得覆盖规则和信息边界。" maxLength={600} /></label>
        <label className="copy-model-config"><input type="checkbox" checked={copyToUnconfigured} onChange={(event) => setCopyToUnconfigured(event.target.checked)} /><span>将这套配置复制到全部未配置模型席位</span></label>
        <button className="save-model-config" disabled={busy}>{busy ? <LoaderCircle className="spin" size={16} /> : <KeyRound size={16} />} 加密保存</button>
        {active.configured && <button type="button" className="danger-text" disabled={busy} onClick={() => void onClear(activeSeatId)}><Trash2 size={14} /> 清除此席位的 API 配置</button>}
      </form>
      <p className="model-privacy-note"><AlertTriangle size={14} /> 开局后，参与者的公开发言会作为游戏观察发送给相应模型提供商；请勿在发言中提交密码、密钥或个人敏感信息。</p>
    </section>
  );
}

function ActionDock({
  request,
  view,
  busy,
  speech,
  setSpeech,
  selectedTarget,
  setSelectedTarget,
  submit,
  makeTargetAction,
}: {
  request: ActionRequest | null;
  view: GameView;
  busy: boolean;
  speech: string;
  setSpeech: (value: string) => void;
  selectedTarget: number | null;
  setSelectedTarget: (value: number | null) => void;
  submit: (action: GameAction) => Promise<void>;
  makeTargetAction: (request: ActionRequest, target: number | null) => GameAction | null;
}) {
  if (view.status === "ended") return null;
  if (!request) return <div className="action-dock waiting"><LoaderCircle className="spin" size={17} /><div><strong>等待其他席位完成行动</strong><span>页面会自动同步最新裁决。</span></div></div>;

  const targetSeats = request.allowedTargets.map((id) => view.seats.find((seat) => seat.id === id)!).filter(Boolean);
  if (request.type === "sheriff_nominate") {
    return <div className="action-dock"><div className="action-copy"><small>YOUR TURN</small><strong>{request.prompt}</strong></div><div className="binary-actions"><button onClick={() => submit({ type: "sheriff_nominate", seatId: request.seatId, run: false })}>不上警</button><button className="accent" onClick={() => submit({ type: "sheriff_nominate", seatId: request.seatId, run: true })}>竞选警长</button></div></div>;
  }
  if (request.type === "speak") {
    const self = view.seats.find((seat) => seat.id === request.seatId);
    return <div className="action-dock speech-dock"><div className="action-copy"><small>YOUR TURN</small><strong>{request.prompt}</strong></div><textarea value={speech} onChange={(event) => setSpeech(event.target.value)} placeholder="给出判断、证据或辩护…" maxLength={800} /><button disabled={busy} onClick={() => submit({ type: "speak", seatId: request.seatId, text: speech })}>结束发言</button>{self?.role === "wolf" && <button className="danger-text" onClick={() => submit({ type: "speak", seatId: request.seatId, text: speech, selfDestruct: true })}>自爆</button>}</div>;
  }
  if (request.type === "witch_action") {
    return <div className="action-dock witch-dock"><div className="action-copy"><small>YOUR TURN</small><strong>{request.prompt}</strong></div><button onClick={() => submit({ type: "witch_action", seatId: request.seatId, choice: "save" })}>使用解药</button><select value={selectedTarget ?? ""} onChange={(event) => setSelectedTarget(event.target.value ? Number(event.target.value) : null)}><option value="">选择毒药目标</option>{targetSeats.map((seat) => <option value={seat.id} key={seat.id}>{String(seat.id).padStart(2, "0")} · {seat.name}</option>)}</select><button disabled={!selectedTarget} onClick={() => submit({ type: "witch_action", seatId: request.seatId, choice: "poison", targetId: selectedTarget })}>使用毒药</button><button className="quiet" onClick={() => submit({ type: "witch_action", seatId: request.seatId, choice: "pass" })}>不用药</button></div>;
  }

  return (
    <div className="action-dock target-dock">
      <div className="action-copy"><small>YOUR TURN</small><strong>{request.prompt}</strong></div>
      <div className="target-scroll">{targetSeats.map((seat) => <button className={selectedTarget === seat.id ? "selected" : ""} onClick={() => setSelectedTarget(seat.id)} key={seat.id}><span>{String(seat.id).padStart(2, "0")}</span>{seat.name}</button>)}</div>
      {request.canPass && <button className="quiet" onClick={() => { const action = makeTargetAction(request, null); if (action) void submit(action); }}>弃权</button>}
      <button className="confirm-target" disabled={busy || selectedTarget === null} onClick={() => { const action = makeTargetAction(request, selectedTarget); if (action) void submit(action); }}>{busy ? <LoaderCircle className="spin" size={16} /> : <Check size={16} />} 确认</button>
    </div>
  );
}
