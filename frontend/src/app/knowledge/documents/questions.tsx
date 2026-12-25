import { SourceText } from "@/components/source-text";
import { useEffect, useRef, useState } from "react";
import { displayFileName, sourceLocation } from "@/lib/presentation";
import { Notice } from "@/components/ui";
import { api, errorMessage } from "@/lib/api";
import type { EmbeddingItem } from "./embeddings";

type Source = {
  id: string;
  documentId: string;
  chunkId: string;
  version: number;
  title: string;
  locator: string;
  excerpt: string;
};
type Answer = {
  requestId: string;
  status: "SUFFICIENT" | "INSUFFICIENT" | "CONFLICT";
  reply: string | null;
  sources: Source[];
  review: { grounded: boolean; reason: string };
  needsHuman: boolean;
  errorCode: string | null;
  telemetry: { model: string | null; latencyMs: number } | null;
  retrieval: { mode: "KEYWORD" | "HYBRID"; reason: string | null } | null;
};
type Job = {
  jobId: string;
  requestId: string;
  status: string;
  answer?: Answer | null;
  error?: string | null;
};

const pending = (job: Job) =>
  job.status === "QUEUED" || job.status === "RUNNING";
const path = "/knowledge/jobs/";
const failure = "Chưa thể xác minh câu trả lời. Cần người duyệt kiểm tra.";

function AnswerResult({
  job,
  documents,
  documentId,
}: {
  job: Job;
  documents: EmbeddingItem[];
  documentId: string;
}) {
  const result = job.answer;
  if (
    !result ||
    result.requestId !== job.requestId ||
    !Array.isArray(result.sources)
  )
    return <Notice error={job.error || failure} />;

  const stale = result.sources.some(
    (source) =>
      (documentId && source.documentId !== documentId) ||
      !documents.some(
        (doc) =>
          doc.documentId === source.documentId &&
          doc.versionId === source.id &&
          doc.version === source.version,
      ),
  );
  if (stale)
    return (
      <Notice error="Nguồn đã thay đổi hoặc không còn hiệu lực. Hãy cập nhật nguồn và hỏi lại." />
    );

  const failed = job.status === "FAILED" || !!result.errorCode;
  const conflict = result.status === "CONFLICT";
  const issue = result.retrieval?.reason;
  const grounded =
    !failed &&
    job.status === "SUCCEEDED" &&
    result.status === "SUFFICIENT" &&
    result.review?.grounded &&
    result.sources.length > 0 &&
    !!result.reply?.trim();
  const message = failed
    ? failure
    : conflict
      ? "Các nguồn mâu thuẫn. Cần người duyệt xác minh thông tin."
      : result.status === "INSUFFICIENT"
        ? "Thiếu nguồn đã duyệt cho câu hỏi này. Cần người duyệt bổ sung thông tin."
        : failure;

  return (
    <div className="mt">
      {grounded ? (
        <>
          <div className="row wrap">
            <strong>Câu trả lời đề xuất</strong>
            <span className="badge good">Đủ nguồn</span>
            {result.needsHuman && (
              <span className="badge warn">Cần người duyệt</span>
            )}
          </div>
          <p className="prose-content mt">
            <SourceText text={result.reply} />
          </p>
        </>
      ) : (
        <div className={failed || conflict ? "notice error" : "notice info"}>
          {message}
        </div>
      )}
      {result.sources.length > 0 && (
        <>
          <h3>{grounded ? "Nguồn trích dẫn" : "Nguồn cần đối chiếu"}</h3>
          <ol>
            {result.sources.map((source) => (
              <li className="prose-content" key={source.chunkId}>
                <strong>
                  {source.locator === "FAQ"
                    ? source.title
                    : displayFileName(source.title)}
                </strong>{" "}
                · Phiên bản {source.version}
                {sourceLocation(source.locator) &&
                  ` · ${sourceLocation(source.locator)}`}
                <p>
                  <SourceText text={source.excerpt} />
                </p>
              </li>
            ))}
          </ol>
        </>
      )}
      {issue === "EMBEDDING_UNAVAILABLE" && (
        <p className="hint">Tìm kiếm theo ngữ nghĩa đang gián đoạn.</p>
      )}
      {issue === "NO_CURRENT_VECTORS" && (
        <p className="hint">Chưa có nguồn đã đồng bộ.</p>
      )}
      {issue === "PARTIAL_INDEX" && (
        <p className="hint">Một số đoạn chưa đồng bộ.</p>
      )}
    </div>
  );
}

export function QaSection({
  documents,
  refresh,
}: {
  documents: EmbeddingItem[];
  refresh: () => void;
}) {
  const [documentId, setDocumentId] = useState("");
  const [job, setJob] = useState<Job | null>(null);
  const [watch, setWatch] = useState<Job | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const submission = useRef<AbortController | null>(null);
  const busy = submitting || !!watch;
  const unavailable =
    !!documentId && !documents.some((doc) => doc.documentId === documentId);

  useEffect(() => () => submission.current?.abort(), []);

  useEffect(() => {
    if (!watch) return;
    const current = watch;
    const controller = new AbortController();
    const { signal } = controller;
    let timer: number;
    const deadline = window.setTimeout(() => {
      controller.abort();
      setWatch(null);
      setError("Chưa nhận được kết quả. Bạn có thể kiểm tra lại.");
    }, 60000);

    async function poll() {
      try {
        const next = await api<Job>(path + encodeURIComponent(current.jobId), {
          signal,
          cache: "no-store",
        });
        if (signal.aborted) return;
        if (
          next?.jobId !== current.jobId ||
          next.requestId !== current.requestId
        )
          throw new Error(
            "Kết quả không khớp với câu hỏi. Hãy kiểm tra lại kết quả.",
          );
        setJob(next);
        if (pending(next)) {
          timer = window.setTimeout(poll, 1500);
          return;
        }
        setWatch(null);
        refresh();
      } catch (err) {
        if (!signal.aborted) {
          setError(errorMessage(err));
          setWatch(null);
        }
      }
    }
    void poll();
    return () => {
      controller.abort();
      window.clearTimeout(deadline);
      window.clearTimeout(timer);
    };
  }, [watch, refresh]);

  function clear() {
    setJob(null);
    setError("");
  }

  async function ask(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy || unavailable || submission.current) return;
    clear();
    const question = String(
      new FormData(e.currentTarget).get("question") || "",
    ).trim();
    if (!question) {
      setError("Hãy nhập câu hỏi cần thử.");
      return;
    }
    const controller = new AbortController();
    submission.current = controller;
    setSubmitting(true);
    try {
      const created = await api<Job>(path + "answer", {
        method: "POST",
        body: JSON.stringify({
          question,
          ...(documentId ? { documentId } : {}),
        }),
        signal: AbortSignal.any([
          controller.signal,
          AbortSignal.timeout(30000),
        ]),
      });
      if (!created?.jobId || !created.requestId)
        throw new Error("Chưa gửi được câu hỏi.");
      setJob(created);
      setWatch(created);
    } catch (err) {
      if (!controller.signal.aborted)
        setError(
          err instanceof Error && err.name === "TimeoutError"
            ? "Quá thời gian chờ. Hãy kiểm tra kết nối tới máy chủ."
            : errorMessage(err),
        );
    } finally {
      submission.current = null;
      setSubmitting(false);
    }
  }

  return (
    <section id="qa" className="card" aria-busy={busy}>
      <h2>Thử hỏi đáp</h2>
      <p className="muted compact">
        Chỉ dùng nguồn đã duyệt. Câu trả lời thử sẽ không gửi cho khách.
      </p>
      <form onSubmit={ask} onChange={clear}>
        <fieldset
          disabled={busy}
          style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}
        >
          <div className="field">
            <label htmlFor="qa-question">Câu hỏi</label>
            <textarea
              id="qa-question"
              name="question"
              rows={3}
              required
              maxLength={1000}
              placeholder="Quán mở cửa lúc mấy giờ?"
            />
          </div>
          <div className="field">
            <label htmlFor="qa-document">Phạm vi tìm kiếm</label>
            <select
              id="qa-document"
              name="documentId"
              value={documentId}
              onChange={(e) => setDocumentId(e.target.value)}
            >
              <option value="">Toàn bộ nguồn đã duyệt</option>
              {unavailable && (
                <option value={documentId} disabled>
                  Nguồn đã chọn không còn hiệu lực
                </option>
              )}
              {documents.map((rec) => (
                <option key={rec.documentId} value={rec.documentId}>
                  {rec.kind === "FAQ" ? rec.title : displayFileName(rec.title)}
                </option>
              ))}
            </select>
          </div>
          <button className="btn" type="submit" disabled={unavailable}>
            {busy ? "Đang xử lý…" : "Hỏi"}
          </button>
        </fieldset>
      </form>
      <Notice
        error={unavailable ? "Vui lòng chọn lại nguồn để tìm kiếm." : error}
      />
      <div aria-live="polite">
        {busy && (
          <p className="hint">
            {submitting
              ? "Đang gửi câu hỏi…"
              : "Đang tra cứu và kiểm tra nguồn…"}
          </p>
        )}
        {job && error && !busy && !unavailable && (
          <button
            className="btn secondary small mt"
            type="button"
            onClick={() => {
              setError("");
              setWatch(job);
            }}
          >
            Kiểm tra lại kết quả
          </button>
        )}
        {job && !busy && !error && !unavailable && (
          <AnswerResult
            job={job}
            documents={documents}
            documentId={documentId}
          />
        )}
      </div>
    </section>
  );
}
