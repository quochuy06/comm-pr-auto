"use client";

import { useState, type FormEvent } from "react";
import {
  Eye,
  EyeOff,
  KeyRound,
  Laptop,
  LogOut,
  RefreshCw,
  UserRound,
} from "lucide-react";
import { Avatar, roleNames, useAccount } from "@/components/shell";
import { Notice, PageTitle } from "@/components/ui";
import { errorMessage, send, useResource } from "@/lib/api";
import type { User } from "@/lib/types";
import styles from "./account.module.css";

type Sessions = { otherCount: number; expiresAt: string };
type Section = "profile" | "password" | "sessions";
type Feedback = { section: Section; error?: string; message?: string };

function PasswordInput({
  id,
  label,
  current = false,
  hint,
}: {
  id: string;
  label: string;
  current?: boolean;
  hint?: string;
}) {
  const [visible, setVisible] = useState(false);
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <div className="password-entry">
        <input
          type={visible ? "text" : "password"}
          id={id}
          name={id}
          required
          minLength={current ? 1 : 12}
          maxLength={current ? 200 : 128}
          autoComplete={current ? "current-password" : "new-password"}
          aria-describedby={hint ? id + "-hint" : undefined}
          spellCheck={false}
          autoCapitalize="none"
        />
        <button
          type="button"
          className="icon-button"
          aria-label={
            (visible ? "Ẩn " : "Hiện ") +
            (id === "confirmPassword"
              ? "mật khẩu xác nhận"
              : label.toLocaleLowerCase("vi-VN"))
          }
          aria-controls={id}
          onClick={() => setVisible(!visible)}
        >
          {visible ? <EyeOff size={18} /> : <Eye size={18} />}
        </button>
      </div>
      {hint && (
        <p className="hint" id={id + "-hint"}>
          {hint}
        </p>
      )}
    </div>
  );
}

export default function AccountPage() {
  const account = useAccount();
  if (!account) return null;
  return <Account key={account.user.id} {...account} />;
}

function Account({
  user,
  updateUser,
}: {
  user: User;
  updateUser: (user: User) => void;
}) {
  const [name, setName] = useState(user.name);
  const [email, setEmail] = useState(user.email);
  const [busy, setBusy] = useState<Section | null>(null);
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const [passwordVersion, setPasswordVersion] = useState(0);
  const [confirming, setConfirming] = useState(false);
  const sessions = useResource<Sessions>("/auth/sessions");
  const emailChanged = email.trim().toLowerCase() !== user.email;
  const changed = name.trim() !== user.name || emailChanged;

  function notice(section: Section) {
    return feedback?.section === section ? <Notice {...feedback} /> : null;
  }

  async function submit(section: Section, action: () => Promise<string>) {
    if (busy) return;
    setBusy(section);
    setFeedback(null);
    setConfirming(false);
    try {
      const message = await action();
      setFeedback({ section, message });
      sessions.refresh();
    } catch (err) {
      setFeedback({ section, error: errorMessage(err) });
    } finally {
      setBusy(null);
    }
  }

  function saveProfile(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    void submit("profile", async () => {
      const next = await send<User>("/auth/me", "PATCH", {
        ...(name.trim() !== user.name && { name: name.trim() }),
        ...(emailChanged && {
          email: email.trim(),
          currentPassword: form.get("emailPassword"),
        }),
      });
      updateUser(next);
      setName(next.name);
      setEmail(next.email);
      return emailChanged
        ? "Đã cập nhật hồ sơ và đăng xuất các phiên khác. Lần sau, hãy đăng nhập bằng email mới."
        : "Đã lưu tên hiển thị.";
    });
  }

  function changePassword(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const currentPassword = form.get("currentPassword");
    const newPassword = form.get("newPassword");
    if (
      newPassword !== form.get("confirmPassword") ||
      newPassword === currentPassword
    ) {
      const mismatch = newPassword !== form.get("confirmPassword");
      setFeedback({
        section: "password",
        error: mismatch
          ? "Hai mật khẩu mới chưa khớp."
          : "Mật khẩu mới phải khác mật khẩu hiện tại.",
      });
      event.currentTarget
        .querySelector<HTMLInputElement>(
          mismatch ? "#confirmPassword" : "#newPassword",
        )
        ?.focus();
      return;
    }
    void submit("password", async () => {
      const next = await send<User>("/auth/password", "PATCH", {
        currentPassword,
        newPassword,
      });
      updateUser(next);
      setPasswordVersion((version) => version + 1);
      return "Đã đổi mật khẩu. Chỉ phiên đăng nhập này được giữ lại.";
    });
  }

  function revokeOthers() {
    void submit("sessions", async () => {
      const { revoked } = await send<{ revoked: number }>(
        "/auth/logout-others",
      );
      return revoked
        ? `Đã đăng xuất ${revoked} phiên khác.`
        : "Không còn phiên đăng nhập nào khác.";
    });
  }

  const { data, loading, refreshing, refresh, error } = sessions;
  return (
    <>
      <PageTitle title="Tài khoản cá nhân" />
      <div className={`grid two ${styles.forms}`}>
        <form
          className="card"
          method="post"
          onSubmit={saveProfile}
          onChange={() => setFeedback(null)}
        >
          <h2 className={styles.heading}>
            <UserRound size={20} aria-hidden /> Hồ sơ của bạn
          </h2>
          <div className={styles.identity}>
            <Avatar name={user.name} />
            <div>
              <strong>{user.name}</strong>
              <p>{roleNames[user.role]}</p>
            </div>
          </div>
          <fieldset disabled={!!busy}>
            <div className="field">
              <label htmlFor="profile-name">Tên hiển thị</label>
              <input
                required
                id="profile-name"
                name="name"
                maxLength={80}
                autoComplete="name"
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            </div>
            <div className="field">
              <label htmlFor="profile-email">Email đăng nhập</label>
              <input
                required
                type="email"
                id="profile-email"
                name="email"
                maxLength={200}
                autoComplete="username"
                spellCheck={false}
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
            </div>
            {emailChanged && (
              <PasswordInput
                current
                id="emailPassword"
                label="Mật khẩu để đổi email"
                hint="Bạn sẽ dùng email mới để đăng nhập. Khi lưu, hệ thống sẽ đăng xuất các phiên khác."
              />
            )}
          </fieldset>
          {notice("profile")}
          <div className={styles.actions}>
            <button
              className="btn"
              disabled={!changed || !name.trim() || !!busy}
            >
              {busy === "profile" ? "Đang lưu…" : "Lưu thay đổi"}
            </button>
            {changed && (
              <button
                type="button"
                className="btn secondary"
                disabled={!!busy}
                onClick={() => {
                  setName(user.name);
                  setEmail(user.email);
                  setFeedback(null);
                }}
              >
                Hủy
              </button>
            )}
          </div>
        </form>

        <form
          className="card"
          method="post"
          onSubmit={changePassword}
          onChange={() => setFeedback(null)}
        >
          <h2 className={styles.heading}>
            <KeyRound size={20} aria-hidden /> Đổi mật khẩu
          </h2>
          <fieldset key={passwordVersion} disabled={!!busy}>
            <input
              type="hidden"
              name="username"
              autoComplete="username"
              value={user.email}
            />
            <PasswordInput
              current
              id="currentPassword"
              label="Mật khẩu hiện tại"
            />
            <PasswordInput
              id="newPassword"
              label="Mật khẩu mới"
              hint="Dùng từ 12 đến 128 ký tự, khác mật khẩu hiện tại."
            />
            <PasswordInput id="confirmPassword" label="Nhập lại mật khẩu mới" />
          </fieldset>
          <p className={styles.note}>
            Đổi mật khẩu sẽ đăng xuất các phiên khác.
          </p>
          {notice("password")}
          <div className={styles.actions}>
            <button disabled={!!busy} className="btn">
              {busy === "password" ? "Đang đổi…" : "Đổi mật khẩu"}
            </button>
          </div>
        </form>
      </div>

      <section className={`card ${styles.sessions}`}>
        <div className="row between wrap">
          <h2 className={styles.heading}>
            <Laptop size={21} aria-hidden /> Phiên đăng nhập
          </h2>
          <button
            type="button"
            className="text-action"
            onClick={() => {
              setConfirming(false);
              refresh();
            }}
            disabled={!!busy || loading || refreshing}
          >
            <RefreshCw size={16} aria-hidden />
            {refreshing ? "Đang tải…" : "Làm mới"}
          </button>
        </div>
        {loading && <p role="status">Đang kiểm tra phiên đăng nhập…</p>}
        <Notice error={error} />
        {data && !error && (
          <div className={styles.sessionInfo}>
            <div>
              <strong>
                {data.otherCount
                  ? `Có ${data.otherCount} phiên khác đang hoạt động`
                  : "Chỉ có phiên hiện tại"}
              </strong>
              <p>
                Phiên này hết hạn lúc{" "}
                <time dateTime={data.expiresAt}>
                  {new Date(data.expiresAt).toLocaleString("vi-VN", {
                    timeStyle: "short",
                    dateStyle: "short",
                  })}
                </time>
                .
              </p>
            </div>
            {data.otherCount > 0 && (
              <div className={styles.actions}>
                {confirming && (
                  <button
                    className="btn secondary"
                    onClick={() => setConfirming(false)}
                  >
                    Hủy
                  </button>
                )}
                <button
                  className={confirming ? "btn danger" : "btn secondary"}
                  disabled={!!busy || refreshing}
                  onClick={() =>
                    confirming ? revokeOthers() : setConfirming(true)
                  }
                >
                  <LogOut size={17} aria-hidden />
                  {busy === "sessions"
                    ? "Đang đăng xuất…"
                    : confirming
                      ? "Xác nhận đăng xuất các phiên khác"
                      : "Đăng xuất các phiên khác"}
                </button>
              </div>
            )}
          </div>
        )}
        {notice("sessions")}
      </section>
    </>
  );
}
