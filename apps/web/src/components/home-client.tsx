"use client";

import { ArrowRight, Bot, BrainCircuit, LoaderCircle, Play, Share2, Sparkles, Users, WandSparkles } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { mutationHeaders } from "@/lib/api-client";
import { StatusNotice } from "@/components/ui/primitives";

interface RoomSummary {
  id: string;
  name: string;
  status: "lobby" | "playing" | "ended";
  gameKind?: string;
  day: number;
  occupiedHumans: number;
  totalHumans: number;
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
        headers: mutationHeaders(),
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
          <div className="eyebrow"><span /> NEW · AI RULE STUDIO</div>
          <h1>把一句想法，<br /><em>变成一场可玩的博弈。</em></h1>
          <p>
            用自然语言描述玩法，让平台 AI 生成规则、角色目标和智能体提示词。自由设置 2–32 个席位，邀请人类与不同大模型入局，并把成品分享到创意大厅。
          </p>
          <div className="hero-actions">
            <Link className="primary-action" href="/rules/new">
              <WandSparkles size={18} /> AI 设计新玩法
            </Link>
            <Link className="text-action" href="/rules">浏览创意大厅 <ArrowRight size={16} /></Link>
            <button className="text-action quick-start-action" onClick={quickStart} disabled={starting}>
              {starting ? <LoaderCircle className="spin" size={18} /> : <Play size={17} fill="currentColor" />}
              {starting ? "正在开桌…" : "快速开经典局"}
            </button>
          </div>
          {error && <StatusNotice tone="danger">{error}</StatusNotice>}
          <div className="hero-metrics">
            <div><strong>2–32</strong><span>自由席位</span></div>
            <div><strong>AI</strong><span>自然语言编排</span></div>
            <div><strong>∞</strong><span>玩法版本与分享</span></div>
          </div>
        </div>

        <div className="hero-orbit" aria-label="十人自定义玩法的人类和模型混合圆桌示意">
          <div className="orbit-glow" />
          {Array.from({ length: 10 }, (_, index) => (
            <div className={`orbit-seat ${index < 2 ? "human" : ""}`} style={{ "--i": index, "--seat-count": 10 } as React.CSSProperties} key={index}>
              <span>{index === 0 ? <Users size={16} /> : <Sparkles size={16} />}</span>
              <small>{String(index + 1).padStart(2, "0")}</small>
            </div>
          ))}
          <div className="orbit-center">
            <span>CUSTOM · 10P</span>
            <strong>十人极速推理</strong>
            <small>规则与阵营均可编辑</small>
          </div>
          <div className="signal-card signal-one"><BrainCircuit size={16} /><span>AI 规则已生成</span><i /></div>
          <div className="signal-card signal-two"><Share2 size={16} /><span>可保存并分享玩法</span></div>
        </div>
      </section>

      <section className="principle-strip">
        <div><span>01</span><strong>描述即规则</strong><p>平台 AI 把自然语言编译为角色、阶段、胜利目标与安全提示词。</p></div>
        <div><span>02</span><strong>人数自由变化</strong><p>通用玩法可设置 2–32 个席位，并自由组合人类与大模型玩家。</p></div>
        <div><span>03</span><strong>保存并分享</strong><p>玩法支持草稿、版本和公开发布，其他玩家可从创意大厅直接开局。</p></div>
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
              <span>{room.status === "lobby" ? "等待入座" : room.status === "playing" ? `第 ${room.day} ${room.gameKind && room.gameKind !== "werewolf" ? "轮" : "天"}` : "已结束"}</span>
              <span><Users size={15} /> {room.occupiedHumans}/{room.totalHumans}</span>
              <ArrowRight size={17} />
            </Link>
          ))}
        </div>
      </section>
    </>
  );
}
