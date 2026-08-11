"use client";

import { KeyRound, LoaderCircle, MailCheck } from "lucide-react";
import { type FormEvent, useEffect, useRef, useState } from "react";
import { mutationHeaders } from "@/lib/api-client";
import { StatusNotice, Surface } from "@/components/ui/primitives";

async function responseJson(response: Response) {
  const data = await response.json();
  if (!response.ok) throw new Error(data.error ?? "请求失败");
  return data;
}

export function AccountTokenClient({ mode }: { mode: "verify" | "reset" }) {
  const tokenRef = useRef("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState(false);

  useEffect(() => {
    const candidate = window.location.hash.slice(1);
    if (/^[A-Za-z0-9_-]{40,128}$/.test(candidate)) tokenRef.current = candidate;
    window.history.replaceState(null, "", window.location.pathname);
  }, []);

  function actionToken(): string {
    if (!tokenRef.current) throw new Error("链接缺少有效令牌，请重新发起操作");
    return tokenRef.current;
  }

  async function verify() {
    setLoading(true);
    setError("");
    try {
      await responseJson(await fetch("/api/auth/email-verification/confirm", {
        method: "POST",
        headers: mutationHeaders(),
        body: JSON.stringify({ token: actionToken() }),
      }));
      setDone(true);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "验证失败");
    } finally {
      setLoading(false);
    }
  }

  async function reset(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setLoading(true);
    setError("");
    const form = new FormData(event.currentTarget);
    try {
      await responseJson(await fetch("/api/auth/password-reset/confirm", {
        method: "POST",
        headers: mutationHeaders(),
        body: JSON.stringify({ token: actionToken(), password: form.get("password") }),
      }));
      setDone(true);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "重置失败");
    } finally {
      setLoading(false);
    }
  }

  return (
    <Surface className="account-token-card">
      <span className="eyebrow"><span /> ACCOUNT SECURITY</span>
      <h1>{mode === "verify" ? "验证邮箱" : "重置密码"}</h1>
      {error && <StatusNotice tone="danger">{error}</StatusNotice>}
      {done ? (
        <StatusNotice tone="success">{mode === "verify" ? "邮箱验证完成，账号已在当前设备登录。" : "密码已更新，全部旧会话已撤销。"} <a href="/account">返回账号页面</a></StatusNotice>
      ) : mode === "verify" ? (
        <button type="button" onClick={verify} disabled={loading}>{loading ? <LoaderCircle className="spin" size={16} /> : <MailCheck size={16} />} 确认验证</button>
      ) : (
        <form className="auth-form" onSubmit={reset}>
          <label>新密码<input name="password" type="password" autoComplete="new-password" minLength={10} maxLength={128} required /></label>
          <button disabled={loading}>{loading ? <LoaderCircle className="spin" size={16} /> : <KeyRound size={16} />} 设置新密码</button>
        </form>
      )}
    </Surface>
  );
}
