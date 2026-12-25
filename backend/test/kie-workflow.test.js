import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import db from "../src/prisma.js";
import { getVideoProvider, requireVideoGeneration, videoGenerationOptions } from "../src/services/video/provider.js";
import { checkKieMediaTools, fitKieVideo } from "../src/services/video/kieMedia.js";
import { createVideoJob, getVideoState, processLocalVideoQueue, validateVideoInput, verifyVideo } from "../src/services/videoJobs.js";

test("Studio selects Kie explicitly and exposes its limits only, never the key", t => {
  const env = process.env;
  t.after(() => { process.env = env; });
  process.env = { VIDEO_PROVIDER: "kie", KIE_API_KEY: "fixture-only" };
  assert.equal(getVideoProvider().name, "kie");
  assert.equal(videoGenerationOptions().enabled, false);

  process.env.KIE_ENABLE_VIDEO = "true";
  process.env.KIE_API_KEY = " ";
  assert.equal(videoGenerationOptions().enabled, false);
  process.env.KIE_API_KEY = "fixture-only";
  const options = videoGenerationOptions();
  assert.equal(options.provider, "kie");
  assert.equal(options.enabled, true);
  assert.equal(options.minDuration, 6);
  assert.equal(options.maxDuration, 30);
  assert.equal(options.creditsPerSecond, 4.5);
  assert.doesNotMatch(JSON.stringify(options), /fixture-only/);
  assert.equal(getVideoProvider("fal").name, "fal");
});

test("An outdated Studio tab cannot switch the billed provider", t => {
  const original = process.env;
  t.after(() => { process.env = original; });
  process.env = { VIDEO_PROVIDER: "kie", KIE_ENABLE_VIDEO: "true", KIE_API_KEY: "fixture" };
  assert.throws(() => requireVideoGeneration(), { status: 409 });
  assert.throws(() => requireVideoGeneration("fal"), { status: 409 });
  assert.equal(requireVideoGeneration("kie").name, "kie");
  process.env.VIDEO_PROVIDER = "mock";
  assert.throws(() => requireVideoGeneration("kie"), { status: 409 });
  assert.equal(requireVideoGeneration().name, "mock");
});

test("Kie defaults to a 15-second vertical 720p video while legacy defaults stay unchanged", () => {
  const input = { prompt: "Hiên Cà Phê" };
  const kie = validateVideoInput(input, "kie");
  assert.equal(kie.duration, 15);
  assert.equal(kie.aspectRatio, "9:16");
  assert.deepEqual([kie.width, kie.height], [720, 1280]);
  const fal = validateVideoInput(input, "fal");
  assert.equal(fal.duration, 5);
  assert.equal(fal.aspectRatio, "16:9");
});

test("Kie accepts whole seconds from 6 through 30 and rejects out-of-range input before queuing", () => {
  const validate = duration => validateVideoInput({ prompt: "Hiên Cà Phê", duration }, "kie");
  for (const duration of [6, 15, 20, 30]) assert.equal(validate(duration).duration, duration);
  for (const duration of [null, "", 0, 3, 5, 6.5, 31, "invalid"])
    assert.throws(() => validate(duration), { status: 400 });
});

test("Kie keeps exact MP4s and refuses a mismatched tier or duration", async () => {
  const bytes = Buffer.from("fixture");
  const target = validateVideoInput({ prompt: "Hiên" }, "kie");
  const source = { ...target, verification: "FFPROBE" };
  assert.equal(await fitKieVideo(bytes, source, target), bytes);
  for (const bad of [{ width: 480, height: 854 }, { duration: 5 }, { verification: "CONTAINER_ONLY" }])
    await assert.rejects(fitKieVideo(bytes, { ...source, ...bad }, target), /Grok Imagine/);
});

test("Kie 704x1280 with one extra frame becomes exactly 15s at 720x1280", async t => {
  let bytes;
  try {
    execFileSync("ffprobe", ["-version"]);
    bytes = execFileSync("ffmpeg", [
      "-v", "error", "-f", "lavfi", "-i", "color=size=704x1280:rate=24",
      "-frames:v", "361", "-c:v", "libx264", "-preset", "ultrafast", "-threads", "2",
      "-movflags", "frag_keyframe+empty_moov", "-f", "mp4", "pipe:1",
    ], { timeout: 20000 });
  } catch (err) {
    if (err.code === "ENOENT") return t.skip("ffmpeg and ffprobe are required");
    throw err;
  }
  await checkKieMediaTools();
  const target = validateVideoInput({ prompt: "Hiên" }, "kie");
  const source = await verifyVideo(bytes);
  assert.equal(source.width, 704);
  assert.ok(source.duration > 15);
  const result = await verifyVideo(await fitKieVideo(bytes, source, target), { forFacebook: true });
  assert.deepEqual([result.duration, result.width, result.height, result.codec], [15, 720, 1280, "h264"]);
});

test("Local queue honors the Kie gate, request identity and provider ID across polls",
  { skip: process.env.RUN_DB_TESTS !== "true" }, async t => {
    const provider = getVideoProvider("kie");
    const original = process.env;
    process.env = { ...original, VIDEO_PROVIDER: "kie", KIE_ENABLE_VIDEO: "false", KIE_API_KEY: "fixture" };
    t.after(() => { process.env = original; });
    const first = { requestId: randomUUID(), prompt: "Hiên Cà Phê" };
    const second = { ...first, requestId: randomUUID() };
    const ids = [first.requestId, second.requestId];
    t.after(() => db.workflowJob.deleteMany({ where: { id: { in: ids } } }));
    await createVideoJob(db, first, { enqueue: true });
    await processLocalVideoQueue(db, ids);
    const disabled = await getVideoState(db, first.requestId);
    assert.equal(disabled.status, "FAILED");
    assert.match(disabled.error, /Chưa bật/);

    const submit = t.mock.method(provider, "createJob", async () => ({ providerJobId: "kie-fixture" }));
    const poll = t.mock.method(provider, "getJob", async id => {
      assert.equal(id, "kie-fixture");
      return { status: "FAILED", error: "Fixture provider failure" };
    });
    process.env.KIE_ENABLE_VIDEO = "true";
    await createVideoJob(db, second, { enqueue: true });
    await createVideoJob(db, second, { enqueue: true });
    await assert.rejects(createVideoJob(db, { ...second, duration: 15, aspectRatio: "9:16" },
      { enqueue: true, provider: getVideoProvider("mock") }), { status: 409 });
    await processLocalVideoQueue(db, ids);
    process.env.KIE_ENABLE_VIDEO = "false";
    await processLocalVideoQueue(db, ids);
    await processLocalVideoQueue(db, ids);
    assert.equal((await getVideoState(db, second.requestId)).error, "Fixture provider failure");
    assert.equal(submit.mock.callCount(), 1);
    assert.equal(poll.mock.callCount(), 1);
  });
