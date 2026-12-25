import { useState } from "react";
import { RefreshCw } from "lucide-react";
import { useResource } from "@/lib/api";
import { dateTime, Empty, Notice } from "@/components/ui";
import { cost, latency, number, providerCalls, type Usage } from "./metrics";
import styles from "./usage.module.css";

const causes = new Map([
  ["LOCAL_TIMEOUT", "Ollama quá thời gian chờ"],
  ["LOCAL_UNAVAILABLE", "Mất kết nối với Ollama"],
  ["LOCAL_BUSY", "Ollama quá tải"],
  ["LOCAL_UNAUTHORIZED", "Không xác thực được kết nối với laptop"],
  ["LOCAL_NOT_CONFIGURED", "Chưa cấu hình kết nối với laptop"],
  ["LOCAL_INVALID_REQUEST", "Yêu cầu gửi tới Ollama không hợp lệ"],
  ["LOCAL_INVALID_RESPONSE", "Dữ liệu từ Ollama không hợp lệ"],
  ["LOCAL_MODEL_MISSING", "Thiếu mô hình trên laptop"],
  ["LOCAL_INFERENCE_ERROR", "Ollama xử lý thất bại"],
  ["CLOUD_TIMEOUT", "Gemini quá thời gian chờ"],
  ["CLOUD_UNAVAILABLE", "Không gọi được Gemini"],
  ["CLOUD_INVALID_RESPONSE", "Dữ liệu từ Gemini không hợp lệ"],
]);

function Reasons({ title, items }: { title: string; items: Usage["errors"] }) {
  return (
    <div>
      <h3>{title}</h3>
      {items.length === 0 && <span className="muted">Không phát sinh</span>}
      {items.map(({ code, count }) => (
        <div className="row between workflow-item" key={code}>
          <div>{causes.get(code) ?? "Lỗi khác"}</div>
          <strong>{number(count)}</strong>
        </div>
      ))}
    </div>
  );
}

function UsageSummary({ data }: { data: Usage }) {
  const { totals, models } = data;
  const { ollama, gemini } = providerCalls(models);
  return (
    <>
      <dl className={styles.summary}>
        <div>
          <dt>Tổng lượt gọi</dt>
          <dd>{number(totals.calls)}</dd>
          <span className="badge good">
            {number(totals.succeeded)} thành công
          </span>{" "}
          <span className={`badge ${totals.failed ? "danger" : ""}`}>
            {number(totals.failed)} lỗi
          </span>
        </div>
        <div>
          <dt>Độ trễ trung bình</dt>
          <dd>{latency(totals.avgLatencyMs)}</dd>
          <span className="hint">Gồm cả lượt lỗi</span>
        </div>
        <div>
          <dt>Chuyển dự phòng</dt>
          <dd>{number(totals.fallbacks)}</dd>
          <span className="hint">Tính riêng từng lần gọi lại</span>
        </div>
        <div>
          <dt>Chi phí ước tính</dt>
          <dd>{cost(totals.estimatedCostUsd)}</dd>
        </div>
      </dl>
      <div className="row wrap between">
        <span>
          <i className={styles.local} />
          Ollama · Máy cá nhân <strong>{number(ollama)}</strong>
        </span>
        <span>
          <i className={styles.cloud} />
          Gemini · Đám mây <strong>{number(gemini)}</strong>
        </span>
      </div>
      <div className={styles.bar} aria-hidden>
        <div className={styles.local} style={{ flex: ollama }} />
        <div className={styles.cloud} style={{ flex: gemini }} />
      </div>
      <details>
        <summary>Chi tiết theo mô hình</summary>
        {models.map((model) => (
          <div
            className={styles.model}
            key={model.provider + "/" + model.model}
          >
            <div>
              <strong>{model.model}</strong>
              <span className="muted block">
                {model.provider === "ollama" ? "Ollama" : "Gemini"}
              </span>
            </div>
            <dl>
              <div>
                <dt>Lượt gọi</dt>
                <dd>{number(model.calls)}</dd>
              </div>
              <div>
                <dt>Thành công</dt>
                <dd>{number(model.succeeded)}</dd>
              </div>
              <div>
                <dt>Lỗi</dt>
                <dd>{number(model.failed)}</dd>
              </div>
              <div>
                <dt>Dự phòng</dt>
                <dd>{number(model.fallbacks)}</dd>
              </div>
              <div>
                <dt>Trung bình</dt>
                <dd>{latency(model.avgLatencyMs)}</dd>
              </div>
              <div>
                <dt>Ước tính</dt>
                <dd>{cost(model.estimatedCostUsd)}</dd>
              </div>
            </dl>
          </div>
        ))}
        <p className="hint">
          Tính cả lượt tạo vector. Khi xảy ra lỗi, thống kê ghi nhận mô hình đã
          thử gọi. Chỉ ước tính chi phí khi đủ số token và đơn giá cho mọi lượt
          trong nhóm.
        </p>
      </details>
      {(data.errors.length > 0 || data.fallbackReasons.length > 0) && (
        <div className="grid two mt">
          <Reasons title="Lượt lỗi theo nguyên nhân" items={data.errors} />
          <Reasons title="Lý do chuyển dự phòng" items={data.fallbackReasons} />
        </div>
      )}
    </>
  );
}

function Period({ days }: { days: number }) {
  const { data, loading, error, refresh } = useResource<Usage>(
    `/ai/usage?days=${days}`,
    60000,
  );
  if (loading) return <p role="status">Đang tải thống kê…</p>;
  if (error || !data || data.days !== days)
    return (
      <>
        <Notice
          error={error || "Không đọc được thống kê trong khoảng đã chọn."}
        />
        <button className="btn secondary small" onClick={refresh}>
          Thử lại
        </button>
      </>
    );
  return (
    <>
      <div className="row between wrap mb">
        <span className="muted compact">
          {dateTime(data.from)} – {dateTime(data.to)}
        </span>
        <button className="btn secondary small" onClick={refresh}>
          <RefreshCw size={14} aria-hidden /> Cập nhật thống kê
        </button>
      </div>
      {data.totals.calls === 0 ? (
        <Empty>Chưa ghi nhận lượt gọi Hybrid AI trong khoảng này.</Empty>
      ) : (
        <UsageSummary data={data} />
      )}
    </>
  );
}

export function UsageDashboard() {
  const [days, setDays] = useState(7);
  return (
    <section
      id="usage"
      className={`card mt ${styles.dashboard}`}
      aria-labelledby="usage-heading"
    >
      <div className="row between wrap mb">
        <h2 id="usage-heading">Thống kê sử dụng AI</h2>
        <div
          className={styles.range}
          role="group"
          aria-label="Khoảng thời gian gần nhất"
        >
          {[1, 7, 30].map((value) => (
            <button
              key={value}
              type="button"
              aria-pressed={days === value}
              onClick={() => setDays(value)}
            >
              {value === 1 ? "24 giờ" : `${value} ngày`}
            </button>
          ))}
        </div>
      </div>
      <Period key={days} days={days} />
    </section>
  );
}
