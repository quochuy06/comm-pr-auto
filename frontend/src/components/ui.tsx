"use client";
import { displayError } from "@/lib/presentation";
import Image from "next/image";
import { useState } from "react";
import { ImageOff } from "lucide-react";
const labels: Record<string, string> = {
  DRAFT: "Đang soạn",
  PENDING_APPROVAL: "Chờ duyệt",
  APPROVED: "Đã duyệt",
  PUBLISHED: "Đã xuất bản",
  PUBLISHING: "Đang gửi / chờ đối soát",
  SENDING: "Đang gửi Facebook",
  UNCERTAIN: "Cần đối soát Facebook",
  REJECTED: "Từ chối",
  CRISIS_ALERT: "Có rủi ro",
  LOW: "Thấp",
  MEDIUM: "Trung bình",
  HIGH: "Cao",
  UNKNOWN: "Chưa đánh giá",
  POSITIVE: "Tích cực",
  NEUTRAL: "Trung tính",
  NEGATIVE: "Tiêu cực",
  CRISIS: "Nghiêm trọng",
  QUEUED: "Đang xếp hàng",
  RUNNING: "Đang xử lý",
  SUCCEEDED: "Hoàn tất",
  COMPLETED: "Hoàn tất",
  PROCESSING: "Đang xử lý",
  PARTIAL: "Cần xử lý ảnh",
  FAILED: "Thất bại",
  CANCELLED: "Đã hủy",
  OPEN: "Đang phân tích",
  RESOLVED: "Đã xử lý",
  PENDING: "Chờ xử lý",
  DONE: "Đã phân tích",
  NONE: "Chưa có",
  COMMENT: "Bình luận",
  MESSENGER: "Messenger",
  OFF: "Tắt",
  WAITING_APPROVAL: "Chờ xác nhận gửi",
  SCHEDULED: "Đã lên lịch",
  EXPIRED: "Đã hết hạn",
  ERROR: "Đã xảy ra lỗi",
  HUMAN: "Cần người xử lý",
  MATCH: "Khớp điều kiện",
  CONFLICT: "Nguồn mâu thuẫn",
  INSUFFICIENT: "Chưa đủ thông tin",
  NOT_REVIEWED: "Chưa kiểm tra",
  MISSING: "Còn thiếu",
  READY: "Sẵn sàng",
  SEMI_AUTO: "Bán tự động",
  AUTO: "Tự động",
  READY_TO_SEND: "Sẵn sàng gửi",
  SKIPPED: "Bỏ qua",
  NEEDS_HUMAN: "Cần người xử lý",
  SENT: "Đã gửi",
  ARCHIVED: "Đã lưu trữ",
  VERIFIED: "Đã tải ảnh",
  MANUAL: "Ảnh thủ công",
};
export const label = (value: string) =>
  Object.hasOwn(labels, value) ? labels[value] : "Chưa xác định";
export function Badge({ value }: { value: string }) {
  return (
    <span
      className={`badge ${["APPROVED", "PUBLISHED", "SUCCEEDED", "COMPLETED", "LOW", "POSITIVE", "RESOLVED", "VERIFIED", "DONE", "READY_TO_SEND", "SENT"].includes(value) ? "good" : ["FAILED", "HIGH", "CRISIS", "NEGATIVE", "REJECTED", "CRISIS_ALERT", "NEEDS_HUMAN"].includes(value) ? "danger" : ["PENDING", "WAITING_APPROVAL", "PENDING_APPROVAL", "QUEUED", "MEDIUM", "UNCERTAIN", "PARTIAL"].includes(value) ? "warn" : ""}`}
    >
      {label(value)}
    </span>
  );
}
export function PageTitle({
  title,
  description,
  children,
}: {
  title: string;
  description?: string;
  children?: React.ReactNode;
}) {
  return (
    <div className="page-title">
      <div>
        <h1>{title}</h1>
        {description && <p>{description}</p>}
      </div>
      {children}
    </div>
  );
}
export function Notice({
  error,
  message,
}: {
  error?: string;
  message?: string;
}) {
  return error ? (
    <div role="alert" className="notice error">
      {displayError(error)}
    </div>
  ) : message ? (
    <div role="status" className="notice success">
      {message}
    </div>
  ) : null;
}
export function Empty({ children }: { children: React.ReactNode }) {
  return <div className="empty">{children}</div>;
}
export function Banner({
  src,
  alt = "Banner bài viết",
}: {
  src: string | null;
  alt?: string;
}) {
  const [failedSrc, setFailedSrc] = useState<string>();
  if (!src || failedSrc === src)
    return (
      <div className="banner-placeholder">
        <ImageOff size={30} />
        <span>
          {failedSrc && failedSrc === src
            ? "Không tải được ảnh. Hãy đổi ảnh hoặc tạo lại."
            : "Chưa có banner hợp lệ"}
        </span>
      </div>
    );
  return (
    <Image
      src={src}
      alt={alt}
      width={1200}
      height={630}
      unoptimized
      className="banner"
      onError={() => setFailedSrc(src)}
    />
  );
}
export const dateTime = (date: string) =>
  new Date(date).toLocaleString("vi-VN");
