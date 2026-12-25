import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { HttpError } from "../../lib/errors.js";

const run = promisify(execFile);

export async function checkKieMediaTools() {
  try {
    const [encoders] = await Promise.all([
      run("ffmpeg", ["-hide_banner", "-encoders"], { timeout: 3000 }),
      run("ffprobe", ["-version"], { timeout: 3000 }),
    ]);
    if (/\blibx264\b/.test(encoders.stdout)) return;
  } catch {
    // Fail before a billable request if the MP4 cannot be checked or converted.
  }
  throw new HttpError(503, "Cần ffprobe và ffmpeg có libx264 trên backend. Chưa gửi yêu cầu tạo video.");
}

// Grok can round a 720p portrait frame to 704x1280 and add a final frame.
// Correct small encoder differences only. Never enlarge a lower quality tier.
export async function fitKieVideo(bytes, source, { width, height, duration }) {
  if (source.verification !== "FFPROBE")
    throw new Error("Cần ffprobe để xác minh MP4 Grok Imagine.");
  if (Math.abs(source.width - width) > 16 || Math.abs(source.height - height) > 16 ||
      Math.abs(source.duration - duration) > 0.1)
    throw new Error("Video Grok Imagine trả về có thời lượng hoặc kích thước khác yêu cầu.");
  if (source.width === width && source.height === height && source.duration <= duration)
    return bytes;

  const dir = await mkdtemp(path.join(tmpdir(), "kie-video-"));
  try {
    const input = path.join(dir, "source.mp4");
    const output = path.join(dir, "output.mp4");
    await writeFile(input, bytes);
    await run("ffmpeg", [
      "-nostdin", "-v", "error", "-protocol_whitelist", "file", "-i", input,
      "-map", "0:V:0", "-map", "0:a:0?", "-t", String(duration),
      "-vf", `scale=${width}:${height}:force_original_aspect_ratio=increase:flags=lanczos,crop=${width}:${height},setsar=1`,
      "-c:v", "libx264", "-threads", "3", "-preset", "fast", "-crf", "17", "-pix_fmt", "yuv420p",
      "-c:a", "aac", "-ar", "48000", "-b:a", "128k", "-map_metadata", "-1", "-movflags", "+faststart", output,
    ], { timeout: 90_000 });
    return await readFile(output);
  } catch (err) {
    if (err.code === "ENOENT") throw new Error("Cần ffmpeg để căn khung video Grok Imagine.");
    throw new Error("Không thể căn khung video Grok Imagine.");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
