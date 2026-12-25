"use client";

import Link from "next/link";
import { RefreshCw, ArrowRight, ChartColumn } from "lucide-react";
import { useResource } from "@/lib/api";
import { Notice, PageTitle } from "@/components/ui";
import { UsageDashboard } from "./usage";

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
    "Không kết nối được với laptop. Kiểm tra Ollama và đường truyền riêng.",
  LOCAL_TIMEOUT:
    "Laptop không phản hồi kịp. Kiểm tra tải trên máy rồi thử lại.",
  LOCAL_UNAUTHORIZED:
    "Xác thực thất bại. Quản trị viên cần kiểm tra khóa kết nối với laptop.",
  LOCAL_NOT_CONFIGURED: "Máy chủ chưa cấu hình kết nối với laptop.",
  LOCAL_INVALID_RESPONSE: "Dịch vụ trên laptop trả về dữ liệu không hợp lệ.",
  LOCAL_MODEL_MISSING:
    "Laptop còn thiếu mô hình hoặc phiên bản BGE-M3 chưa đúng. Hãy kiểm tra các mô hình đã cài trong Ollama.",
  LOCAL_BUSY: "Laptop đang bận. Vui lòng kiểm tra lại sau.",
  LOCAL_INFERENCE_ERROR:
    "Ollama không xử lý được yêu cầu. Kiểm tra dịch vụ trên laptop.",
};

function LocalModels({ status }: { status: AIStatus }) {
  const { errorCode, models, latencyMs } = status;
  const verified = !errorCode || errorCode === "LOCAL_MODEL_MISSING";
  return (
    <section className="card">
      <h2>Ollama trên laptop</h2>
      {errorCode && (
        <Notice error={errors[errorCode] || "Không kiểm tra được Ollama."} />
      )}
      {models.map(({ name, ready }) => (
        <div className="workflow-item row wrap between" key={name}>
          <div>
            <strong>{name}</strong>
            <div className="muted">
              {name === "bge-m3"
                ? "Tìm kiếm theo ngữ nghĩa"
                : "Phân loại và soạn phản hồi"}
            </div>
          </div>
          {!verified ? (
            <span className="badge warn">Chưa xác minh</span>
          ) : ready ? (
            <span className="badge good">Sẵn sàng</span>
          ) : (
            <span className="badge danger">Chưa sẵn sàng</span>
          )}
        </div>
      ))}
      {verified && (
        <p className="hint">
          Thời gian kiểm tra · {latencyMs.toLocaleString("vi-VN")} ms
        </p>
      )}
    </section>
  );
}

export default function AIStatusPage() {
  const { data, error, loading, refresh } = useResource<AIStatus>(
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
            disabled={loading}
            onClick={refresh}
          >
            <RefreshCw size={16} aria-hidden /> Kiểm tra lại
          </button>
        </div>
      </PageTitle>
      {loading ? (
        <p role="status">Đang kiểm tra kết nối với laptop…</p>
      ) : error || !data ? (
        <Notice
          error={error || "Không đọc được trạng thái AI. Hãy kiểm tra lại."}
        />
      ) : (
        <div className="grid two" aria-live="polite">
          <LocalModels status={data} />
          <section className="card">
            <h2>Cấu hình máy chủ</h2>
            <div className="row wrap between">
              <span>Mô hình ưu tiên cho hỏi đáp</span>
              <strong>
                {data.provider === "ollama" ? "Qwen3 4B Instruct" : "Gemini"}
              </strong>
            </div>
            <div className="row wrap between workflow-item">
              <span>Thời gian chờ trên laptop</span>
              <strong>
                {(data.timeoutMs / 1000).toLocaleString("vi-VN")} giây
              </strong>
            </div>
            <div className="row wrap between workflow-item">
              <span>Gemini trên đám mây</span>
              <span className="badge">
                {data.allowCloud ? "Có điều kiện" : "Đã tắt"}
              </span>
            </div>
            {data.provider === "gemini" && !data.allowCloud && (
              <Notice error="Máy chủ chọn Gemini nhưng chưa cho phép dùng đám mây hoặc thiếu khóa API. Yêu cầu hỏi đáp cần người xử lý." />
            )}
            <p className="hint">
              {data.allowCloud
                ? "Chỉ yêu cầu hỏi đáp được cấp phép mới có thể dùng Gemini. Trang này không kiểm tra kết nối với Gemini."
                : "Hybrid AI không chuyển nội dung sang Gemini. Các quy trình n8n khác có cấu hình riêng."}
            </p>
            <p className="mt">Nếu AI gặp lỗi, phản hồi cần người duyệt.</p>
            <Link
              className="btn secondary"
              href="/knowledge/documents#embeddings"
            >
              Xem nguồn tri thức <ArrowRight size={16} aria-hidden />
            </Link>
          </section>
        </div>
      )}
      <UsageDashboard />
    </>
  );
}
