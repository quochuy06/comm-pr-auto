"use client";
import { RefreshCw, Save, ShieldCheck } from "lucide-react";
import styles from "../settings.module.css";
import { useState } from "react";
import { send, errorMessage, useResource } from "@/lib/api";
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
  } = useResource<ChannelModes>(admin ? "/automation/channels" : null);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  async function save(
    pageId: string,
    channel: Channel,
    mode: Mode,
    expectedVersion: number,
  ) {
    setBusy(channel);
    setError("");
    setNotice("");
    try {
      await send(
        `/automation/channels/${channel}?pageId=${encodeURIComponent(pageId)}`,
        "PATCH",
        {
          mode,
          expectedVersion,
        },
      );
      setNotice(`Đã lưu chế độ tự động cho kênh ${channelLabel[channel]}.`);
      refresh();
    } catch (e) {
      const msg = errorMessage(e);
      refresh();
      if (msg.includes("Cấu hình đã đổi") || msg.includes("409"))
        setError("Cấu hình đã thay đổi, vui lòng thử lại");
      else setError(msg);
    } finally {
      setBusy("");
    }
  }

  return (
    <div className={styles.split}>
      <section className={`card ${styles.channels}`}>
        <div className="row wrap between">
          <h2>Chế độ theo kênh</h2>
          {admin && (
            <button
              className={styles.link}
              type="button"
              disabled={busy !== "" || loading}
              onClick={refresh}
            >
              <RefreshCw size={16} aria-hidden /> Tải lại
            </button>
          )}
        </div>
        <Notice error={error || loadError} message={notice} />
        {!admin ? (
          <p className="notice info">
            Chỉ quản trị viên được xem và thay đổi chế độ tự động theo kênh.
          </p>
        ) : loading ? (
          <p>Đang tải cấu hình kênh…</p>
        ) : !data ? (
          <Empty>Chưa tải được cấu hình kênh. Hãy bấm Tải lại.</Empty>
        ) : (
          <>
            {data.channels.map((ch) => (
              <form
                key={`${data.pageId}-${ch.channel}-${ch.version}`}
                onSubmit={(e) => {
                  e.preventDefault();
                  const mode = new FormData(e.currentTarget).get(
                    "mode",
                  ) as Mode;
                  void save(data.pageId, ch.channel, mode, ch.version);
                }}
              >
                <fieldset disabled={busy !== ""} style={fieldsetStyle}>
                  <div className="field">
                    <label htmlFor={`mode-${ch.channel}`}>
                      {channelLabel[ch.channel]}
                      <small>
                        {ch.channel === "COMMENT"
                          ? "Phản hồi công khai dưới bài đăng"
                          : "Tin nhắn riêng của khách"}
                      </small>
                    </label>
                    <select
                      id={`mode-${ch.channel}`}
                      name="mode"
                      defaultValue={ch.mode}
                    >
                      <option value="OFF">{modeLabel.OFF}</option>
                      <option value="SEMI_AUTO">{modeLabel.SEMI_AUTO}</option>
                      <option value="AUTO">{modeLabel.AUTO}</option>
                    </select>
                  </div>
                  <div className="row between wrap">
                    <span className="hint">Phiên bản {ch.version}</span>
                    <button
                      className="btn"
                      type="submit"
                      aria-label={`Lưu chế độ ${channelLabel[ch.channel]}`}
                    >
                      <Save size={16} aria-hidden />
                      {busy === ch.channel ? "Đang lưu…" : "Lưu chế độ"}
                    </button>
                  </div>
                </fieldset>
              </form>
            ))}
            <div className="notice info mt">
              Tắt để dừng tự động hóa trên kênh. Chọn AI soạn chờ duyệt để người
              duyệt quyết định gửi. Khi chọn Tự gửi, hệ thống chỉ gửi nếu đủ
              điều kiện an toàn.
            </div>
          </>
        )}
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
              Phản hồi nhạy cảm hoặc có rủi ro cần người duyệt. Thông cáo khủng
              hoảng luôn cần người duyệt.
            </p>
            <p>
              Mẫu chào cố định có cấu hình riêng. Hệ thống kiểm tra để tránh trả
              lời trùng.
            </p>
          </div>
        </section>
        {admin && data && (
          <section className={`card ${styles.runtime}`}>
            <h3>Trạng thái máy chủ</h3>
            <span
              className={`badge ${data.adviceRuntimeEnabled ? "good" : "warn"}`}
            >
              {data.adviceRuntimeEnabled ? "Đang hoạt động" : "Đang tắt"}
            </span>
            <p>
              {data.adviceRuntimeEnabled
                ? "Máy chủ đang xử lý phản hồi tư vấn."
                : "Máy chủ đang tắt xử lý phản hồi tư vấn. Bạn vẫn có thể lưu cấu hình."}
            </p>
            <p className="hint">Trang áp dụng · {data.pageId}</p>
          </section>
        )}
      </div>
    </div>
  );
}

function KeywordRulesSection() {
  const user = useAuth();
  const admin = user?.role === "ADMIN";
  const {
    data: rules,
    error: loadError,
    loading,
    refresh,
  } = useResource<KeywordRule[]>("/keyword-rules");
  const [editing, setEditing] = useState<KeywordRule | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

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
      setError("Luật phải có câu trả lời hoặc nguồn FAQ tham chiếu.");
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
    <section className="card">
      <h2>Luật từ khóa</h2>
      <p className="hint">
        Luật tìm câu trả lời hoặc nguồn FAQ phù hợp. Khi so khớp, hệ thống bỏ
        dấu và chuyển từ khóa thành chữ thường. Luật không tự gửi tin nhắn.
      </p>
      <Notice error={error || loadError} message={notice} />
      <div className="row wrap mt mb">
        <button
          className="btn secondary"
          type="button"
          disabled={busy || !admin}
          onClick={() => {
            setEditing(null);
            setError("");
            setNotice("");
          }}
        >
          Thêm luật mới
        </button>
        <button
          className="btn secondary"
          type="button"
          disabled={busy}
          onClick={refresh}
        >
          Tải lại
        </button>
      </div>
      {loading ? (
        <p>Đang tải danh sách luật…</p>
      ) : !rules?.length ? (
        <Empty>
          Chưa có luật từ khóa. Hãy thêm luật đầu tiên bằng biểu mẫu bên dưới.
        </Empty>
      ) : (
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th>Từ khóa gốc</th>
                <th>Kênh</th>
                <th>Loại khớp</th>
                <th>Ưu tiên</th>
                <th>Câu trả lời / nguồn</th>
                <th>Đang bật</th>
                <th>Thao tác</th>
              </tr>
            </thead>
            <tbody>
              {rules.map((rule) => (
                <tr key={rule.id}>
                  <td>{rule.keywordRaw}</td>
                  <td>{channelLabel[rule.channel] || rule.channel}</td>
                  <td>
                    {rule.matchType === "WORD"
                      ? "Khớp từ (WORD)"
                      : "Khớp cụm (PHRASE)"}
                  </td>
                  <td>{rule.priority}</td>
                  <td>
                    {rule.replyText ||
                      (rule.sourceDocId
                        ? `Nguồn FAQ: ${rule.sourceDocId}`
                        : "—")}
                  </td>
                  <td>
                    <span className={rule.active ? "badge good" : "badge"}>
                      {rule.active ? "Đang bật" : "Đã tắt"}
                    </span>
                  </td>
                  <td>
                    <div className="row wrap">
                      <button
                        className="btn secondary small"
                        type="button"
                        disabled={busy || !admin}
                        onClick={() => {
                          setEditing(rule);
                          setError("");
                          setNotice("");
                        }}
                      >
                        Sửa
                      </button>
                      <button
                        className="btn secondary small"
                        type="button"
                        disabled={busy || !admin}
                        onClick={() => void toggle(rule)}
                      >
                        {rule.active ? "Tắt" : "Bật"}
                      </button>
                      <button
                        className="btn danger small"
                        type="button"
                        disabled={busy || !admin}
                        onClick={() => void remove(rule)}
                      >
                        Xóa
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <hr className="divider" />
      <h3>{editing ? "Sửa luật từ khóa" : "Thêm luật từ khóa"}</h3>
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
                <option value="PHRASE">Khớp cụm (PHRASE)</option>
                <option value="WORD">Khớp từ (WORD)</option>
              </select>
            </div>
          </div>
          <div className="field">
            <label htmlFor="rule-priority">
              Độ ưu tiên (1 = cao nhất, tối đa 100)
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
            <label htmlFor="rule-sourceDocId">
              Nguồn FAQ tham chiếu (ID tài liệu, không bắt buộc)
            </label>
            <input
              id="rule-sourceDocId"
              name="sourceDocId"
              defaultValue={editing?.sourceDocId ?? ""}
            />
            <p className="hint">
              Luật phải có câu trả lời hoặc nguồn FAQ tham chiếu.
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
          <button className="btn" type="submit">
            {busy ? "Đang xử lý…" : editing ? "Lưu thay đổi" : "Thêm luật"}
          </button>
        </fieldset>
        {!admin && (
          <p className="hint mt">
            Chỉ quản trị viên được thêm, sửa hoặc xóa luật từ khóa. Bạn đang ở
            chế độ chỉ xem.
          </p>
        )}
      </form>
    </section>
  );
}

function DryRunSection() {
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
      <p className="notice info">
        Kết quả cho biết luật nào khớp với nội dung bạn nhập. Thao tác thử luật
        không gửi tin nhắn.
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
          <p className="hint">
            Văn bản đã chuẩn hóa: “{result.normalizedText}”.{" "}
            {result.decision === "MATCH"
              ? "Sẽ dùng câu trả lời của luật ưu tiên cao nhất."
              : result.decision === "CONFLICT"
                ? "Các luật cùng ưu tiên nhưng nội dung khác nhau — cần người duyệt chọn."
                : "Không có luật nào khớp; nội dung sẽ không được tự động trả lời."}
          </p>
          {!result.matches.length ? (
            <Empty>Không có luật nào khớp.</Empty>
          ) : (
            <div className="table-scroll">
              <table>
                <thead>
                  <tr>
                    <th>Từ khóa</th>
                    <th>Loại khớp</th>
                    <th>Ưu tiên</th>
                    <th>Câu trả lời / nguồn</th>
                  </tr>
                </thead>
                <tbody>
                  {result.matches.map((m) => (
                    <tr key={m.ruleId}>
                      <td>{m.keyword}</td>
                      <td>
                        {m.matchType === "WORD"
                          ? "Khớp từ (WORD)"
                          : "Khớp cụm (PHRASE)"}
                      </td>
                      <td>{m.priority}</td>
                      <td>
                        {m.replyText ||
                          (m.sourceDocId ? `Nguồn FAQ: ${m.sourceDocId}` : "—")}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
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
        Dùng mẫu cố định để trả lời bình luận và chào khách nhắn Messenger (tối
        đa một lời chào/người/60 phút). Biến {"{name}"} được thay bằng tên
        Facebook; thiếu tên sẽ dùng “bạn”. Messenger cần quyền pages_messaging.
        Cấu hình này chung với mục Kết nối Facebook tại trang Cài đặt.
      </p>
      <Notice error={error || loadError} message={notice} />
      {admin && loading ? (
        <p>Đang tải cấu hình lời chào…</p>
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
            </div>
            <label className="mt">
              <input type="checkbox" name="confirmAutomatic" /> Tôi đã xem các
              mẫu và cho phép hệ thống tự gửi theo các luồng được bật.
            </label>
            <button className="btn mt" type="submit">
              {busy ? "Đang lưu…" : "Lưu mẫu và trạng thái"}
            </button>
          </fieldset>
          {!admin && (
            <p className="hint mt">
              Chỉ quản trị viên được cấu hình lời chào tự động. Bạn đang ở chế
              độ chỉ xem.
            </p>
          )}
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
    label: "Chế độ theo kênh",
    content: <ChannelModesSection />,
  },
  { id: "brand", label: "Giọng thương hiệu", content: <BrandVoiceSection /> },
  {
    id: "rules",
    label: "Luật từ khóa",
    content: (
      <div className={styles.split}>
        <KeywordRulesSection />
        <DryRunSection />
      </div>
    ),
  },
  { id: "greetings", label: "Lời chào", content: <GreetingTemplatesSection /> },
];

export default function AutomationSettingsPage() {
  const [active, setActive] = useState("channels");
  return (
    <>
      <PageTitle
        title="Tự động hóa"
        description="Quản lý cách trả lời bình luận và tin nhắn trên Facebook."
      />
      <div role="group" aria-label="Cấu hình tự động hóa" className="tabs">
        {sections.map(({ id, label }) => (
          <button
            type="button"
            key={id}
            aria-controls={`automation-${id}`}
            aria-pressed={id === active}
            className={id === active ? "active" : ""}
            onClick={() => setActive(id)}
          >
            {label}
          </button>
        ))}
      </div>
      {/* Keep forms mounted so switching sections preserves unsaved input. */}
      {sections.map(({ id, content }) => (
        <div key={id} id={`automation-${id}`} hidden={id !== active}>
          {content}
        </div>
      ))}
    </>
  );
}
