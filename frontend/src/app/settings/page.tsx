"use client";
import Link from "next/link";
import { ArrowRight, ShieldCheck, Workflow } from "lucide-react";
import { PublicLinks } from "@/components/brand";
import styles from "./settings.module.css";
import { useState } from "react";
import { useAuth } from "@/components/shell";
import { useResource, send, errorMessage } from "@/lib/api";
import type { Settings } from "@/lib/types";
import { PageTitle, Notice } from "@/components/ui";
import { FacebookSettings } from "@/components/facebook";
export default function SettingsPage() {
  const { data, error, refresh } = useResource<Settings>("/settings");
  const user = useAuth();
  const [busy, setBusy] = useState(false);
  const [actionError, setError] = useState("");
  const [message, setMessage] = useState("");
  return (
    <>
      <PageTitle
        title="Cài đặt xử lý"
        description="Quản lý quy trình kiểm duyệt và kết nối của không gian làm việc."
      >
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
            {data && (
              <form
                key={JSON.stringify(data)}
                onSubmit={async (e) => {
                  e.preventDefault();
                  const f = new FormData(e.currentTarget);
                  setBusy(true);
                  setError("");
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
                  <p className="notice info">
                    Ngưỡng hiện tại là {data.negativeThreshold} bình luận tiêu
                    cực trong {data.windowMinutes} phút.
                  </p>
                  <button className="btn">
                    {busy ? "Đang lưu…" : "Lưu cài đặt"}
                  </button>
                </fieldset>
                {user?.role !== "ADMIN" && (
                  <p className="hint mt">
                    Chỉ quản trị viên được thay đổi cài đặt.
                  </p>
                )}
              </form>
            )}
          </section>
          <section className="card">
            <h2 className="row">
              <span className={styles.icon}>
                <ShieldCheck size={18} aria-hidden />
              </span>{" "}
              Quy tắc đang áp dụng
            </h2>
            <div className={styles.rules}>
              <p>
                <strong>Bài PR</strong> chỉ được tự duyệt khi đủ nội dung, qua
                kiểm tra AI và có rủi ro thấp. Ảnh phải tải được và được AI kiểm
                tra trực tiếp, xác nhận phù hợp.
              </p>
              <p>
                <strong>Bình luận mô phỏng</strong> chỉ được tự trả lời nếu tích
                cực hoặc trung tính và không nhạy cảm. Các trường hợp khác
                chuyển người duyệt.
              </p>
              <p>
                <strong>Khủng hoảng</strong> có thể phát cảnh báo ngay từ một
                dấu hiệu nghiêm trọng. Thông cáo luôn cần người duyệt.
              </p>
              <p>
                <strong>Khi AI gặp lỗi</strong>, hệ thống dừng tự duyệt. Bạn có
                thể xem lỗi và thử lại khi dịch vụ sẵn sàng.
              </p>
            </div>
            <p className="hint">
              Dù ảnh đã tải được, người duyệt vẫn cần kiểm tra thủ công nếu nghi
              ngờ ảnh không phù hợp.
            </p>
          </section>
        </div>
        <div className="stack">
          <FacebookSettings />
          <section className="card">
            <h2>Tài khoản</h2>
            <div className="row between wrap">
              <div>
                <strong>{user?.name}</strong>
                <p className="hint">
                  {user &&
                    {
                      ADMIN: "Quản trị viên",
                      EDITOR: "Biên tập viên",
                      REVIEWER: "Người duyệt",
                    }[user.role]}
                </p>
              </div>
              <Link href="/planning" className={styles.link}>
                Xem lịch đăng <ArrowRight size={16} aria-hidden />
              </Link>
            </div>
            <hr className="divider" />
            <PublicLinks />
          </section>
        </div>
      </div>
    </>
  );
}
