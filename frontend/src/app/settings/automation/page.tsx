"use client";
import { ChevronLeft, ChevronRight, Search, ShieldCheck } from "lucide-react";
import styles from "../settings.module.css";
import { useState, useSyncExternalStore } from "react";
import { displayFileName, searchKey } from "@/lib/presentation";
import view from "./automation.module.css";
import { api, send, errorMessage, useResource } from "@/lib/api";
import { useAuth } from "@/components/shell";
import { PageTitle, Notice, Empty } from "@/components/ui";

type Channel = "COMMENT" | "MESSENGER";
type Mode = "OFF" | "SEMI_AUTO" | "AUTO";
type ChannelConfig = { channel: Channel; mode: Mode; version: number };
type ChannelModes = {
  pageId: string;
  channels: ChannelConfig[];
  adviceRuntimeEnabled: boolean;
};
type KeywordRule = {
  id: string;
  channel: Channel;
  keyword: string;
  keywordRaw: string;
  matchType: "WORD" | "PHRASE";
  priority: number;
  replyText: string | null;
  sourceDocId: string | null;
  active: boolean;
};
type DryRunMatch = {
  ruleId: string;
  keyword: string;
  matchType: "WORD" | "PHRASE";
  priority: number;
  replyText: string | null;
  sourceDocId: string | null;
};
type DryRunResult = {
  normalizedText: string;
  decision: "NO_MATCH" | "MATCH" | "CONFLICT";
  matches: DryRunMatch[];
};
type GreetingConfig = {
  version: string;
  commentEnabled: boolean;
  messengerEnabled: boolean;
  commentTemplate: string;
  messengerTemplate: string;
};

const channelLabel: Record<Channel, string> = {
  COMMENT: "Bình luận",
  MESSENGER: "Messenger",
};
const modeLabel: Record<Mode, string> = {
  OFF: "Tắt",
  SEMI_AUTO: "AI soạn chờ duyệt",
  AUTO: "Tự gửi",
};
const decisionLabel: Record<DryRunResult["decision"], string> = {
  NO_MATCH: "Không khớp luật",
  MATCH: "Khớp luật",
  CONFLICT: "Xung đột — chuyển người duyệt",
};
const fieldsetStyle = { border: 0, padding: 0, margin: 0, minWidth: 0 };

function ChannelModesSection() {
  const user = useAuth();
  const admin = user?.role === "ADMIN";
  const {
    data,
    error: loadError,
    loading,
    refresh,
    setData,
  } = useResource<ChannelModes>(admin ? "/automation/channels" : null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const comment = data?.channels.find((ch) => ch.channel === "COMMENT");
  const messenger = data?.channels.find((ch) => ch.channel === "MESSENGER");
  const enabled = Boolean(
    data?.adviceRuntimeEnabled &&
    (comment?.mode === "AUTO" || messenger?.mode === "AUTO"),
  );

  async function toggle() {
    if (!data?.adviceRuntimeEnabled || !comment || !messenger || busy) return;
    setBusy(true);
    setError("");
    try {
      const saved = await send<Pick<ChannelModes, "channels">>(
        `/automation/channels?pageId=${encodeURIComponent(data.pageId)}`,
        "PATCH",
        {
          mode: enabled ? "OFF" : "AUTO",
          expectedVersions: {
            COMMENT: comment.version,
            MESSENGER: messenger.version,
          },
        },
      );
      setData({ ...data, channels: saved.channels });
    } catch (e) {
      const msg = errorMessage(e);
      refresh();
      if (msg.includes("Cấu hình đã đổi") || msg.includes("409"))
        setError("Cấu hình đã thay đổi, vui lòng thử lại");
      else setError(msg);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className={styles.split}>
      <section className="card">
        <div className="row between wrap">
          <h2 id="reply-title">AI trả lời tự động</h2>
          {admin && data && comment && messenger && !loadError && (
            <button
              type="button"
              role="switch"
              aria-labelledby="reply-title"
              aria-describedby="reply-scope"
              aria-checked={enabled}
              disabled={busy || !data.adviceRuntimeEnabled}
              className={styles.replySwitch}
              onClick={toggle}
            >
              <span aria-live="polite">
                {busy ? "Đang lưu…" : enabled ? "Bật" : "Tắt"}
              </span>
              <span className={styles.track} aria-hidden="true" />
            </button>
          )}
        </div>
        <p id="reply-scope">
          Áp dụng cho bình luận Facebook và tin nhắn Messenger.
        </p>
        <Notice error={error || loadError} message="" />
        {!admin ? (
          <p className="notice info">
            Chỉ quản trị viên được thay đổi chế độ trả lời.
          </p>
        ) : loading ? (
          <p>Đang tải cấu hình…</p>
        ) : loadError || !data || !comment || !messenger ? (
          <button type="button" className={styles.link} onClick={refresh}>
            Thử lại
          </button>
        ) : !data.adviceRuntimeEnabled ? (
          <p className="notice warn">Máy chủ đang tắt xử lý AI.</p>
        ) : comment.mode !== messenger.mode || comment.mode === "SEMI_AUTO" ? (
          <p className="notice info">
            Bình luận đang ở chế độ “{modeLabel[comment.mode]}”, Messenger ở chế
            độ “{modeLabel[messenger.mode]}”. Gạt để {enabled ? "tắt" : "bật"}{" "}
            cả hai kênh.
          </p>
        ) : null}
      </section>
      <div className="stack">
        <section className="card">
          <h2 className="row">
            <span className={styles.icon}>
              <ShieldCheck size={18} aria-hidden />
            </span>{" "}
            Quy tắc an toàn
          </h2>
          <div className={styles.rules}>
            <p>
              Phản hồi nhạy cảm, có rủi ro và thông cáo khủng hoảng luôn cần
              người duyệt.
            </p>
            <p>
              Lời chào có cài đặt riêng. Hệ thống kiểm tra để tránh trả lời
              trùng.
            </p>
          </div>
        </section>
      </div>
    </div>
  );
}

type RuleSource = {
  id: string;
  title: string;
  kind: "FAQ" | "UPLOAD";
  activeVersionId: string | null;
  archivedAt: string | null;
};
type SourcePage = { items: RuleSource[]; nextCursor: string | null };

function sourceName(source: RuleSource) {
  return source.kind === "UPLOAD"
    ? displayFileName(source.title)
    : source.title;
}

function ruleSourceName(id: string, sources: RuleSource[]) {
  const source = sources.find((item) => item.id === id);
  return source ? sourceName(source) : "Nguồn đã liên kết";
}

function RuleDescription({
  rule,
  sources,
}: {
  rule: Pick<
    KeywordRule,
    "matchType" | "priority" | "replyText" | "sourceDocId"
  > & { channel?: Channel };
  sources: RuleSource[];
}) {
  return (
    <>
      <p className="hint">
        {rule.channel && <>{channelLabel[rule.channel]} · </>}
        {rule.matchType === "WORD" ? "Khớp từ" : "Khớp cụm"} · Ưu tiên{" "}
        {rule.priority}
      </p>
      {rule.sourceDocId && (
        <p className="hint">{ruleSourceName(rule.sourceDocId, sources)}</p>
      )}
      {rule.replyText && <p className={view.reply}>{rule.replyText}</p>}
    </>
  );
}

const rulesPerPage = 10;

function KeywordRulesSection() {
  const user = useAuth();
  const admin = user?.role === "ADMIN";
  const {
    data: rules,
    error: loadError,
    loading,
    refresh,
  } = useResource<KeywordRule[]>("/keyword-rules");
  const documents = useResource<SourcePage>("/knowledge/documents?limit=100");
  const sources = documents.data?.items ?? [];
  const available = sources.filter(
    (source) => source.activeVersionId && !source.archivedAt,
  );
  const [editing, setEditing] = useState<KeywordRule | null>(null);
  const [editorOpen, setEditorOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [channel, setChannel] = useState("");
  const [page, setPage] = useState(0);
  const needle = searchKey(query);
  const matches = (rules ?? []).filter((rule) => {
    if (channel && channel !== rule.channel) return false;
    if (!needle || searchKey(rule.keywordRaw).includes(needle)) return true;
    return (
      rule.sourceDocId &&
      searchKey(ruleSourceName(rule.sourceDocId, sources)).includes(needle)
    );
  });
  const lastPage = Math.max(0, Math.ceil(matches.length / rulesPerPage) - 1);
  const currentPage = Math.min(page, lastPage);
  const start = currentPage * rulesPerPage;
  const visible = matches.slice(start, start + rulesPerPage);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  async function loadMore() {
    const page = documents.data;
    if (!page?.nextCursor || busy) return;
    setBusy(true);
    setError("");
    try {
      const more = await api<SourcePage>(
        `/knowledge/documents?limit=100&cursor=${encodeURIComponent(page.nextCursor)}`,
      );
      documents.setData({ ...more, items: [...page.items, ...more.items] });
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  function edit(rule: KeywordRule | null) {
    setEditing(rule);
    setEditorOpen(true);
    setError("");
    setNotice("");
    requestAnimationFrame(() =>
      document.getElementById("rule-keyword")?.focus(),
    );
  }

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    const form = e.currentTarget;
    const f = new FormData(form);
    const body = {
      channel: String(f.get("channel") || "COMMENT"),
      keyword: String(f.get("keyword") || "").trim(),
      matchType: String(f.get("matchType") || "PHRASE"),
      priority: Number(f.get("priority")),
      replyText: String(f.get("replyText") || "").trim(),
      sourceDocId: String(f.get("sourceDocId") || "").trim(),
    };
    if (!body.replyText && !body.sourceDocId) {
      setError("Nhập câu trả lời hoặc chọn một nguồn đã duyệt.");
      return;
    }
    setBusy(true);
    setError("");
    setNotice("");
    try {
      if (editing) {
        await send(`/keyword-rules/${editing.id}`, "PATCH", {
          ...body,
          active: f.get("active") === "on",
        });
        setNotice("Đã cập nhật luật từ khóa.");
      } else {
        await send("/keyword-rules", "POST", body);
        setNotice("Đã thêm luật từ khóa mới.");
        form.reset();
      }
      setEditorOpen(false);
      setEditing(null);
      refresh();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function toggle(rule: KeywordRule) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await send(`/keyword-rules/${rule.id}`, "PATCH", {
        channel: rule.channel,
        keyword: rule.keywordRaw,
        matchType: rule.matchType,
        priority: rule.priority,
        replyText: rule.replyText ?? "",
        sourceDocId: rule.sourceDocId ?? "",
        active: !rule.active,
      });
      setNotice(`Đã ${rule.active ? "tắt" : "bật"} luật “${rule.keywordRaw}”.`);
      refresh();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function remove(rule: KeywordRule) {
    if (!window.confirm(`Xóa luật “${rule.keywordRaw}”?`)) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await send(`/keyword-rules/${rule.id}`, "DELETE");
      if (editing?.id === rule.id) setEditing(null);
      setNotice("Đã xóa luật từ khóa.");
      refresh();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className={styles.split}>
      <section className="card">
        <div className="row between wrap mb">
          <h2>
            {editorOpen
              ? editing
                ? "Sửa luật từ khóa"
                : "Thêm luật từ khóa"
              : "Luật từ khóa"}
          </h2>
          {!editorOpen && (
            <div className="row wrap">
              <button
                className="btn secondary small"
                disabled={busy || loading}
                onClick={() => {
                  refresh();
                  documents.refresh();
                }}
              >
                Tải lại
              </button>
              {admin && (
                <button
                  className="btn small"
                  disabled={busy}
                  onClick={() => edit(null)}
                >
                  Thêm luật mới
                </button>
              )}
            </div>
          )}
        </div>
        <Notice error={error || loadError} message={notice} />
        {!editorOpen ? (
          <>
            {loading ? (
              <p>Đang tải danh sách luật…</p>
            ) : !rules?.length ? (
              <Empty>Chưa có luật từ khóa.</Empty>
            ) : (
              <>
                <div className={view.filters}>
                  <div className={view.search}>
                    <Search size={17} aria-hidden />
                    <input
                      type="search"
                      aria-label="Tìm từ khóa hoặc tên nguồn"
                      placeholder="Tìm từ khóa hoặc tên nguồn"
                      value={query}
                      onChange={(event) => {
                        setQuery(event.target.value);
                        setPage(0);
                      }}
                    />
                  </div>
                  <select
                    aria-label="Lọc luật theo kênh"
                    value={channel}
                    onChange={(event) => {
                      setChannel(event.target.value);
                      setPage(0);
                    }}
                  >
                    <option value="">Tất cả kênh</option>
                    {Object.entries(channelLabel).map(([key, name]) => (
                      <option value={key} key={key}>
                        {name}
                      </option>
                    ))}
                  </select>
                </div>
                {needle && documents.data?.nextCursor && (
                  <button
                    type="button"
                    className={styles.link}
                    disabled={busy}
                    onClick={loadMore}
                  >
                    Tải thêm nguồn để tìm
                  </button>
                )}
                <div className={view.pagination}>
                  <span role="status">
                    {lastPage > 0 &&
                      `${start + 1}–${start + visible.length} / `}
                    {matches.length} luật
                  </span>
                  {lastPage > 0 && (
                    <>
                      <button
                        type="button"
                        className="icon-button"
                        disabled={!currentPage}
                        aria-label="Trang trước"
                        onClick={() => setPage(currentPage - 1)}
                      >
                        <ChevronLeft size={19} aria-hidden />
                      </button>
                      <button
                        type="button"
                        className="icon-button"
                        disabled={currentPage === lastPage}
                        aria-label="Trang sau"
                        onClick={() => setPage(currentPage + 1)}
                      >
                        <ChevronRight size={19} aria-hidden />
                      </button>
                    </>
                  )}
                </div>
                {!matches.length ? (
                  <Empty>
                    <p>Không có luật phù hợp.</p>
                    <button
                      type="button"
                      className="btn secondary small"
                      onClick={() => {
                        setQuery("");
                        setChannel("");
                        setPage(0);
                      }}
                    >
                      Xóa bộ lọc
                    </button>
                  </Empty>
                ) : (
                  <div
                    className={view.rules}
                    key={`${currentPage}-${channel}-${needle}`}
                  >
                    {visible.map((rule) => (
                      <article key={rule.id} className={view.rule}>
                        <div>
                          <h3>
                            {rule.keywordRaw}{" "}
                            <span
                              className={rule.active ? "badge good" : "badge"}
                            >
                              {rule.active ? "Đang bật" : "Đã tắt"}
                            </span>
                          </h3>
                          <RuleDescription rule={rule} sources={sources} />
                        </div>
                        {admin && (
                          <div className="row wrap">
                            <button
                              className="btn secondary small"
                              disabled={busy}
                              onClick={() => edit(rule)}
                            >
                              Sửa
                            </button>
                            <button
                              className="btn secondary small"
                              disabled={busy}
                              onClick={() => void toggle(rule)}
                            >
                              {rule.active ? "Tắt" : "Bật"}
                            </button>
                            <button
                              className="btn danger small"
                              disabled={busy}
                              onClick={() => void remove(rule)}
                            >
                              Xóa
                            </button>
                          </div>
                        )}
                      </article>
                    ))}
                  </div>
                )}
              </>
            )}
            {!admin && (
              <p className="hint mt">
                Chỉ quản trị viên được thay đổi luật từ khóa.
              </p>
            )}
          </>
        ) : (
          <form key={editing?.id || "new"} onSubmit={submit}>
            <fieldset disabled={busy || !admin} style={fieldsetStyle}>
              <div className="field">
                <label htmlFor="rule-keyword">Từ khóa gốc</label>
                <input
                  id="rule-keyword"
                  name="keyword"
                  required
                  maxLength={100}
                  defaultValue={editing?.keywordRaw ?? ""}
                  placeholder="Ví dụ: giá cà phê sữa"
                />
                <p className="hint">
                  Luật không phân biệt chữ hoa, chữ thường và dấu tiếng Việt.
                </p>
              </div>
              <div className="grid two">
                <div className="field">
                  <label htmlFor="rule-channel">Kênh</label>
                  <select
                    id="rule-channel"
                    name="channel"
                    defaultValue={editing?.channel ?? "COMMENT"}
                  >
                    <option value="COMMENT">Bình luận</option>
                    <option value="MESSENGER">Messenger</option>
                  </select>
                </div>
                <div className="field">
                  <label htmlFor="rule-matchType">Loại khớp</label>
                  <select
                    id="rule-matchType"
                    name="matchType"
                    defaultValue={editing?.matchType ?? "PHRASE"}
                  >
                    <option value="PHRASE">Khớp cụm</option>
                    <option value="WORD">Khớp từ</option>
                  </select>
                </div>
              </div>
              <div className="field">
                <label htmlFor="rule-priority">
                  Độ ưu tiên từ 1 đến 100 (1 cao nhất)
                </label>
                <input
                  id="rule-priority"
                  name="priority"
                  type="number"
                  min={1}
                  max={100}
                  required
                  defaultValue={editing?.priority ?? 1}
                />
              </div>
              <div className="field">
                <label htmlFor="rule-replyText">Câu trả lời</label>
                <textarea
                  id="rule-replyText"
                  name="replyText"
                  rows={3}
                  maxLength={2000}
                  defaultValue={editing?.replyText ?? ""}
                />
              </div>
              <div className="field">
                <label htmlFor="rule-sourceDocId">Nguồn đã duyệt</label>
                <select
                  id="rule-sourceDocId"
                  name="sourceDocId"
                  defaultValue={editing?.sourceDocId ?? ""}
                >
                  <option value="">
                    {documents.loading ? "Đang tải nguồn…" : "Không dùng nguồn"}
                  </option>
                  {editing?.sourceDocId &&
                    !available.some(
                      (source) => source.id === editing.sourceDocId,
                    ) && (
                      <option value={editing.sourceDocId}>
                        Giữ nguyên nguồn đã liên kết
                      </option>
                    )}
                  {available.map((source) => {
                    const name = sourceName(source);
                    return (
                      <option key={source.id} value={source.id}>
                        {name.length > 48 ? name.slice(0, 45) + "…" : name}
                      </option>
                    );
                  })}
                </select>
                {documents.data?.nextCursor && (
                  <button
                    type="button"
                    className={styles.link}
                    onClick={loadMore}
                  >
                    Tải thêm nguồn
                  </button>
                )}
                {documents.error && (
                  <button
                    type="button"
                    className={styles.link}
                    onClick={documents.refresh}
                  >
                    Không tải được nguồn. Thử lại
                  </button>
                )}
                <p className="hint">
                  Nhập câu trả lời hoặc chọn một nguồn đã duyệt.
                </p>
              </div>
              {editing && (
                <label className="mt">
                  <input
                    type="checkbox"
                    name="active"
                    defaultChecked={editing.active}
                  />{" "}
                  Đang bật
                </label>
              )}
              <div className="row wrap mt">
                <button className="btn" type="submit">
                  {busy
                    ? "Đang xử lý…"
                    : editing
                      ? "Lưu thay đổi"
                      : "Thêm luật"}
                </button>
                <button
                  className="btn secondary"
                  type="button"
                  onClick={() => {
                    setEditorOpen(false);
                    setEditing(null);
                    setError("");
                  }}
                >
                  Hủy
                </button>
              </div>
            </fieldset>
          </form>
        )}
      </section>
      <DryRunSection sources={sources} />
    </div>
  );
}

function DryRunSection({ sources }: { sources: RuleSource[] }) {
  const [result, setResult] = useState<DryRunResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function run(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    const f = new FormData(e.currentTarget);
    setBusy(true);
    setError("");
    setResult(null);
    try {
      setResult(
        await send<DryRunResult>("/keyword-rules/dry-run", "POST", {
          channel: String(f.get("channel") || "COMMENT"),
          text: String(f.get("text") || ""),
        }),
      );
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card">
      <h2>Thử luật</h2>
      <p className="hint mb">
        Thử trên các luật đã lưu, không gửi tin nhắn cho khách.
      </p>
      <form onSubmit={run}>
        <fieldset disabled={busy} style={fieldsetStyle}>
          <div className="field">
            <label htmlFor="dry-text">Nội dung kiểm thử</label>
            <textarea
              id="dry-text"
              name="text"
              rows={3}
              required
              maxLength={2000}
              placeholder="Ví dụ: Cho mình hỏi giá cà phê sữa?"
            />
          </div>
          <div className="field">
            <label htmlFor="dry-channel">Kênh</label>
            <select id="dry-channel" name="channel" defaultValue="COMMENT">
              <option value="COMMENT">Bình luận</option>
              <option value="MESSENGER">Messenger</option>
            </select>
          </div>
          <button className="btn" type="submit">
            {busy ? "Đang thử…" : "Thử luật"}
          </button>
        </fieldset>
      </form>
      <Notice error={error} />
      {result && (
        <div className="mt">
          <p>
            <strong>Kết quả:</strong>{" "}
            <span
              className={
                result.decision === "MATCH"
                  ? "badge good"
                  : result.decision === "CONFLICT"
                    ? "badge danger"
                    : "badge"
              }
            >
              {decisionLabel[result.decision]}
            </span>
          </p>
          {result.decision === "CONFLICT" && (
            <p className="hint">
              Các luật cùng ưu tiên cho kết quả khác nhau. Cần người duyệt chọn.
            </p>
          )}
          {result.matches.map((match) => (
            <div key={match.ruleId} className="comment">
              <strong>{match.keyword}</strong>
              <RuleDescription rule={match} sources={sources} />
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

function GreetingTemplatesSection() {
  const user = useAuth();
  const admin = user?.role === "ADMIN";
  const {
    data,
    error: loadError,
    loading,
    refresh,
  } = useResource<GreetingConfig | null>(admin ? "/facebook/automation" : null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    const f = new FormData(e.currentTarget);
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await send("/facebook/automation", "PUT", {
        commentEnabled: f.get("commentEnabled") === "on",
        messengerEnabled: f.get("messengerEnabled") === "on",
        commentTemplate: f.get("commentTemplate"),
        messengerTemplate: f.get("messengerTemplate"),
        confirmAutomatic: f.get("confirmAutomatic") === "on",
      });
      setNotice("Đã lưu cấu hình lời chào tự động.");
      refresh();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card">
      <h2>Mẫu lời chào tự động</h2>
      <p className="hint">
        Mẫu áp dụng cho nội dung mới khi bật chế độ tự động có điều kiện. Dùng{" "}
        {"{name}"} để chèn tên khách. Nếu thiếu tên, hệ thống sẽ dùng “bạn”.
      </p>
      <Notice error={error || loadError} message={notice} />
      {!admin ? (
        <p className="hint">Chỉ quản trị viên được thiết lập lời chào.</p>
      ) : loading ? (
        <p>Đang tải cấu hình lời chào…</p>
      ) : loadError ? (
        <button type="button" className={styles.link} onClick={refresh}>
          Thử lại
        </button>
      ) : (
        <form key={data?.version || "new"} onSubmit={submit}>
          <fieldset disabled={busy || !admin} style={fieldsetStyle}>
            <label className="mt">
              <input
                type="checkbox"
                name="commentEnabled"
                defaultChecked={data?.commentEnabled || false}
              />{" "}
              Tự trả lời bình luận Facebook
            </label>
            <div className="field mt">
              <label htmlFor="greeting-comment">Mẫu dưới bình luận</label>
              <textarea
                id="greeting-comment"
                name="commentTemplate"
                rows={2}
                required
                maxLength={800}
                defaultValue={data?.commentTemplate ?? ""}
                placeholder="Chào {name}! Chúng mình có thể giúp gì cho bạn?"
              />
              <p className="hint">
                Mẫu được gửi công khai ngay dưới bình luận, không chờ AI phân
                tích.
              </p>
            </div>
            <label className="mt">
              <input
                type="checkbox"
                name="messengerEnabled"
                defaultChecked={data?.messengerEnabled || false}
              />{" "}
              Tự chào khi khách nhắn Messenger
            </label>
            <div className="field mt">
              <label htmlFor="greeting-messenger">Mẫu Messenger</label>
              <textarea
                id="greeting-messenger"
                name="messengerTemplate"
                rows={2}
                required
                maxLength={800}
                defaultValue={data?.messengerTemplate ?? ""}
                placeholder="Chào {name}! Bạn cứ gửi câu hỏi tại đây nhé."
              />
              <p className="hint">
                Chỉ gửi khi khách chủ động nhắn, tối đa một lời chào mỗi người
                trong 60 phút.
              </p>
            </div>
            <label className="mt">
              <input type="checkbox" name="confirmAutomatic" /> Tôi đã xem các
              mẫu và cho phép hệ thống tự gửi theo các luồng được bật.
            </label>
            <button className="btn mt" type="submit">
              {busy ? "Đang lưu…" : "Lưu mẫu và trạng thái"}
            </button>
          </fieldset>
        </form>
      )}
    </section>
  );
}

type BrandVoice = {
  tone: string;
  style: string | null;
  forbidden: string | null;
  version: number;
};

function BrandVoiceSection() {
  const admin = useAuth()?.role === "ADMIN";
  const {
    data,
    loading,
    error: loadError,
    refresh,
  } = useResource<BrandVoice>("/retrieval/brand-voice");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  async function save(e: React.FormEvent<HTMLFormElement>, version: number) {
    e.preventDefault();
    if (!admin || busy) return;
    const form = new FormData(e.currentTarget);
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await send<BrandVoice>("/retrieval/brand-voice", "PUT", {
        tone: String(form.get("tone") ?? ""),
        style: String(form.get("style") ?? ""),
        forbidden: String(form.get("forbidden") ?? ""),
        version,
      });
      setNotice("Đã lưu giọng thương hiệu.");
      refresh();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card">
      <h2>Giọng thương hiệu</h2>
      <Notice error={error || loadError} message={notice} />
      {data ? (
        <form key={data.version} onSubmit={(e) => void save(e, data.version)}>
          <fieldset disabled={busy || loading || !admin} style={fieldsetStyle}>
            <div className="field">
              <label htmlFor="brand-tone">Giọng điệu</label>
              <input
                id="brand-tone"
                name="tone"
                defaultValue={data.tone}
                maxLength={200}
                required
              />
            </div>
            <div className="field">
              <label htmlFor="brand-style">Cách diễn đạt</label>
              <textarea
                id="brand-style"
                name="style"
                defaultValue={data.style ?? ""}
                maxLength={2000}
                rows={2}
              />
            </div>
            <div className="field">
              <label htmlFor="brand-forbidden">
                Từ ngữ hoặc cách diễn đạt cần tránh
              </label>
              <textarea
                id="brand-forbidden"
                name="forbidden"
                defaultValue={data.forbidden ?? ""}
                maxLength={2000}
                rows={2}
              />
            </div>
            {admin && (
              <button className="btn" type="submit">
                {busy ? "Đang lưu…" : "Lưu giọng thương hiệu"}
              </button>
            )}
          </fieldset>
        </form>
      ) : (
        <Empty>
          {loading
            ? "Đang tải giọng thương hiệu…"
            : "Chưa tải được giọng thương hiệu."}
        </Empty>
      )}
      <button
        className="btn secondary small mt"
        type="button"
        disabled={busy || loading}
        onClick={() => {
          setError("");
          setNotice("");
          refresh();
        }}
      >
        Tải lại giọng thương hiệu
      </button>
    </section>
  );
}

const sections = [
  {
    id: "channels",
    label: "AI trả lời tự động",
    content: <ChannelModesSection />,
  },
  { id: "brand", label: "Giọng thương hiệu", content: <BrandVoiceSection /> },
  {
    id: "rules",
    label: "Luật từ khóa",
    content: <KeywordRulesSection />,
  },
  { id: "greetings", label: "Lời chào", content: <GreetingTemplatesSection /> },
];

function watchSection(update: () => void) {
  window.addEventListener("hashchange", update);
  return () => window.removeEventListener("hashchange", update);
}

function sectionFromHash() {
  return (
    sections.find(({ id }) => location.hash === "#" + id)?.id ?? "channels"
  );
}

export default function AutomationSettingsPage() {
  const active = useSyncExternalStore(
    watchSection,
    sectionFromHash,
    () => "channels",
  );
  const [opened, setOpened] = useState<string[]>([]);
  if (!opened.includes(active)) setOpened([...opened, active]);
  return (
    <>
      <PageTitle title="Tự động hóa" />
      <div role="group" aria-label="Cấu hình tự động hóa" className="tabs">
        {sections.map(({ id, label }) => (
          <button
            type="button"
            key={id}
            aria-controls={`automation-${id}`}
            aria-pressed={id === active}
            className={id === active ? "active" : ""}
            onClick={() => {
              window.location.hash = id;
            }}
          >
            {label}
          </button>
        ))}
      </div>
      {/* Keep forms mounted so switching sections preserves unsaved input. */}
      {sections.map(({ id, content }) => (
        <div key={id} id={`automation-${id}`} hidden={id !== active}>
          {opened.includes(id) && content}
        </div>
      ))}
    </>
  );
}
