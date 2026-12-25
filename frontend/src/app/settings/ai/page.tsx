"use client";

import Link from "next/link";
import { RefreshCw, ArrowRight, ChartColumn } from "lucide-react";
import { useResource } from "@/lib/api";
import { Notice, PageTitle } from "@/components/ui";
import { UsageDashboard } from "./usage";
import { modelPurpose } from "./metrics";
import styles from "./usage.module.css";

type AIStatus = {
  provider: "ollama" | "gemini";
  allowCloud: boolean;
  timeoutMs: number;
  latencyMs: number;
  models: { name: string; ready: boolean }[];
  errorCode: string | null;
};

const errors: Record<string, string> = {
  LOCAL_UNAVAILABLE:
    "Không kết nối được với máy cá nhân. Hãy kiểm tra dịch vụ AI và đường truyền.",
  LOCAL_TIMEOUT: "Máy cá nhân phản hồi chậm. Hãy thử lại sau.",
  LOCAL_UNAUTHORIZED:
    "Quản trị viên cần kiểm tra lại quyền kết nối với máy cá nhân.",
  LOCAL_NOT_CONFIGURED: "Chưa thiết lập kết nối với máy cá nhân.",
  LOCAL_INVALID_RESPONSE: "Dịch vụ AI trả về dữ liệu không hợp lệ.",
  LOCAL_MODEL_MISSING:
    "Một hoặc nhiều mô hình chưa sẵn sàng. Hãy kiểm tra bản cài đặt trên máy cá nhân.",
  LOCAL_BUSY: "Máy cá nhân đang bận. Hãy thử lại sau.",
  LOCAL_INFERENCE_ERROR:
    "Dịch vụ AI trên máy cá nhân không xử lý được yêu cầu.",
};

function LocalModels({ status }: { status: AIStatus }) {
  const { errorCode, models, latencyMs, provider, allowCloud, timeoutMs } =
    status;
  const verified = !errorCode || errorCode === "LOCAL_MODEL_MISSING";
  return (
    <section className={`card ${styles.status}`}>
      <div className="row wrap between">
        <h2>AI trên máy cá nhân</h2>
        <Link className="text-action" href="/knowledge/documents#embeddings">
          Xem nguồn tri thức <ArrowRight size={16} aria-hidden />
        </Link>
      </div>
      {errorCode && (
        <Notice
          error={errors[errorCode] || "Không kiểm tra được dịch vụ AI."}
        />
      )}
      <div className={styles.functions} aria-live="polite">
        {models.map(({ name, ready }) => (
          <div key={name}>
            <strong>{modelPurpose(name)}</strong>
            {!verified ? (
              <span className="badge warn">Chưa xác minh</span>
            ) : ready ? (
              <span className="badge good">Sẵn sàng</span>
            ) : (
              <span className="badge danger">Chưa sẵn sàng</span>
            )}
          </div>
        ))}
      </div>
      {provider === "gemini" && !allowCloud && (
        <Notice error="Gemini đang được ưu tiên nhưng chưa được cấp quyền hoặc chưa thiết lập kết nối. Câu hỏi cần người xử lý." />
      )}
      <p className="hint">Nếu AI gặp lỗi, phản hồi cần người duyệt.</p>
      <details>
        <summary>Thiết lập hỏi đáp và kết nối</summary>
        <dl className={styles.config}>
          <div>
            <dt>Ưu tiên trả lời bằng</dt>
            <dd>{provider === "ollama" ? "Máy cá nhân" : "Gemini"}</dd>
          </div>
          <div>
            <dt>Thời gian chờ máy cá nhân</dt>
            <dd>{(timeoutMs / 1000).toLocaleString("vi-VN")} giây</dd>
          </div>
          {verified && (
            <div>
              <dt>Thời gian kiểm tra kết nối</dt>
              <dd>{latencyMs.toLocaleString("vi-VN")} ms</dd>
            </div>
          )}
          <div>
            <dt>Gemini trên đám mây</dt>
            <dd>{allowCloud ? "Có điều kiện" : "Đã tắt"}</dd>
          </div>
        </dl>
        <p className="hint">
          {allowCloud
            ? "Chỉ câu hỏi được phép mới dùng Gemini. Trang này chỉ kiểm tra kết nối với máy cá nhân."
            : "Câu hỏi trong mục hỏi đáp không được chuyển đến Gemini."}
        </p>
      </details>
    </section>
  );
}

export default function AIStatusPage() {
  const { data, error, loading, refreshing, refresh } = useResource<AIStatus>(
    "/ai/status",
    15000,
  );
  return (
    <>
      <PageTitle title="Trạng thái AI">
        <div className="row wrap">
          <a href="#usage" className="btn secondary">
            <ChartColumn size={16} aria-hidden /> Xem thống kê
          </a>
          <button
            type="button"
            className="btn secondary"
            disabled={loading || refreshing}
            aria-busy={refreshing}
            onClick={refresh}
          >
            <RefreshCw size={16} aria-hidden /> Kiểm tra lại
          </button>
        </div>
      </PageTitle>
      {loading ? (
        <p role="status">Đang kiểm tra kết nối với máy cá nhân…</p>
      ) : error || !data ? (
        <Notice
          error={error || "Không đọc được trạng thái AI. Hãy kiểm tra lại."}
        />
      ) : (
        <LocalModels status={data} />
      )}
      <UsageDashboard />
    </>
  );
}
