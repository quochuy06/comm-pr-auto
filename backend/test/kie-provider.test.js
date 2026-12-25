import test from "node:test";
import assert from "node:assert/strict";
import { KIE_CREDITS_PER_SECOND, kieGenerationEnabled, makeKieProvider } from "../src/services/video/kie.js";

const input = { prompt: "Cà phê phin", duration: 15, aspectRatio: "9:16" };
const videoUrl = "https://tempfile.aiquickdraw.com/p/clip.mp4?signature=example";
const ok = (data) => Response.json({ code: 200, data });
const mediaReady = async () => {};

function enable(t) {
  for (const [key, value] of Object.entries({ KIE_ENABLE_VIDEO: "true", KIE_API_KEY: "mock-key" })) {
    const original = process.env[key];
    t.after(() => {
      if (original === undefined) delete process.env[key];
      else process.env[key] = original;
    });
    process.env[key] = value;
  }
}

test("Kie requires explicit enablement and valid duration before any network call", async t => {
  enable(t);
  let calls = 0;
  const provider = makeKieProvider(async () => { calls++; });
  for (const duration of [5, 31, 7.5, undefined])
    await assert.rejects(provider.createJob({ ...input, duration }), { status: 400 });
  delete process.env.KIE_ENABLE_VIDEO;
  assert.equal(kieGenerationEnabled(), false);
  await assert.rejects(provider.createJob(input), { status: 503 });
  process.env.KIE_ENABLE_VIDEO = "true";
  process.env.KIE_API_KEY = "  ";
  assert.equal(kieGenerationEnabled(), false);
  await assert.rejects(provider.createJob(input), { status: 503 });
  assert.equal(calls, 0);
});

test("Kie blocks submission before contacting the provider if local media tools are missing", async t => {
  enable(t);
  const original = process.env.PATH;
  t.after(() => { process.env.PATH = original; });
  process.env.PATH = "";
  let calls = 0;
  const provider = makeKieProvider(async () => { calls++; });
  await assert.rejects(provider.createJob(input), { status: 503, message: /ffprobe.*ffmpeg/ });
  assert.equal(calls, 0);
});

test("Kie checks fractional balance before one Grok POST and downloads without credentials", async t => {
  enable(t);
  const calls = [];
  const states = ["waiting", "queuing", "generating", "success"];
  const taskId = "task_1";
  const provider = makeKieProvider(async (url, options) => {
    calls.push({ url, options });
    if (url.endsWith("/chat/credit")) return ok(67.5);
    if (url.endsWith("/jobs/createTask")) return ok({ taskId });
    if (url.endsWith("/jobs/recordInfo?taskId=task_1"))
      return ok({ taskId, state: states.shift(), resultJson: JSON.stringify({ resultUrls: [videoUrl] }) });
    if (url === videoUrl) return new Response(Buffer.from("MP4 fixture"));
    throw new Error("Unexpected URL");
  }, mediaReady);
  assert.equal(input.duration * KIE_CREDITS_PER_SECOND, 67.5);
  assert.deepEqual(await provider.createJob(input), { providerJobId: taskId });
  assert.equal(calls[0].url, "https://api.kie.ai/api/v1/chat/credit");
  assert.equal(calls[1].url, "https://api.kie.ai/api/v1/jobs/createTask");
  assert.deepEqual(JSON.parse(calls[1].options.body), {
    model: "grok-imagine/text-to-video",
    input: { prompt: input.prompt, duration: 15, aspect_ratio: "9:16", resolution: "720p", mode: "normal", nsfw_checker: true },
  });
  process.env.KIE_ENABLE_VIDEO = "false"; // only creation is gated
  for (const status of ["QUEUED", "QUEUED", "RUNNING"])
    assert.deepEqual(await provider.getJob(taskId), { status });
  assert.deepEqual(await provider.getJob(taskId), { status: "SUCCEEDED", videoUrl });
  assert.deepEqual(calls.map(({ options }) => options.method), ["GET", "POST", "GET", "GET", "GET", "GET"]);
  for (const { options } of calls) {
    assert.equal(options.headers.Authorization, "Bearer mock-key");
    assert.equal(options.redirect, "error");
  }
  assert.deepEqual(await provider.fetchVideo(videoUrl), { bytes: Buffer.from("MP4 fixture"), mimeType: "video/mp4" });
  assert.equal(calls.at(-1).options.headers, undefined);
  assert.equal(calls.at(-1).options.redirect, "error");
});

test("Kie never submits with insufficient or unverified balance, including HTTP 200 errors", async t => {
  enable(t);
  for (const response of [ok(67.49), ok(null), ok("80"), Response.json({ code: 401, data: 80 }), new Response("invalid")]) {
    const methods = [];
    const provider = makeKieProvider(async (_, options) => { methods.push(options.method); return response; }, mediaReady);
    await assert.rejects(provider.createJob(input), err => [402, 502, 503].includes(err.status));
    assert.deepEqual(methods, ["GET"]);
  }
});

test("Kie never retries a lost submit or stores raw error messages", async t => {
  enable(t);
  for (const result of [null, Response.json({ code: 402, msg: "sensitive" }), ok({ taskId: "bad/id" })]) {
    let posts = 0;
    const provider = makeKieProvider(async (_, options) => {
      if (options.method === "GET") return ok(80);
      posts++;
      if (!result) throw new Error("sensitive");
      return result;
    }, mediaReady);
    await assert.rejects(provider.createJob(input), err => !err.message.includes("sensitive"));
    assert.equal(posts, 1);
  }
});

test("Kie polling preserves transient errors for recovery and recognizes terminal failures", async t => {
  enable(t);
  const responses = [
    new Response("", { status: 503 }), Response.json({ code: 429 }),
    ok({ state: "unexpected" }), ok({ state: "success", resultJson: "invalid" }),
    ok({ state: "success", resultJson: "{}" }), ok({ taskId: "other", state: "fail" }),
    ok({ state: "fail", failMsg: "sensitive" }),
  ];
  const provider = makeKieProvider(async () => responses.shift());
  while (responses.length > 1)
    await assert.rejects(provider.getJob("task_1"), err => [429, 502].includes(err.status));
  const failure = await provider.getJob("task_1");
  assert.equal(failure.status, "FAILED");
  assert.doesNotMatch(failure.error, /sensitive/);
});

test("Kie rejects non-CDN URLs and stops downloads over 50 MiB", async () => {
  let downloads = 0;
  const provider = makeKieProvider(async () => {
    downloads++;
    const chunk = Buffer.alloc(1024 * 1024);
    return { ok: true, body: Array(51).fill(chunk) };
  });
  for (const url of [
    "bad", "http://tempfile.aiquickdraw.com/video", "https://tempfile.aiquickdraw.com.example.org/video",
    "https://user@tempfile.aiquickdraw.com/video", "https://tempfile.aiquickdraw.com:8080/video", "https://127.0.0.1/video",
  ]) await assert.rejects(provider.fetchVideo(url), /CDN/);
  assert.equal(downloads, 0);
  await assert.rejects(provider.fetchVideo(videoUrl), /50 MB/);
  assert.equal(downloads, 1);
});
