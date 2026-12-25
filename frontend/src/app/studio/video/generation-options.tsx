import type { VideoJob } from "@/lib/types";

export type VideoOptions = {
  provider: VideoJob["provider"];
  enabled: boolean;
  minDuration?: number;
  maxDuration: number;
  creditsPerSecond?: number;
};

export function validDuration(options: VideoOptions | null, seconds: number) {
  return (
    Number.isInteger(seconds) &&
    seconds >= (options?.minDuration ?? 3) &&
    seconds <= (options?.maxDuration ?? 30)
  );
}

export function VideoEstimate({
  options,
  seconds,
}: {
  options: VideoOptions | null;
  seconds: number;
}) {
  if (options?.provider !== "kie") return null;
  const rate = options.creditsPerSecond;
  return (
    <p className="hint mb" aria-live="polite">
      {!validDuration(options, seconds) ? (
        <>
          Grok Imagine hỗ trợ từ {options.minDuration ?? 3} đến{" "}
          {options.maxDuration} giây.
        </>
      ) : rate ? (
        <>
          Tạo video {seconds} giây ở 720p dự kiến dùng{" "}
          <strong>{(seconds * rate).toLocaleString("vi-VN")} credit</strong>.
        </>
      ) : (
        "Chưa có đơn giá tạo video của Kie.ai."
      )}
    </p>
  );
}
