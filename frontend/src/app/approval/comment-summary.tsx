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

type SelectComment = { select?: (id: string) => void };

function Groups({
  source,
  pending,
  select,
}: SelectComment & { source: Source; pending: Set<string> }) {
  const { data, loading, error, refresh } = useResource<Summary>(
    `/comments/summary?source=${source}`,
    30000,
  );
  if (error)
    return (
      <>
        <Notice error={error} />
        <button className="btn secondary small" onClick={refresh}>
          Thử lại
        </button>
      </>
    );
  if (loading || !data) return <p role="status">Đang tổng hợp bình luận…</p>;
  return (
    <>
      <p className="mt">{data.summary}</p>
      {data.issues.map((group) => (
        <details className="mt" key={group.code}>
          <summary style={{ cursor: "pointer" }}>
            <strong>{group.label}</strong> · {group.count} bình luận ·{" "}
            {group.negative} tiêu cực{" "}
            {group.urgent > 0 && (
              <span className="badge danger">Cần kiểm tra {group.urgent}</span>
            )}
          </summary>
          {group.evidence.map((item) => (
            <div className="reply" key={item.id}>
              <div className="row wrap">
                <Badge value={item.sentiment} />
                <small>{dateTime(item.createdAt)}</small>
                {select && pending.has(item.id) && (
                  <button
                    className="btn secondary small"
                    onClick={() => select(item.id)}
                  >
                    Xem bình luận
                  </button>
                )}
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
          {data.total} bình luận{data.hasMore ? " mới nhất" : ""} của nguồn đã
          chọn, gồm cả những bình luận đã xử lý. {data.total - data.analyzed}{" "}
          chưa có kết quả phân tích.
          {data.issues.length > 0 && "Mở từng nhóm để xem tối đa 3 dẫn chứng."}
        </p>
      )}
    </>
  );
}

export function CommentSummary({
  comments,
  select,
}: SelectComment & { comments: ReviewComment[] }) {
  const [open, setOpen] = useState(false);
  const [source, setSource] = useState<Source>(() =>
    comments.some((c) => c.source === "FACEBOOK") ? "FACEBOOK" : "SIMULATOR",
  );
  return (
    <details
      className="card"
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary>
        <strong>Tóm tắt bình luận</strong>
      </summary>
      <div className="mt">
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
      {open && (
        <Groups
          key={source}
          source={source}
          select={select}
          pending={new Set(comments.map((c) => c.id))}
        />
      )}
    </details>
  );
}
