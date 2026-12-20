"use client";

import { useState } from "react";
import { Badge, PageTitle } from "@/components/ui";

// Synthetic C01 from HUY-AI03. Preview controls never change server policy.
const examples = {
  success: {
    label: "Thành công",
    telemetry: { model: "qwen3:4b-instruct", latencyMs: 2800 },
    callback: {
      status: "SUCCEEDED",
      result: { reply: "Có, Hiên mở cửa từ 7h đến 21h mỗi ngày." },
    },
    expectedDecision: "PENDING_APPROVAL",
  },
  offline: {
    label: "Mất kết nối",
    telemetry: { model: null, latencyMs: 125 },
    callback: {
      status: "FAILED",
      error: {
        code: "LOCAL_UNAVAILABLE",
        message: "Không kết nối được với AI local.",
      },
    },
    expectedDecision: "NEEDS_HUMAN",
  },
  timeout: {
    label: "Quá thời gian chờ",
    telemetry: { model: null, latencyMs: 15000 },
    callback: {
      status: "FAILED",
      error: { code: "LOCAL_TIMEOUT", message: "AI local quá thời gian chờ." },
    },
    expectedDecision: "NEEDS_HUMAN",
  },
};

export default function AIStatusPage() {
  const [model, setModel] = useState("qwen3:4b-instruct");
  const [scenario, setScenario] = useState<keyof typeof examples>("success");
  const { telemetry, callback, expectedDecision } = examples[scenario];
  const cloud = model === "gemini";
  return (
    <>
      <PageTitle
        title="Trạng thái AI"
        description="Xem cách hệ thống xử lý một bình luận khi AI phản hồi, mất kết nối hoặc quá hạn."
      />
      <div className="notice info">
        <strong>Dữ liệu mô phỏng.</strong> Lựa chọn chỉ áp dụng cho bản xem
        trước. Trang này không gọi AI, lưu cấu hình hay gửi phản hồi.
      </div>
      <div className="grid two">
        <section className="card">
          <h2>Thiết lập bản xem trước</h2>
          <div className="field">
            <label htmlFor="model">Mô hình trả lời</label>
            <select
              id="model"
              value={model}
              onChange={(event) => setModel(event.target.value)}
            >
              <option value="qwen3:4b-instruct">
                Qwen3 4B Instruct · Ollama
              </option>
              <option value="gemini">Gemini · Google Cloud</option>
            </select>
          </div>
          <div className="field">
            <label htmlFor="scenario">Tình huống trên laptop</label>
            <select
              id="scenario"
              disabled={cloud}
              value={scenario}
              onChange={(event) =>
                setScenario(event.target.value as keyof typeof examples)
              }
            >
              {Object.entries(examples).map(([key, example]) => (
                <option key={key} value={key}>
                  {example.label}
                </option>
              ))}
            </select>
          </div>
          <p className="hint">
            BGE-M3 tìm đoạn FAQ liên quan. Qwen3 soạn bản nháp trong thời gian
            chờ tối đa 15 giây. Mỗi yêu cầu cần người duyệt trước khi gửi.
          </p>
        </section>
        <section className="card" aria-live="polite" aria-atomic="true">
          <div className="row wrap between">
            <h2>Yêu cầu C01</h2>
            <Badge value={cloud ? "NEEDS_HUMAN" : expectedDecision} />
          </div>
          <p>Tối thứ Bảy 8 giờ ghé Hiên còn mở không ạ?</p>
          {cloud ? (
            <div className="notice info">
              Tác vụ này chưa được phép chuyển dữ liệu lên cloud. Chuyển người
              xử lý. Không gọi Gemini.
            </div>
          ) : (
            <>
              <div className="row wrap">
                <Badge value={callback.status} />
                <span>{telemetry.latencyMs.toLocaleString("vi-VN")} ms</span>
                <span className="muted">
                  {telemetry.model ?? "Không có kết quả từ mô hình"}
                </span>
              </div>
              {"error" in callback ? (
                <div className="notice error mt">
                  <strong>{callback.error.code}</strong>
                  <p>
                    {callback.error.message} Chuyển người xử lý, không tự gửi.
                  </p>
                  <small>
                    {scenario === "offline"
                      ? "Kiểm tra kết nối với laptop trước khi thử lại."
                      : "Bỏ qua kết quả đến muộn để tránh phản hồi trùng."}
                  </small>
                </div>
              ) : (
                <div className="mt">
                  <strong>Bản nháp</strong>
                  <p>{callback.result.reply}</p>
                  <p className="hint">
                    Nguồn FAQ · Giờ mở cửa Hiên Cà Phê · Phiên bản 2
                  </p>
                </div>
              )}
            </>
          )}
        </section>
      </div>
    </>
  );
}
