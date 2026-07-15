"use client";

import { KeyRound, Laptop, LoaderCircle, LogOut, ShieldCheck, Smartphone, UserRoundPlus } from "lucide-react";
import { type FormEvent, useCallback, useEffect, useState } from "react";
import { mutationHeaders } from "@/lib/api-client";

interface AccountUser {
  id: string;
  kind: "guest" | "account";
  displayName: string;
  email?: string;
  createdAt?: string;
}

interface AccountSession {
  id: string;
  device: string;
  current: boolean;
  createdAt: string;
  lastSeenAt: string;
  expiresAt: string;
}

async function responseJson(response: Response) {
  const data = await response.json();
  if (!response.ok) throw new Error(data.error ?? "请求失败");
  return data;
}

export function AccountClient() {
  const [user, setUser] = useState<AccountUser | null>(null);
  const [sessions, setSessions] = useState<AccountSession[]>([]);
  const [mode, setMode] = useState<"register" | "login">("register");
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  const loadSessions = useCallback(async () => {
    const data = await responseJson(await fetch("/api/auth/sessions", { cache: "no-store" }));
    setSessions(data.sessions ?? []);
  }, []);

  useEffect(() => {
    let active = true;
    fetch("/api/auth/me", { cache: "no-store" })
      .then(responseJson)
      .then(async (data) => {
        if (!active) return;
        setUser(data.user ?? null);
        if (data.user?.kind === "account") await loadSessions();
      })
      .catch((cause) => active && setError(cause instanceof Error ? cause.message : "无法读取账号"))
      .finally(() => active && setLoading(false));
    return () => { active = false; };
  }, [loadSessions]);

  async function submitAuth(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSubmitting(true);
    setError("");
    setMessage("");
    const form = new FormData(event.currentTarget);
    const payload = mode === "register"
      ? { displayName: form.get("displayName"), email: form.get("email"), password: form.get("password") }
      : { email: form.get("email"), password: form.get("password") };
    try {
      const data = await responseJson(await fetch(`/api/auth/${mode}`, {
        method: "POST",
        headers: mutationHeaders(),
        body: JSON.stringify(payload),
      }));
      setUser(data.user);
      setMessage(mode === "register" ? "已升级为正式账号，当前房间和座位已保留。" : "登录成功。");
      await loadSessions();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "操作失败");
    } finally {
      setSubmitting(false);
    }
  }

  async function logout() {
    setSubmitting(true);
    setError("");
    try {
      await responseJson(await fetch("/api/auth/logout", { method: "POST", headers: mutationHeaders(false) }));
      setUser(null);
      setSessions([]);
      setMode("login");
      setMessage("已安全退出当前设备。");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "退出失败");
    } finally {
      setSubmitting(false);
    }
  }

  async function revoke(session: AccountSession) {
    setError("");
    try {
      await responseJson(await fetch(`/api/auth/sessions/${encodeURIComponent(session.id)}`, {
        method: "DELETE",
        headers: mutationHeaders(false),
      }));
      if (session.current) {
        setUser(null);
        setSessions([]);
        setMode("login");
        setMessage("已退出当前设备。");
      } else {
        await loadSessions();
        setMessage("已撤销选中设备的会话。");
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "撤销失败");
    }
  }

  async function revokeOthers() {
    setError("");
    try {
      const data = await responseJson(await fetch("/api/auth/sessions", {
        method: "DELETE",
        headers: mutationHeaders(false),
      }));
      await loadSessions();
      setMessage(`已撤销 ${data.revoked ?? 0} 个其他设备会话。`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "撤销失败");
    }
  }

  if (loading) {
    return <div className="account-loading"><LoaderCircle className="spin" size={20} /> 正在读取账号…</div>;
  }

  const isAccount = user?.kind === "account";

  return (
    <section className="account-layout">
      <aside className="account-intro">
        <span className="eyebrow"><span /> IDENTITY & SESSIONS</span>
        <h1>把你的牌桌，<br /><em>带到每台设备。</em></h1>
        <p>正式账号会保留当前访客的用户 ID，因此已创建的房间、已入座的位置和私密视图不会丢失。</p>
        <div className="account-security-notes">
          <div><ShieldCheck size={18} /><span><strong>密码不可逆</strong><small>scrypt 加随机盐后存储</small></span></div>
          <div><KeyRound size={18} /><span><strong>会话不落地</strong><small>浏览器只持有 HttpOnly Cookie</small></span></div>
          <div><Laptop size={18} /><span><strong>设备可撤销</strong><small>丢失设备后可远程下线</small></span></div>
        </div>
      </aside>

      <div className="account-card">
        {isAccount ? (
          <>
            <div className="account-profile">
              <span><ShieldCheck size={18} /> SECURE LOCAL ACCOUNT</span>
              <h2>{user.displayName}</h2>
              <p>{user.email}</p>
              <button type="button" onClick={logout} disabled={submitting}><LogOut size={15} /> 退出当前设备</button>
            </div>
            <div className="session-heading">
              <div><strong>已登录设备</strong><small>会话最长保持 30 天，活跃时自动续期。</small></div>
              {sessions.length > 1 && <button type="button" onClick={revokeOthers}>撤销其他设备</button>}
            </div>
            <div className="session-list">
              {sessions.map((session) => (
                <div className="session-row" key={session.id}>
                  <span className="session-device">{session.device.includes("iOS") || session.device.includes("Android") ? <Smartphone size={18} /> : <Laptop size={18} />}</span>
                  <div><strong>{session.device}{session.current ? " · 当前设备" : ""}</strong><small>最后活跃 {new Date(session.lastSeenAt).toLocaleString("zh-CN")}</small></div>
                  <button type="button" onClick={() => revoke(session)}>{session.current ? "退出" : "撤销"}</button>
                </div>
              ))}
            </div>
          </>
        ) : (
          <>
            <div className="auth-tabs" role="tablist" aria-label="账号操作">
              <button type="button" className={mode === "register" ? "active" : ""} onClick={() => { setMode("register"); setError(""); }}>升级账号</button>
              <button type="button" className={mode === "login" ? "active" : ""} onClick={() => { setMode("login"); setError(""); }}>已有账号登录</button>
            </div>
            <form className="auth-form" onSubmit={submitAuth}>
              <div className="auth-form-title">
                <span>{mode === "register" ? <UserRoundPlus size={20} /> : <KeyRound size={20} />}</span>
                <div><strong>{mode === "register" ? "保留当前身份" : "恢复账号身份"}</strong><small>{mode === "register" ? "不会改变你当前的房间权限" : "退出账号后会恢复原访客身份"}</small></div>
              </div>
              {mode === "register" && <label>对局昵称<input name="displayName" autoComplete="nickname" minLength={2} maxLength={30} required defaultValue={user?.displayName ?? ""} /></label>}
              <label>邮箱<input name="email" type="email" inputMode="email" autoComplete="email" maxLength={254} required /></label>
              <label>密码<input name="password" type="password" autoComplete={mode === "register" ? "new-password" : "current-password"} minLength={10} maxLength={128} required /></label>
              <button className="account-submit" disabled={submitting}>
                {submitting ? <LoaderCircle className="spin" size={17} /> : mode === "register" ? <UserRoundPlus size={17} /> : <KeyRound size={17} />}
                {submitting ? "正在处理…" : mode === "register" ? "升级并保留当前房间" : "登录"}
              </button>
            </form>
          </>
        )}
        {error && <p className="account-feedback error" role="alert">{error}</p>}
        {message && <p className="account-feedback success" role="status">{message}</p>}
      </div>
    </section>
  );
}
