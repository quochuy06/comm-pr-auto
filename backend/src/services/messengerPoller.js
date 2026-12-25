import { wakeAdviceWorker } from "./adviceWorker.js";
import { adviceRuntimeEnabled } from "./automationMode.js";
import { createFacebookClient } from "./facebook.js";
import { ingestInboxMessage, pollFacebookInbox } from "./facebookAutomation.js";

const normalInterval = 15_000;
const fullInterval = 60_000;
const recentWindow = 5 * 60_000;

function recentInterval() {
  const ms = Number(process.env.MESSENGER_RECENT_POLL_MS);
  return Number.isSafeInteger(ms) && ms > 0 && ms < normalInterval ? Math.max(3000, ms) : 0;
}

// The same one-second worker tick may also run on webhook delivery. Keep one
// read in flight and share the cooldown across recent and full inbox reads.
export function createMessengerPoller(db, {
  clientFactory = createFacebookClient, now = Date.now, stopped = () => false, wake = wakeAdviceWorker,
} = {}) {
  let busy = false, nextAt = 0, nextFullAt = 0, cooldown = 0;
  const seen = new Set();
  const inactive = () => stopped() || process.env.BACKGROUND_JOBS_ENABLED === "false";
  const receive = async (clientDb, message, pageId) => {
    if (inactive() || !message?.id || message.from?.id === pageId) return;
    const key = pageId + ":" + message.id;
    if (seen.has(key)) return;
    const at = now();
    const recent = Date.parse(message.created_time) >= at - recentWindow;
    await ingestInboxMessage(clientDb, message, pageId, new Date(at), () => {
      if (recent && !inactive()) wake(clientDb);
    });
    // Keep only a bounded set of recent IDs, never customer text. A race with
    // the signed webhook still goes through the transactional inbound upsert.
    if (recent) {
      seen.add(key);
      if (seen.size > 128) seen.delete(seen.values().next().value);
    }
  };
  return async function poll() {
    const at = now();
    if (busy || inactive() || at < nextAt) return;
    busy = true;
    try {
      const client = clientFactory();
      const interval = recentInterval();
      const config = interval && adviceRuntimeEnabled() && await db.automationChannel.findUnique({
        where: { pageId_channel: { pageId: client.pageId, channel: "MESSENGER" } },
        select: { mode: true },
      });
      if (inactive()) return;
      const fast = config?.mode === "AUTO" && adviceRuntimeEnabled();
      nextAt = at + (fast ? interval : normalInterval);
      if (fast && at < nextFullAt) {
        const { messages, usagePercent } = await client.recentInbox();
        if (usagePercent >= 50) {
          cooldown = usagePercent >= 90 ? 300_000 : fullInterval;
          nextAt = now() + cooldown;
        } else cooldown = 0;
        for (const message of messages) {
          if (inactive() || !adviceRuntimeEnabled()) return;
          if (Date.parse(message?.created_time) >= now() - recentWindow)
            await receive(db, message, client.pageId);
        }
      } else {
        await pollFacebookInbox(db, client, receive);
        nextFullAt = at + (fast ? fullInterval : normalInterval);
        cooldown = 0;
      }
    } catch (error) {
      // Keep webhooks available even while Meta is throttling inbox reads.
      const rateLimited = error?.metadata?.httpStatus === 429 ||
        [4, 17, 32, 613].includes(error?.metadata?.graphCode);
      cooldown = Math.min(300_000, Math.max(cooldown * 2, rateLimited ? fullInterval : normalInterval));
      nextAt = now() + cooldown;
    } finally {
      busy = false;
    }
  };
}
