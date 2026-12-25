import { dateTime } from "@/components/ui";
import styles from "./reports.module.css";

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
  PROVIDER_NO_JOB: "Nhà cung cấp chưa xác nhận yêu cầu",
  MP4_INVALID: "Tệp video không hợp lệ",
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

function Generation({ data: g }: { data: VideoResult["generation"] }) {
  if (g.total === 0) return <p>Không có yêu cầu tạo video AI trong kỳ.</p>;
  return (
    <>
      <h4>Tạo video AI</h4>
      <p>
        {g.total} yêu cầu · Thành công {g.succeeded} · Thất bại {g.failed} ·
        Đang xử lý {g.pending}
      </p>
      {Object.entries(g.errors).map(([key, count]) => (
        <p key={key}>
          {errorLabels[key] ?? errorLabels.OTHER} · {count}
        </p>
      ))}
      <div className="report-metrics">
        <div className="report-value">
          Thời gian tạo trung bình
          <strong>
            {g.averageSeconds === null
              ? "Chưa có dữ liệu"
              : g.averageSeconds.toLocaleString("vi-VN") + " giây"}
          </strong>
          {g.samples > 0 && <small>{g.samples} mẫu thành công</small>}
        </div>
        <div className="report-value">
          Chi phí có biên nhận
          <strong>
            {g.confirmedUsd === null
              ? "Chưa có dữ liệu"
              : g.confirmedUsd.toLocaleString("vi-VN", {
                  maximumFractionDigits: 6,
                }) + " USD"}
          </strong>
          <small>
            {g.billed}/{g.total} yêu cầu có biên nhận
          </small>
        </div>
      </div>
    </>
  );
}

function Publication({ data: p }: { data: VideoResult["publication"] }) {
  if (p.total === 0) return <p>Không có lịch đăng Facebook Reels trong kỳ.</p>;
  const keys = Object.keys(labels) as (keyof typeof labels)[];
  const measured = keys.filter((key) => p.metrics[key].value !== null);
  const missing = keys.filter((key) => p.metrics[key].value === null);
  return (
    <>
      <h4>Facebook Reels</h4>
      <p>
        {p.total} lịch · Đã xác minh {p.counts.PUBLISHED}
        {p.importedPublished > 0 &&
          ` (gồm ${p.importedPublished} video nhập ngoài)`}{" "}
        · Đang xử lý {p.counts.PENDING}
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
      {measured.length > 0 && (
        <div className={styles.metrics}>
          <div className="report-metrics">
            {measured.map((key) => {
              const metric = p.metrics[key];
              return (
                <div key={key} className="report-value">
                  {labels[key]}
                  <strong>{metric.value?.toLocaleString("vi-VN")}</strong>
                  <small>
                    {metric.samples}/{p.counts.PUBLISHED} bài có số liệu
                  </small>
                </div>
              );
            })}
          </div>
        </div>
      )}
      {p.counts.PUBLISHED > 0 && missing.length > 0 && (
        <p className="hint">
          Chưa có số liệu về{" "}
          {missing.map((key) => labels[key].toLowerCase()).join(", ")}.
        </p>
      )}
    </>
  );
}

export function VideoMetrics({ result }: { result: VideoResult }) {
  const { generation, publication } = result;
  return (
    <>
      {generation.total === 0 && publication.total === 0 ? (
        <p>
          Không có yêu cầu tạo video AI hay lịch đăng Facebook Reels trong kỳ.
        </p>
      ) : (
        <>
          <Generation data={generation} />
          <Publication data={publication} />
        </>
      )}
      {generation.simulated > 0 && (
        <p className="hint">
          Không tính {generation.simulated} yêu cầu giả lập.
        </p>
      )}
      <details>
        <summary>Cách tính và phạm vi số liệu</summary>
        {result.definitions.map((text) => (
          <p key={text}>{text}</p>
        ))}
      </details>
    </>
  );
}
