"use client";

import { useState } from "react";
import { Eye, EyeOff, Layers, Lock, User } from "lucide-react";
import { z } from "zod";
import "./login.css";

const loginErrorSchema = z.object({ error: z.string().optional() });

const resolveSafeNext = () => {
  if (typeof window === "undefined") {
    return "/";
  }
  const next = new URLSearchParams(window.location.search).get("next");
  if (next && next.startsWith("/") && !next.startsWith("//") && !next.startsWith("/login")) {
    return next;
  }
  return "/";
};

export const LoginForm = () => {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError("");
    setSubmitting(true);
    try {
      const response = await fetch("/api/auth/login", {
        body: JSON.stringify({ password, username }),
        headers: { "Content-Type": "application/json" },
        method: "POST",
      });
      const payload = loginErrorSchema.safeParse(await response.json().catch(() => null));
      if (!response.ok) {
        setError((payload.success && payload.data.error) || "登录失败，请检查账号或密码");
        setSubmitting(false);
        return;
      }
      window.location.assign(resolveSafeNext());
    } catch {
      setError("网络异常，请稍后重试");
      setSubmitting(false);
    }
  };

  return (
    <main className="cc-login-page">
      <div className="cc-login-mesh" aria-hidden="true" />
      <section className="cc-login-card" aria-label="商绘智界登录">
        <div className="cc-login-brand">
          <div className="cc-login-logo">
            <Layers size={21} />
          </div>
          <div>
            <h1>商绘智界</h1>
            <p>CommerceCanvas · 跨境选品与视觉画布工作台</p>
          </div>
        </div>

        <form className="cc-login-form" onSubmit={handleSubmit}>
          <label className="cc-login-field">
            <span>账号</span>
            <div className="cc-login-input-wrap">
              <User size={16} className="cc-login-input-icon" />
              <input
                autoComplete="username"
                autoFocus
                disabled={submitting}
                onChange={(event) => setUsername(event.target.value)}
                placeholder="请输入账号"
                required
                type="text"
                value={username}
              />
            </div>
          </label>

          <label className="cc-login-field">
            <span>密码</span>
            <div className="cc-login-input-wrap">
              <Lock size={16} className="cc-login-input-icon" />
              <input
                autoComplete="current-password"
                disabled={submitting}
                onChange={(event) => setPassword(event.target.value)}
                placeholder="请输入密码"
                required
                type={showPassword ? "text" : "password"}
                value={password}
              />
              <button
                aria-label={showPassword ? "隐藏密码" : "显示密码"}
                className="cc-login-eye"
                onClick={() => setShowPassword((prev) => !prev)}
                type="button"
              >
                {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
              </button>
            </div>
          </label>

          {error && (
            <div className="cc-login-error" role="alert">
              {error}
            </div>
          )}

          <button
            className="cc-login-submit"
            disabled={submitting || !username.trim() || !password}
            type="submit"
          >
            {submitting ? "登录中…" : "进入创作画布"}
          </button>
        </form>

        <div className="cc-login-tags">
          <span>智果选品</span>
          <span>自由画布</span>
          <span>视觉生图</span>
        </div>
      </section>
    </main>
  );
};
