"use client";
import { VideoMetrics, type VideoResult } from "./video-metrics";
import { useState } from "react";
import { useResource, send, errorMessage } from "@/lib/api";
import { useAuth } from "@/components/shell";
import { Badge, Empty, Notice, dateTime } from "@/components/ui";

type Rate = { numerator: number; denominator: number; percent: number | null };
type Measurement = { received: number; sent: number; deliveryRate: Rate; failureRate: Rate; handoverRate: Rate;
  automaticShareOfSent: Rate; reviewedShareOfSent: Rate;
  responseTime: { averageSeconds: number | null; sampleCount: number }; counts: Record<string, number> };
type ReplyResult = { overall: Measurement; channels: (Measurement & { channel: string; modes: (Measurement & { mode: string })[] })[];
  definitions: Record<string, string> };
type GapResult = { total: number; groups: { channel: string; ruleId: string | null; reason: string; count: number; share: Rate }[];
  suggestions: { channel: string; reason: string; count: number; question: string }[]; definitions: string };
type Report = { id: string; kind: string; status: string; createdAt: string; job?: { error: string | null };
  input: { period: { from: string; to: string }; channel?: string; capturedAt: string };
  result: (ReplyResult | GapResult | VideoResult) | null };
type Uncertain = { id: string; type: string };
const channelLabels: Record<string, string> = { ALL: "Tất cả", COMMENT: "Bình luận", MESSENGER: "Messenger" };
const outcomeLabels: Record<string, string> = {
  KEYWORD_CONFLICT: "Xung đột luật", KNOWLEDGE_CONFLICT: "Nguồn mâu thuẫn", MISSING_APPROVED_SOURCES: "Thiếu nguồn đã duyệt",
  AI_NOT_PASSED: "AI chưa đạt", SENT: "Đã gửi", UNCERTAIN: "Chưa rõ kết quả gửi", FAILED: "Gửi thất bại",
  SKIPPED: "Bỏ qua", REJECTED: "Từ chối", NEEDS_HUMAN: "Cần người xử lý", PENDING_APPROVAL: "Chờ duyệt", PROCESSING: "Đang xử lý",
};
const sendTypes: Record<string, string> = { POST: "Bài viết", PR: "Comment PR", REPLY: "Phản hồi bình luận", ADVICE: "Tư vấn", GREETING: "Lời chào Messenger" };
const percentage = (rate: Rate) => rate.percent === null ? "Chưa đủ dữ liệu" : `${rate.percent}% (${rate.numerator}/${rate.denominator})`;
function ReplyMetrics({ result }: { result: ReplyResult }) {
  return <>
    <div className="grid two">
      <div className="comment">Đã nhận<strong className="block">{result.overall.received}</strong></div>
      <div className="comment">Đã gửi<strong className="block">{result.overall.sent}</strong></div>
      <div className="comment">Tỷ lệ gửi<strong className="block">{percentage(result.overall.deliveryRate)}</strong></div>
      <div className="comment">Thời gian phản hồi trung bình<strong className="block">{result.overall.responseTime.averageSeconds === null ? "Chưa đủ dữ liệu" : `${result.overall.responseTime.averageSeconds} giây`}</strong><small>{result.overall.responseTime.sampleCount} mẫu thời gian</small></div>
    </div>
    {result.channels.map(row => <div className="comment" key={row.channel}>
      <h4>{channelLabels[row.channel]}</h4>
      <p>Thất bại {percentage(row.failureRate)} · Chuyển người {percentage(row.handoverRate)}</p>
      <p>Tự động trong số đã gửi {percentage(row.automaticShareOfSent)} · Qua duyệt {percentage(row.reviewedShareOfSent)}</p>
      <p>Chờ duyệt {row.counts.PENDING_REVIEW} · Chưa rõ kết quả {row.counts.UNCERTAIN} · Đang xếp hàng {row.counts.QUEUED}</p>
      {row.modes.map(mode => <p key={mode.mode}>{mode.mode} · Đã nhận {mode.received} · Đã gửi {mode.sent} · Tỷ lệ gửi {percentage(mode.deliveryRate)}</p>)}
    </div>)}
    {Object.values(result.definitions).map(definition => <p className="hint" key={definition}>{definition}</p>)}
  </>;
}
function GapMetrics({ result }: { result: GapResult }) {
  return <>
    <p>{result.total} tác vụ trong mẫu.</p>
    {result.groups.map(row => <div className="comment" key={`${row.channel}:${row.ruleId}:${row.reason}`}>
      <strong>{channelLabels[row.channel]} · {outcomeLabels[row.reason] || row.reason}</strong>
      <p>{row.count} tác vụ · {percentage(row.share)}</p>
      {row.ruleId && <small>Luật tại thời điểm định tuyến {row.ruleId}</small>}
    </div>)}
    {!!result.suggestions.length && <h4>Đề xuất FAQ nháp cần bổ sung nguồn</h4>}
    {result.suggestions.map((item, index) => <div className="comment" key={index}>
      <strong>{channelLabels[item.channel]} · {outcomeLabels[item.reason]}</strong><p>{item.question}</p><small>{item.count} tác vụ liên quan</small>
    </div>)}
    <p className="hint">{result.definitions}</p>
  </>;
}
export default function SpecialtyReports() {
  const user = useAuth();
  const editor = user?.role === "ADMIN" || user?.role === "EDITOR";
  const [kind, setKind] = useState("reply-effectiveness");
  const video = kind === "video-effectiveness";
  const [channel, setChannel] = useState("ALL");
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const reports = useResource<Report[]>(`/specialty-reports?kind=${kind}`, 5000);
  const uncertain = useResource<Uncertain[]>(user?.role === "ADMIN" ? "/reconciliation" : null, 15000);
  async function action(path: string, body: unknown = {}) {
    setBusy(true); setError(""); setMessage("");
    try {
      const result = await send<{ status?: string }>(path, "POST", body);
      setMessage(result?.status === "CONFIRMED" ? "Đã xác minh kết quả gửi." : result?.status === "NEEDS_HUMAN" ? "Chưa đủ bằng chứng. Cần kiểm tra trên Page hoặc hộp thư." : result?.status === "SERVICE_ERROR" ? "Chưa đọc được Facebook. Hãy kiểm tra kết nối rồi thử lại." : "Đã ghi nhận yêu cầu.");
      reports.refresh(); uncertain.refresh();
    } catch (e) { setError(errorMessage(e)); } finally { setBusy(false); }
  }
  return <section className="stack mt" aria-labelledby="specialty-heading">
    <h2 id="specialty-heading">Báo cáo chuyên đề</h2>
    <Notice error={error || reports.error || uncertain.error} message={message} />
    <div className="card">
      <div className="field"><label htmlFor="specialty-kind">Loại báo cáo</label><select id="specialty-kind" value={kind} onChange={event => setKind(event.target.value)}>
        <option value="reply-effectiveness">Hiệu quả phản hồi</option><option value="knowledge-gaps">Hiệu quả luật và khoảng trống tri thức</option>
        <option value="video-effectiveness">Hiệu quả video</option>
      </select></div>
      {editor && <form onSubmit={event => {
        event.preventDefault(); const form = new FormData(event.currentTarget);
        void action(kind === "knowledge-gaps" ? "/knowledge-gap-reports" : `/${kind}-reports`, {
          from: `${form.get("from")}:00+07:00`, to: `${form.get("to")}:00+07:00`, ...(!video && { channel }),
        });
      }}>
        <div className="grid two">
          <div className="field"><label htmlFor="specialty-from">Từ thời điểm, giờ Việt Nam (bao gồm)</label><input id="specialty-from" name="from" type="datetime-local" required /></div>
          <div className="field"><label htmlFor="specialty-to">Đến thời điểm, giờ Việt Nam (không bao gồm)</label><input id="specialty-to" name="to" type="datetime-local" required /></div>
        </div>
        {video ? <p className="hint">Tổng hợp tác vụ Video Studio và lịch Facebook Reels trong kỳ.</p> : <div className="field"><label htmlFor="specialty-channel">Kênh</label><select id="specialty-channel" value={channel} onChange={event => setChannel(event.target.value)}>
          {Object.entries(channelLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select></div>}
        <button className="btn" disabled={busy}>Tạo báo cáo chuyên đề</button>
      </form>}
    </div>
    {reports.loading && <Empty>Đang tải báo cáo…</Empty>}
    {!reports.loading && !reports.data?.some(report => report.kind === kind) && <Empty>Chưa có báo cáo loại này.</Empty>}
    {reports.data?.filter(report => report.kind === kind).map(report => <article className="card" key={report.id}>
      <div className="row between wrap"><h3>{video ? "Hiệu quả video" : <>{channelLabels[report.input.channel ?? "ALL"]} · {kind === "reply-effectiveness" ? "Hiệu quả phản hồi" : "Hiệu quả luật và tri thức"}</>}</h3><Badge value={report.status} /></div>
      <p>{dateTime(report.input.period.from)} → {dateTime(report.input.period.to)}</p>
      <p className="muted">{video ? "Video Studio và Facebook" : "Nguồn nhật ký tư vấn"} · Chụp dữ liệu {dateTime(report.input.capturedAt)}</p>
      {report.job?.error && <p className="notice error">{report.job.error}</p>}
      {report.result && (video ? <VideoMetrics result={report.result as VideoResult} /> : report.kind === "reply-effectiveness" ? <ReplyMetrics result={report.result as ReplyResult} /> : <GapMetrics result={report.result as GapResult} />)}
      {report.status === "COMPLETED" && <a className="btn secondary small" href={`/api/specialty-reports/${report.id}/csv`}>Tải CSV</a>}
      {report.status === "FAILED" && editor && <button className="btn secondary small" disabled={busy} onClick={() => void action(`/specialty-reports/${report.id}/retry`)}>Thử lại báo cáo</button>}
    </article>)}
    {user?.role === "ADMIN" && <div className="card">
      <h3>Lượt gửi cần đối soát</h3>
      {uncertain.loading ? <Empty>Đang tải lượt gửi…</Empty> : !uncertain.data?.length && <Empty>Không có lượt gửi chưa rõ kết quả.</Empty>}
      {uncertain.data?.map(item => <div className="comment" key={`${item.type}:${item.id}`}>
        <strong>{sendTypes[item.type]}</strong><p className="hint">{item.id}</p>
        <button className="btn secondary small" disabled={busy} onClick={() => void action("/reconciliation/check", item)}>Kiểm tra bằng chứng trên Facebook</button>
      </div>)}
    </div>}
  </section>;
}
