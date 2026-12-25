"use client";
import { VideoMetrics, type VideoResult } from "./video-metrics";
import { useState } from "react";
import { Download } from "lucide-react";
import { useResource, send, errorMessage } from "@/lib/api";
import { useAuth } from "@/components/shell";
import { Notice, label } from "@/components/ui";
import {
  CreateButton,
  ReportDates,
  ReportList,
  reportPeriod,
} from "./report-list";
import styles from "./reports.module.css";

type Rate = { numerator: number; denominator: number; percent: number | null };
type Measurement = {
  received: number;
  sent: number;
  deliveryRate: Rate;
  failureRate: Rate;
  handoverRate: Rate;
  automaticShareOfSent: Rate;
  reviewedShareOfSent: Rate;
  responseTime: { averageSeconds: number | null; sampleCount: number };
  counts: Record<string, number>;
};
type ReplyResult = {
  overall: Measurement;
  channels: (Measurement & {
    channel: string;
    modes: (Measurement & { mode: string })[];
  })[];
  definitions: Record<string, string>;
};
type GapResult = {
  total: number;
  groups: {
    channel: string;
    ruleId: string | null;
    reason: string;
    count: number;
    share: Rate;
  }[];
  suggestions: {
    channel: string;
    reason: string;
    count: number;
    question: string;
  }[];
  definitions: string;
};
type Report = {
  id: string;
  kind: string;
  status: string;
  createdAt: string;
  job?: { error: string | null };
  input: {
    period: { from: string; to: string };
    channel?: string;
    capturedAt: string;
  };
  result: (ReplyResult | GapResult | VideoResult) | null;
};
type Uncertain = { id: string; type: string };
const channelLabels: Record<string, string> = {
  ALL: "Tất cả",
  COMMENT: "Bình luận",
  MESSENGER: "Messenger",
};
const outcomeLabels: Record<string, string> = {
  KEYWORD_CONFLICT: "Xung đột luật",
  KNOWLEDGE_CONFLICT: "Nguồn mâu thuẫn",
  MISSING_APPROVED_SOURCES: "Thiếu nguồn đã duyệt",
  AI_NOT_PASSED: "AI chưa đạt",
  SENT: "Đã gửi",
  UNCERTAIN: "Chưa rõ kết quả gửi",
  FAILED: "Gửi thất bại",
  SKIPPED: "Bỏ qua",
  REJECTED: "Từ chối",
  NEEDS_HUMAN: "Cần người xử lý",
  PENDING_APPROVAL: "Chờ duyệt",
  PROCESSING: "Đang xử lý",
};
const sendTypes: Record<string, string> = {
  POST: "Bài viết",
  PR: "Bình luận PR",
  REPLY: "Phản hồi bình luận",
  ADVICE: "Tư vấn",
  GREETING: "Lời chào Messenger",
};
const percentage = (rate: Rate) =>
  rate.percent === null
    ? "Chưa đủ dữ liệu"
    : `${rate.percent}% (${rate.numerator}/${rate.denominator})`;
function ReplyChannel({ row }: { row: ReplyResult["channels"][number] }) {
  const channel = channelLabels[row.channel] ?? "Kênh khác";
  if (row.received === 0)
    return <p className="hint">{channel} không có yêu cầu trong kỳ.</p>;
  return (
    <div className="comment">
      <h4>{channel}</h4>
      <p>
        Thất bại {percentage(row.failureRate)} · Chuyển người duyệt{" "}
        {percentage(row.handoverRate)}
      </p>
      {row.sent > 0 && (
        <p>
          Gửi tự động {percentage(row.automaticShareOfSent)} · Qua duyệt{" "}
          {percentage(row.reviewedShareOfSent)}
        </p>
      )}
      <p>
        Chờ duyệt {row.counts.PENDING_REVIEW} · Chưa rõ kết quả{" "}
        {row.counts.UNCERTAIN} · Đang xếp hàng {row.counts.QUEUED}
      </p>
      {row.modes
        .filter((mode) => mode.received > 0)
        .map((mode) => (
          <p key={mode.mode}>
            {label(mode.mode)} · Đã nhận {mode.received} · Đã gửi {mode.sent} ·
            Tỷ lệ gửi {percentage(mode.deliveryRate)}
          </p>
        ))}
    </div>
  );
}
function ReplyMetrics({ result }: { result: ReplyResult }) {
  const { overall, channels } = result;
  const { averageSeconds, sampleCount } = overall.responseTime;
  return (
    <>
      {overall.received === 0 ? (
        <p>Không có yêu cầu tư vấn trong kỳ.</p>
      ) : (
        <>
          <div className={styles.metrics}>
            <div className="report-metrics">
              <div className="report-value">
                Đã nhận<strong>{overall.received}</strong>
              </div>
              <div className="report-value">
                Đã gửi<strong>{overall.sent}</strong>
              </div>
              <div className="report-value">
                Tỷ lệ gửi<strong>{percentage(overall.deliveryRate)}</strong>
              </div>
              <div className="report-value">
                Thời gian phản hồi trung bình
                <strong>
                  {averageSeconds === null
                    ? "Chưa đủ dữ liệu"
                    : `${averageSeconds} giây`}
                </strong>
                {sampleCount > 0 && <small>{sampleCount} mẫu thời gian</small>}
              </div>
            </div>
          </div>
          {channels.map((row) => (
            <ReplyChannel key={row.channel} row={row} />
          ))}
        </>
      )}
      <details>
        <summary>Cách tính và phạm vi số liệu</summary>
        <p>
          Chỉ tính yêu cầu tư vấn nhận trong kỳ của trang, không gồm lời chào
          mẫu. Mỗi yêu cầu được ghi nhận một lần theo trạng thái lúc lập báo
          cáo.
        </p>
        <p>
          Tỷ lệ gửi, thất bại và chuyển người tính trên tổng yêu cầu. Tỷ lệ tự
          động và qua duyệt tính trên số phản hồi đã gửi.
        </p>
        <p>
          Thời gian phản hồi tính từ khi nhận đến lúc bắt đầu lần gửi thành
          công, chỉ tính các mẫu đủ cả hai mốc thời gian.
        </p>
      </details>
    </>
  );
}
function GapMetrics({ result }: { result: GapResult }) {
  // Group by the customer-facing outcome. The export retains the individual rules.
  const groups = new Map<
    string,
    { channel: string; reason: string; count: number }
  >();
  for (const row of result.groups) {
    const key = row.channel + "/" + row.reason;
    groups.set(key, {
      channel: row.channel,
      reason: row.reason,
      count: (groups.get(key)?.count ?? 0) + row.count,
    });
  }
  return (
    <>
      <p>
        {result.total === 0 ? "Không có" : result.total} yêu cầu tư vấn trong
        kỳ.
      </p>
      {Array.from(groups, ([key, { channel, reason, count }]) => (
        <div className="comment" key={key}>
          <strong>
            {channelLabels[channel]} · {outcomeLabels[reason] ?? "Kết quả khác"}
          </strong>
          <p>
            {count} yêu cầu ·{" "}
            {percentage({
              numerator: count,
              denominator: result.total,
              percent: result.total
                ? Math.round((count / result.total) * 10000) / 100
                : null,
            })}
          </p>
        </div>
      ))}
      {!!result.suggestions.length && <h4>Gợi ý câu hỏi cần bổ sung nguồn</h4>}
      {result.suggestions.map((item, index) => (
        <div className="comment" key={index}>
          <strong>
            {channelLabels[item.channel]} ·{" "}
            {outcomeLabels[item.reason] ?? "Kết quả khác"}
          </strong>
          <p>{item.question}</p>
          <small>{item.count} yêu cầu liên quan</small>
        </div>
      ))}
      <details>
        <summary>Cách tính và phạm vi số liệu</summary>
        <p>
          Mỗi yêu cầu được tính một lần theo kênh và kết quả tại thời điểm ghi
          nhận. Tải số liệu để xem chi tiết theo từng luật.
        </p>
        <p>
          Gợi ý câu hỏi cần được biên tập và bổ sung nguồn trước khi sử dụng.
        </p>
      </details>
    </>
  );
}

const kinds: Record<string, string> = {
  "reply-effectiveness": "Hiệu quả phản hồi",
  "knowledge-gaps": "Hiệu quả luật và khoảng trống tri thức",
  "video-effectiveness": "Hiệu quả video",
};

function SpecialtyDetail({
  report,
  editor,
  refresh,
}: {
  report: Report;
  editor: boolean;
  refresh: () => void;
}) {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function retry() {
    setBusy(true);
    setError("");
    try {
      await send(`/specialty-reports/${report.id}/retry`);
      refresh();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <Notice error={error || report.job?.error || ""} />
      {report.result &&
        (report.kind === "video-effectiveness" ? (
          <VideoMetrics result={report.result as VideoResult} />
        ) : report.kind === "reply-effectiveness" ? (
          <ReplyMetrics result={report.result as ReplyResult} />
        ) : (
          <GapMetrics result={report.result as GapResult} />
        ))}
      <div className={styles.actions}>
        {report.status === "COMPLETED" && (
          <a
            className="btn secondary"
            href={`/api/specialty-reports/${report.id}/csv`}
          >
            <Download size={16} aria-hidden />
            Tải số liệu CSV
          </a>
        )}
        {report.status === "FAILED" && editor && (
          <button className="btn secondary" disabled={busy} onClick={retry}>
            {busy ? "Đang gửi…" : "Thử lại báo cáo"}
          </button>
        )}
      </div>
    </>
  );
}

function SpecialtyList({ editor }: { editor: boolean }) {
  const [kind, setKind] = useState("reply-effectiveness");
  const reports = useResource<Report[]>(
    `/specialty-reports?kind=${kind}`,
    5000,
  );
  const [message, setMessage] = useState("");
  const video = kind === "video-effectiveness";
  return (
    <div>
      <Notice message={message} />
      <ReportList
        title={kinds[kind]}
        heading={
          <select
            className={styles.kind}
            id="specialty-kind"
            aria-label="Loại báo cáo"
            value={kind}
            onChange={(event) => {
              setKind(event.target.value);
              setMessage("");
            }}
          >
            {Object.entries(kinds).map(([value, name]) => (
              <option key={value} value={value}>
                {name}
              </option>
            ))}
          </select>
        }
        empty="Chưa có báo cáo loại này."
        resources={reports}
        describe={(report) =>
          video
            ? "Video Studio và Facebook Reels"
            : !report.input.channel || report.input.channel === "ALL"
              ? kinds[kind] + " · Tất cả kênh"
              : kinds[kind] +
                " · " +
                (channelLabels[report.input.channel] || "Kênh khác")
        }
        detail={(report) => (
          <SpecialtyDetail
            report={report}
            editor={editor}
            refresh={reports.refresh}
          />
        )}
        action={
          editor && (
            <CreateButton
              title="Tạo báo cáo chuyên đề"
              onSuccess={() => {
                reports.refresh();
                setMessage("Đã yêu cầu tạo báo cáo chuyên đề.");
              }}
              request={(form) => ({
                path:
                  kind === "knowledge-gaps"
                    ? "/knowledge-gap-reports"
                    : `/${kind}-reports`,
                body: {
                  ...reportPeriod(form),
                  ...(!video && { channel: form.get("channel") }),
                },
              })}
            >
              <p className="muted">{kinds[kind]}</p>
              {!video && (
                <div className="field">
                  <label htmlFor="specialty-channel">Kênh</label>
                  <select name="channel" id="specialty-channel">
                    {Object.entries(channelLabels).map(([value, name]) => (
                      <option key={value} value={value}>
                        {name}
                      </option>
                    ))}
                  </select>
                </div>
              )}
              <ReportDates prefix="specialty" />
            </CreateButton>
          )
        }
      />
    </div>
  );
}

function Reconciliation() {
  const uncertain = useResource<Uncertain[]>("/reconciliation", 15000);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  async function check(item: Uncertain) {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const result = await send<{ status?: string }>(
        "/reconciliation/check",
        "POST",
        item,
      );
      setMessage(
        result?.status === "CONFIRMED"
          ? "Đã xác minh kết quả gửi."
          : result?.status === "NEEDS_HUMAN"
            ? "Chưa đủ bằng chứng. Cần kiểm tra trên trang hoặc hộp thư."
            : result?.status === "SERVICE_ERROR"
              ? "Chưa đọc được Facebook. Hãy kiểm tra kết nối rồi thử lại."
              : "Đã ghi nhận yêu cầu.",
      );
      uncertain.refresh();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }
  if (!uncertain.data?.length && !uncertain.error && !message && !error)
    return null;
  return (
    <section className="card">
      <h2>Lượt gửi cần đối soát</h2>
      <Notice error={error || uncertain.error} message={message} />
      {uncertain.data?.map((item) => (
        <div className="row between wrap comment" key={item.type + item.id}>
          <strong>{sendTypes[item.type]}</strong>
          <button
            className="btn secondary small"
            disabled={busy}
            onClick={() => check(item)}
          >
            Kiểm tra bằng chứng trên Facebook
          </button>
        </div>
      ))}
    </section>
  );
}

export default function SpecialtyReports() {
  const user = useAuth();
  return (
    <div className="stack">
      <SpecialtyList
        editor={user?.role === "ADMIN" || user?.role === "EDITOR"}
      />
      {user?.role === "ADMIN" && <Reconciliation />}
    </div>
  );
}
