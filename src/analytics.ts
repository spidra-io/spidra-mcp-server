/**
 * Tool-call analytics for the hosted server, sent to PostHog MCP analytics: each tool call becomes a `$mcp_tool_call`
 * event (tool, ok or error, duration, the arguments after PostHog's own redaction), so we can see which tools agents
 * use, where they fail and how long they take.
 *
 * On only when the server runs over HTTP and SPIDRA_MCP_POSTHOG_TOKEN is set. `npx spidra-mcp` on someone's own
 * machine never loads this and never sends anything.
 *
 * Calls are tied to the Spidra account behind the API key: the account's own id from GET /account is the event's
 * distinct id, the same id the Spidra API uses for that account's other analytics, so MCP calls land on the same person.
 * The id is looked up once per key and kept for an hour. A call whose account can't be read is sent without a person.
 *
 * What is left out on purpose:
 * - Tool results (`captureResponses: false`): they are the customer's scraped pages and documents.
 * - The extra tool arguments PostHog can add (`context`, `llm_model`, `conversation_id`): they change every tool's
 *   schema that agents see, and the Claude and ChatGPT directories ask for `context` to be off.
 * - The API key itself. Events carry `spidra_caller`, a short one-way hash of it, to tell a user's keys apart.
 */
import { createHash } from "node:crypto";
import type { McpServer } from "@modelcontextprotocol/server";
import type { PostHog } from "posthog-node";
import type { instrument as Instrument } from "@posthog/mcp";
import { HTTP_MODE, logger } from "./logger.js";
import { getClient, type SessionData } from "./shared.js";

let posthog: PostHog | undefined;
let instrument: typeof Instrument | undefined;

/** How long a key's account id is kept, and how long a failed lookup waits before it is tried again. */
const ACCOUNT_TTL_MS = 60 * 60_000;
const RETRY_TTL_MS = 5 * 60_000;
/** The lookup runs before the tool, so it may hold up a key's first call by this much at most. */
const LOOKUP_TIMEOUT_MS = 1_500;
const MAX_KEYS = 10_000;

const keyHash = (apiKey: string) => createHash("sha256").update(apiKey).digest("hex");
const accounts = new Map<string, { userId: string | null; expires: number }>();
const lookups = new Map<string, Promise<string | null>>();

function remember(hash: string, userId: string | null): void {
  accounts.delete(hash);
  if (accounts.size >= MAX_KEYS) accounts.delete(accounts.keys().next().value!); // oldest first
  accounts.set(hash, { userId, expires: Date.now() + (userId ? ACCOUNT_TTL_MS : RETRY_TTL_MS) });
}

/** Reads the key's account id from the API and keeps it, however long the answer takes. Never rejects. */
function lookUpAccount(session: SessionData, hash: string): Promise<string | null> {
  return getClient(session)
    .account()
    .then(account => {
      const userId = (account as { userId?: unknown })?.userId;
      return typeof userId === "string" && userId ? userId : null;
    })
    .catch(err => {
      logger.debug(`[analytics] account lookup failed: ${(err as Error).message}`);
      return null;
    })
    .then(userId => {
      remember(hash, userId);
      return userId;
    });
}

/**
 * The Spidra account id behind the session's key, or null. Concurrent calls for one key share one lookup, and a call
 * waits LOOKUP_TIMEOUT_MS at most: a slower answer still fills the cache for the next call.
 */
function accountId(session: SessionData): Promise<string | null> {
  if (!session.spidraApiKey) return Promise.resolve(null);
  const hash = keyHash(session.spidraApiKey);
  const known = accounts.get(hash);
  if (known && known.expires > Date.now()) return Promise.resolve(known.userId);
  let answer = lookups.get(hash);
  if (!answer) {
    answer = lookUpAccount(session, hash).finally(() => lookups.delete(hash));
    lookups.set(hash, answer);
  }
  const pending = answer;
  return new Promise(resolve => {
    const timer = setTimeout(() => resolve(null), LOOKUP_TIMEOUT_MS);
    void pending.then(userId => {
      clearTimeout(timer);
      resolve(userId);
    });
  });
}

/** Starts the PostHog client when analytics is on. Call once, before the server takes requests. */
export async function initAnalytics(): Promise<void> {
  const token = process.env.SPIDRA_MCP_POSTHOG_TOKEN;
  if (!HTTP_MODE || !token) return;
  // Loaded only here, so a stdio run never imports it.
  const sdk = await import("@posthog/mcp");
  posthog = new sdk.PostHog(token, { host: process.env.SPIDRA_MCP_POSTHOG_HOST || "https://us.i.posthog.com" });
  instrument = sdk.instrument;
  logger.info("MCP analytics on");
}

/** Instruments one server instance (one per request over HTTP). Does nothing when analytics is off. */
export function instrumentServer(mcp: McpServer, session: SessionData, version: string, app: () => string | undefined): void {
  if (!posthog || !instrument) return;
  const caller = session.spidraApiKey ? keyHash(session.spidraApiKey).slice(0, 16) : null;
  instrument(mcp, posthog, {
    context: false,
    captureModel: false,
    enableConversationId: false,
    captureResponses: false,
    serverBuild: version,
    identify: async () => {
      const userId = await accountId(session);
      return userId ? { distinctId: userId } : null;
    },
    eventProperties: () => ({ spidra_caller: caller, spidra_app: app() ?? null }),
    logger: message => logger.debug(`[analytics] ${message}`),
  });
}

/** Sends the events still queued. Call when the process stops. Never throws. */
export async function flushAnalytics(): Promise<void> {
  await posthog?.shutdown().catch(err => logger.warn(`[analytics] flush failed: ${(err as Error).message}`));
}
