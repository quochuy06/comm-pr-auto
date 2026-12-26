"use client";
import Link from "next/link";
import { ChevronRight, ShieldCheck, Workflow } from "lucide-react";
import { PublicLinks } from "@/components/brand";
import styles from "./settings.module.css";
import { useState } from "react";
import { roleNames, useAuth } from "@/components/shell";
import { useResource, send, errorMessage } from "@/lib/api";
import type { Settings } from "@/lib/types";
import { PageTitle, Notice } from "@/components/ui";
import { FacebookSettings } from "@/components/facebook";
export default function SettingsPage() {
  const { data, error, loading, refresh } = useResource<Settings>("/settings");
  const user = useAuth();
  const role = user && roleNames[user.role];
  const [busy, setBusy] = useState(false);
  const [actionError, setError] = useState("");
  const [message, setMessage] = useState("");
  return (
    <>
      <PageTitle title="Cài đặt xử lý">
        <Link href="/settings/automation" className="btn secondary">
          <Workflow size={18} aria-hidden />
          Tự động hóa
        </Link>
      </PageTitle>
      <Notice error={actionError || error} message={message} />
      <div className={styles.columns}>
        <div className="stack">
          <section className="card">
            <h2>Xử lý nội dung</h2>
            {loading && <p role="status">Đang tải cài đặt…</p>}
            {error && (
              <button className="btn secondary" type="button" onClick={refresh}>
                Thử lại
              </button>
            )}
            {data && (
              <form
                key={JSON.stringify(data)}
                onSubmit={async (e) => {
                  e.preventDefault();
                  const f = new FormData(e.currentTarget);
                  setBusy(true);
                  setError("");
                  setMessage("");
                  try {
                    await send("/settings", "PATCH", {
                      mode: f.get("mode"),
                      negativeThreshold: Number(f.get("negativeThreshold")),
                      windowMinutes: Number(f.get("windowMinutes")),
                    });
                    setMessage("Đã cập nhật cài đặt.");
                    refresh();
                  } catch (err) {
                    setError(errorMessage(err));
                  } finally {
                    setBusy(false);
                  }
                }}
              >
                <fieldset disabled={user?.role !== "ADMIN" || busy}>
                  <div className="field">
                    <label htmlFor="mode">Chế độ</label>
                    <select id="mode" name="mode" defaultValue={data.mode}>
                      <option value="CONDITIONAL">Tự động có điều kiện</option>
                      <option value="MANUAL">Luôn chuyển người duyệt</option>
                    </select>
                  </div>
                  <h3>Ngưỡng cảnh báo</h3>
                  <div className={styles.thresholds}>
                    <div className="field">
                      <label htmlFor="negativeThreshold">
                        Số bình luận tiêu cực
                      </label>
                      <input
                        id="negativeThreshold"
                        name="negativeThreshold"
                        type="number"
                        min={2}
                        max={50}
                        defaultValue={data.negativeThreshold}
                        required
                      />
                    </div>
                    <div className="field">
                      <label htmlFor="windowMinutes">Trong vòng (phút)</label>
                      <input
                        id="windowMinutes"
                        name="windowMinutes"
                        type="number"
                        min={1}
                        max={1440}
                        defaultValue={data.windowMinutes}
                        required
                      />
                    </div>
                  </div>
                  {user?.role === "ADMIN" && (
                    <button className="btn">
                      {busy ? "Đang lưu…" : "Lưu cài đặt"}
                    </button>
                  )}
                </fieldset>
                {user?.role !== "ADMIN" && (
                  <p className="hint mt">
                    Chỉ quản trị viên được thay đổi cài đặt.
                  </p>
                )}
              </form>
            )}
          </section>
          <details className="card">
            <summary>
              <span className={styles.icon}>
                <ShieldCheck size={18} aria-hidden />
              </span>{" "}
              Quy tắc đang áp dụng
            </summary>
            <div className={styles.rules}>
              <p>
                <strong>Bài PR</strong> chỉ được tự duyệt ở chế độ có điều kiện
                khi rủi ro thấp và AI xác nhận cả nội dung lẫn ảnh đều phù hợp.
                Nếu còn nghi ngờ, hãy kiểm tra lại ảnh.
              </p>
              <p>
                <strong>Khủng hoảng</strong> có thể phát cảnh báo ngay từ một
                dấu hiệu nghiêm trọng. Thông cáo luôn cần người duyệt.
              </p>
              <p>
                <strong>Khi AI gặp lỗi</strong>, hệ thống dừng tự duyệt.
              </p>
            </div>
          </details>
        </div>
        <div className="stack">
          <FacebookSettings />
          <section className="card">
            <div className="row between wrap">
              <h2>Tài khoản</h2>
              <div>
                <strong>{user?.name || role}</strong>
                {user?.name && user.name !== role && (
                  <p className="hint">{role}</p>
                )}
              </div>
            </div>
            <Link href="/account" className={styles.link}>
              Quản lý tài khoản cá nhân <ChevronRight size={16} aria-hidden />
            </Link>
            <hr className="divider" />
            <PublicLinks showLogin={false} />
          </section>
        </div>
      </div>
    </>
  );
}
