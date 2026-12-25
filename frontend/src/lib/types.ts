export type Role = "ADMIN" | "EDITOR" | "REVIEWER";
export interface User {
  id: string;
  name: string;
  email: string;
  role: Role;
}
export interface Campaign {
  id: string;
  name: string;
  description: string | null;
  _count?: { posts: number };
}
export interface ReviewComment {
  source?: string;
  externalId?: string | null;
  sourceHash?: string | null;
  remoteDeleted?: boolean;
  facebookReply?: { id: string; status: string; text: string; sourceHash: string; externalId: string | null; error: string | null; automatic?: boolean } | null;
  analysisMeta?: { issueType: string; urgency: string } | null;
  id: string;
  postId: string;
  author: string;
  text: string;
  sentiment: string;
  risk: string;
  sensitive: boolean;
  analysisStatus: string;
  reason: string | null;
  suggestedReply: string | null;
  replyText: string | null;
  replyStatus: string;
  moderated: boolean;
  createdAt: string;
  post?: { id: string; topic: string };
}
export interface Alert {
  analysisMeta?: { evidenceIds: string[]; verificationSteps: string[] } | null;
  id: string;
  postId: string;
  trigger: string;
  evidence: { id: string; text: string; sentiment: string; risk: string }[];
  status: string;
  summary: string | null;
  statement: string | null;
  actions: string[] | null;
  reviewReason: string | null;
  createdAt: string;
  publishedAt: string | null;
  post?: { id: string; topic: string };
}
export interface Job {
  id: string;
  entityId: string;
  kind: string;
  status: string;
  error: string | null;
  createdAt: string;
}
export interface Post {
  schedule?: { id: string; target: string; permalink: string | null; commentsSyncedAt: string | null; commentSyncError: string | null; metricSnapshots: { capturedAt: string; metrics: { reactions: number | null; comments: number | null; shares: number | null; views?: number | null; insightsError?: string | null; note: string } }[] } | null;
  id: string;
  topic: string;
  targetAudience: string | null;
  tone: string | null;
  platform: string;
  headline: string | null;
  content: string | null;
  bannerUrl: string | null;
  imagePrompt: string | null;
  imageStatus: string;
  imageReviewStatus: string;
  imageError: string | null;
  imageReview: {
    reason: string;
    observed: string;
    missingElements: string[];
    confidence: number;
  } | null;
  risk: string;
  reviewReason: string | null;
  approvedBy: string | null;
  status: string;
  createdAt: string;
  campaign: Campaign | null;
  comments: ReviewComment[];
  alerts: Alert[];
  job?: Job | null;
}
export interface Settings {
  mode: "MANUAL" | "CONDITIONAL";
  negativeThreshold: number;
  windowMinutes: number;
}
export type VideoStatus = "PENDING" | "SUCCEEDED" | "FAILED";
export type VideoAspectRatio = "16:9" | "9:16" | "1:1";
export interface VideoJobResult {
  url: string;
  sha256: string;
  mimeType: string;
  duration: number;
  width: number;
  height: number;
  codec: string;
  verification: "FFPROBE" | "CONTAINER_ONLY";
}
export interface VideoJob {
  jobId: string;
  assetId: string | null;
  status: VideoStatus;
  provider: "fal" | "agnes" | "mock" | "kie";
  prompt: string;
  params: {
    duration: number;
    aspectRatio: VideoAspectRatio;
    width: number;
    height: number;
    scriptVersion: number;
    phase?: "STUDIO_QUEUED" | "QUEUED" | "RUNNING";
  };
  result: VideoJobResult | null;
  approval: { sha256: string; reviewedBy: string; reviewedAt: string } | null;
  error: string | null;
  createdAt: string;
  updatedAt: string;
}
// PHUC-API03: hàng duyệt phản hồi hai kênh (Comment/Messenger)
export type ReplyChannel = "COMMENT" | "MESSENGER";
export type ReplyMode = "OFF" | "SEMI_AUTO" | "AUTO";
export type ReplyDecisionKind =
  | "PENDING_APPROVAL"
  | "READY_TO_SEND"
  | "SKIPPED"
  | "NEEDS_HUMAN";
export type ReplyReviewStatus = "PENDING" | "APPROVED" | "REJECTED";
type ReplyTelemetry = {
  requestId: string;
  task: string;
  latencyMs?: number;
  errorCode: string | null;
  fallbackReason?: string | null;
  provider?: string;
};
export interface ReplySourceSnapshot {
  acknowledgement?: string;
  reviewDraft?: string;
  classificationTelemetry?: ReplyTelemetry | null;
  answerTelemetry?: ReplyTelemetry | null;
  sources?: {
    id: string;
    version: number;
    pageId?: string;
    documentId?: string;
    chunkId?: string;
    title?: string;
    locator?: string;
    excerpt?: string;
  }[];
  pageId?: string;
  requestId?: string;
  classification?: {
    sentiment?: "POSITIVE" | "NEUTRAL" | "NEGATIVE" | "CRISIS";
    intent?: "INFORMATION" | "PURCHASE" | "COMPLAINT" | "OTHER";
    risk?: "LOW" | "MEDIUM" | "HIGH";
    sensitive?: boolean;
  } | null;
}
export interface ReplyDecision {
  suggestionKind?: "KNOWLEDGE" | "ACKNOWLEDGEMENT" | "REVIEW" | null;
  deliveryBlock?: string | null;
  id: string;
  pageId: string;
  channel: ReplyChannel;
  inboundId: string | null;
  inboundText: string;
  mode: ReplyMode;
  decision: ReplyDecisionKind;
  ruleId: string | null;
  replyText: string | null;
  sourceSnapshot: ReplySourceSnapshot | null;
  reason: string | null;
  status: ReplyReviewStatus;
  reviewedBy: string | null;
  reviewedAt: string | null;
  createdAt: string;
  updatedAt?: string;
  sendStatus?: "PENDING" | "SENDING" | "SENT" | "FAILED" | "UNCERTAIN" | "SKIPPED" | null;
  sendError?: string | null;
  attemptedAt?: string | null;
  advice?: { incomingAt: string; createdAt: string } | null;
  externalReplyId?: string | null;
  escalatedAt?: string | null;
  adviceKey?: string | null;
}
// HUY-API02: cấu hình PR, nội dung PR và hàng đợi gửi (outbox) của Page
export type PrMode = "OFF" | "SEMI_AUTO" | "AUTO";
export type PrContentStatus = "DRAFT" | "APPROVED" | "ARCHIVED";
export type PrOutboxStatus = "WAITING_APPROVAL" | "PENDING" | "SENDING" | "SENT" | "FAILED" | "UNCERTAIN" | "CANCELLED";
export interface PrConfig {
  id?: string;
  pageId: string;
  mode: PrMode;
  version: number;
}
export interface PrContent {
  id: string;
  pageId: string;
  text: string;
  version: number;
  status: PrContentStatus;
  createdBy: string | null;
  reviewedBy: string | null;
  reviewedAt: string | null;
  approvedVersion: number | null;
  createdAt: string;
  updatedAt?: string;
}
export interface PrOutbox {
  id: string;
  publicationKey: string;
  postId: string | null;
  scheduleId: string | null;
  pageId: string;
  contentId: string | null;
  contentSnapshot: { contentId: string; version: number; text: string } | null;
  status: PrOutboxStatus;
  externalId: string | null;
  error: string | null;
  createdAt: string;
  updatedAt?: string;
}
export interface Dashboard {
  posts: number;
  campaigns: number;
  pending: number;
  comments: number;
  alerts: number;
  sentiments: { sentiment: string; _count: { _all: number } }[];
  jobs: Job[];
  audits: {
    id: string;
    actor: string;
    action: string;
    detail: string | null;
    createdAt: string;
  }[];
  trend: { date: string; total: number; negative: number }[];
}
