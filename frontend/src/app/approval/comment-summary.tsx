"use client";

import { useState } from "react";
import { Badge, Notice, dateTime } from "@/components/ui";
import { useResource } from "@/lib/api";
import type { ReviewComment } from "@/lib/types";

type Source = "FACEBOOK" | "SIMULATOR";
type Evidence = Pick<ReviewComment, "id" | "sentiment" | "createdAt"> & {
  excerpt: string | null;
  truncated: boolean;
};
type Summary = {
  summary: string;
  total: number;
  analyzed: number;
  hasMore: boolean;
  issues: {
    code: string;
    label: string;
    count: number;
    negative: number;
    urgent: number;
    evidence: Evidence[];
  }[];
};

function Groups({ source, pending }: { source: Source; pending: Set<string> }) {
  const { data, loading, error, refresh } = useResource<Summary>(
    `/comments/summary?source=${source}`,
    30000,
  );
  if (error)
    return (
      <>
        <Notice error={error} />
        <button className="btn secondary small" onClick={refresh}>Thử lại</button>
      </>
    );
  if (loading || !data) return <p role="status">Đang tổng hợp bình luận…</p>;
  return (
    <>
      <p className="mt">{data.summary}</p>
      {data.issues.map((group) => (
        <details className="mt" key={group.code}>
          <summary style={{ cursor: "pointer" }}>
            <strong>{group.label}</strong> · {group.count} bình luận · {group.negative} tiêu cực{" "}
            {group.urgent > 0 && <span className="badge danger">Cần kiểm tra {group.urgent}</span>}
          </summary>
          {group.evidence.map((item) => (
            <div className="reply" key={item.id}>
              <div className="row wrap">
                <Badge value={item.sentiment} />
                <small title={item.id}>{dateTime(item.createdAt)} · #{item.id.slice(0, 8)}</small>
                {pending.has(item.id) && <a href={`#comment-${item.id}`}>Xem bình luận</a>}
              </div>
              <p className="compact mt" style={{ overflowWrap: "anywhere" }}>
                {item.excerpt === null
                  ? "Ẩn trích đoạn cần kiểm tra riêng."
                  : `“${item.excerpt}${item.truncated ? "…" : ""}”`}
              </p>
            </div>
          ))}
        </details>
      ))}
      {data.total > 0 && (
        <p className="hint mt">
          {data.total} bình luận{data.hasMore ? " mới nhất" : ""} của nguồn đã chọn,
          gồm cả những bình luận đã xử lý. {data.total - data.analyzed} chưa có kết quả phân tích.
          {data.issues.length > 0 && "Mở từng nhóm để xem tối đa 3 dẫn chứng."}
        </p>
      )}
    </>
  );
}

export function CommentSummary({ comments }: { comments: ReviewComment[] }) {
  const [source, setSource] = useState<Source>(() =>
    comments.some((c) => c.source === "FACEBOOK") ? "FACEBOOK" : "SIMULATOR",
  );
  return (
    <section className="card" aria-label="Tóm tắt bình luận">
      <div className="row wrap between">
        <h2>Tóm tắt bình luận</h2>
        <div className="row wrap" role="group" aria-label="Nguồn tóm tắt">
          {(["FACEBOOK", "SIMULATOR"] as const).map((value) => (
            <button
              key={value}
              className={value === source ? "btn small" : "btn small secondary"}
              aria-pressed={value === source}
              onClick={() => setSource(value)}
            >
              {value === "FACEBOOK" ? "Facebook" : "Mô phỏng"}
            </button>
          ))}
        </div>
      </div>
      <Groups key={source} source={source} pending={new Set(comments.map((c) => c.id))} />
    </section>
  );
}
