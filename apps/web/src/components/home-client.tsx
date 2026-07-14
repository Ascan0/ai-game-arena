"use client";

import { ArrowRight, Bot, BrainCircuit, LoaderCircle, Play, ShieldCheck, Sparkles, Users } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";

interface RoomSummary {
  id: string;
  name: string;
  status: "lobby" | "playing" | "ended";
  day: number;
  occupiedHumans: number;
  totalHumans: number;
}

interface CreatedRoom {
  roomId: string;
  hostToken: string;
  seatToken: string;
  invites: Array<{ seatId: number; inviteToken: string }>;
}

function rememberRoom(room: CreatedRoom) {
  localStorage.setItem(`arena:${room.roomId}:host`, room.hostToken);
  localStorage.setItem(`arena:${room.roomId}:seat`, room.seatToken);
  localStorage.setItem(`arena:${room.roomId}:invites`, JSON.stringify(room.invites));
}

export function HomeClient() {
  const [rooms, setRooms] = useState<RoomSummary[]>([]);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    fetch("/api/rooms", { cache: "no-store" })
      .then((response) => response.json())
      .then((data) => setRooms(data.rooms ?? []))
      .catch(() => setRooms([]));
  }, []);

  async function quickStart() {
    setStarting(true);
    setError("");
    try {
      const response = await fetch("/api/rooms", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: "一人即开的模型圆桌",
          hostName: "人类观察员",
          humanCount: 1,
          llmCount: 11,
          isPublic: true,
          autoStart: false,
        }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error ?? "创建失败");
      rememberRoom(data);
      window.location.href = `/rooms/${data.roomId}`;
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "创建失败");
      setStarting(false);
    }
  }

  return (
    <>
      <section className="hero-grid">
        <div className="hero-copy">
          <div className="eyebrow"><span /> HUMAN × MODEL × RULES</div>
          <h1>让十二种视角，<br /><em>在同一张桌上交锋。</em></h1>
          <p>
            人类可以真实入座，也可以把席位交给不同大模型。规则引擎负责裁决，私密视图严格隔离，整局事件可复盘。
          </p>
          <div className="hero-actions">
            <button className="primary-action" onClick={quickStart} disabled={starting}>
              {starting ? <LoaderCircle className="spin" size={18} /> : <Play size={17} fill="currentColor" />}
              {starting ? "正在开桌…" : "创建 API 牌桌"}
            </button>
            <Link className="text-action" href="/rooms/new">配置一场牌局 <ArrowRight size={16} /></Link>
          </div>
          {error && <p className="inline-error" role="alert">{error}</p>}
          <div className="hero-metrics">
            <div><strong>12</strong><span>经典席位</span></div>
            <div><strong>4+</strong><span>模型协议</span></div>
            <div><strong>100%</strong><span>事件可复现</span></div>
          </div>
        </div>

        <div className="hero-orbit" aria-label="人类和模型混合圆桌示意">
          <div className="orbit-glow" />
          {Array.from({ length: 12 }, (_, index) => (
            <div className={`orbit-seat ${index === 0 ? "human" : ""}`} style={{ "--i": index } as React.CSSProperties} key={index}>
              <span>{index === 0 ? <Users size={16} /> : <Sparkles size={16} />}</span>
              <small>{String(index + 1).padStart(2, "0")}</small>
            </div>
          ))}
          <div className="orbit-center">
            <span>DAY 01</span>
            <strong>经典狼人杀</strong>
            <small>预 · 女 · 猎 · 白</small>
          </div>
          <div className="signal-card signal-one"><BrainCircuit size={16} /><span>模型正在推理</span><i /></div>
          <div className="signal-card signal-two"><ShieldCheck size={16} /><span>身份视图已隔离</span></div>
        </div>
      </section>

      <section className="principle-strip">
        <div><span>01</span><strong>逐席接入</strong><p>每个 AI 席位可使用不同厂商、模型与独立密钥。</p></div>
        <div><span>02</span><strong>裁决确定</strong><p>模型只提动作，胜负由纯规则引擎决定。</p></div>
        <div><span>03</span><strong>失败不换人</strong><p>调用异常会暂停并告知房主，绝不静默换成预设回答。</p></div>
      </section>

      <section className="live-section" id="live">
        <div className="section-heading">
          <div><span className="eyebrow"><span /> LIVE TABLES</span><h2>公开对局</h2></div>
          <Link href="/rooms/new">创建新的实验场 <ArrowRight size={16} /></Link>
        </div>
        <div className="room-list">
          {rooms.length === 0 ? (
            <div className="empty-room">
              <Bot size={28} />
              <strong>牌桌正在等待第一位房主</strong>
              <span>开一局只需要几秒钟。</span>
            </div>
          ) : rooms.map((room) => (
            <Link className="room-row" href={`/rooms/${room.id}`} key={room.id}>
              <span className={`room-status ${room.status}`} />
              <div><strong>{room.name}</strong><small>房间 {room.id}</small></div>
              <span>{room.status === "lobby" ? "等待入座" : room.status === "playing" ? `第 ${room.day} 天` : "已结束"}</span>
              <span><Users size={15} /> {room.occupiedHumans}/{room.totalHumans}</span>
              <ArrowRight size={17} />
            </Link>
          ))}
        </div>
      </section>
    </>
  );
}
