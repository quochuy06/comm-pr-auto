import { dateTime } from "@/components/ui";

const labels = {
  views: "Lượt xem",
  reactions: "Cảm xúc",
  comments: "Bình luận",
  shares: "Chia sẻ",
};
const errorLabels: Record<string, string> = {
  SUBMIT_FAILED: "Gửi yêu cầu thất bại",
  PROVIDER_TIMEOUT: "Quá thời gian chờ",
  PROVIDER_FAILED: "Nhà cung cấp báo lỗi",
  PROVIDER_NO_JOB: "Thiếu mã tác vụ",
  MP4_INVALID: "MP4 không hợp lệ",
  OTHER: "Lỗi khác",
};
export type VideoResult = {
  generation: {
    total: number;
    succeeded: number;
    failed: number;
    pending: number;
    simulated: number;
    averageSeconds: number | null;
    samples: number;
    confirmedUsd: number | null;
    billed: number;
    errors: Record<string, number>;
  };
  publication: {
    total: number;
    counts: Record<string, number>;
    importedPublished: number;
    samples: number;
    latestSnapshotAt: string | null;
    metrics: Record<
      keyof typeof labels,
      { value: number | null; samples: number }
    >;
  };
  definitions: string[];
};

export function VideoMetrics({ result }: { result: VideoResult }) {
  const { generation: g, publication: p } = result;
  const missing = "Chưa có dữ liệu";
  return (
    <>
      <h4>Tạo video AI</h4>
      <p>
        {g.total} tác vụ · Thành công {g.succeeded} · Thất bại {g.failed} · Đang
        xử lý {g.pending}
      </p>
      {g.simulated > 0 && (
        <p className="hint">Đã loại {g.simulated} tác vụ giả lập.</p>
      )}
      {Object.entries(g.errors).map(([key, count]) => (
        <p key={key}>
          {errorLabels[key]} · {count}
        </p>
      ))}
      <div className="grid two">
        <div className="comment">
          Thời gian tạo trung bình
          <strong className="block">
            {g.averageSeconds === null
              ? missing
              : g.averageSeconds.toLocaleString("vi-VN") + " giây"}
          </strong>
          <small>{g.samples} mẫu thành công</small>
        </div>
        <div className="comment">
          Chi phí có biên nhận
          <strong className="block">
            {g.confirmedUsd === null
              ? missing
              : g.confirmedUsd.toLocaleString("vi-VN", {
                  maximumFractionDigits: 6,
                }) + " USD"}
          </strong>
          <small>
            {g.billed}/{g.total} tác vụ có biên nhận
          </small>
        </div>
      </div>
      <h4>Facebook Reels</h4>
      <p>
        {p.total} lịch · Đã xác minh {p.counts.PUBLISHED} (gồm{" "}
        {p.importedPublished} video nhập ngoài) · Đang xử lý {p.counts.PENDING}
      </p>
      <p>
        Thất bại {p.counts.FAILED} · Chưa rõ kết quả {p.counts.UNCERTAIN} · Đã
        hủy {p.counts.CANCELLED}
      </p>
      {p.latestSnapshotAt && (
        <p className="hint">
          Lần ghi nhận mới nhất {dateTime(p.latestSnapshotAt)} · {p.samples} bài
          có bản ghi
        </p>
      )}
      <div className="grid two">
        {(Object.keys(labels) as (keyof typeof labels)[]).map((key) => {
          const metric = p.metrics[key];
          return (
            <div key={key} className="comment">
              {labels[key]}
              <strong className="block">
                {metric.value?.toLocaleString("vi-VN") ?? missing}
              </strong>
              <small>
                {metric.samples}/{p.counts.PUBLISHED} bài có số liệu
              </small>
            </div>
          );
        })}
      </div>
      <details>
        <summary>Cách tính và phạm vi số liệu</summary>
        {result.definitions.map((text) => (
          <p key={text}>{text}</p>
        ))}
      </details>
    </>
  );
}
