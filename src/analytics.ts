/**
 * Tool-call analytics for the hosted server, sent to PostHog MCP analytics: each tool call becomes a `$mcp_tool_call`
 * event (tool, ok or error, duration, the arguments after PostHog's own redaction), so we can see which tools agents
 * use, where they fail and how long they take.
 *
 * On only when the server runs over HTTP and SPIDRA_MCP_POSTHOG_TOKEN is set. `npx spidra-mcp` on someone's own
 * machine never loads this and never sends anything.
 *
 * What is left out on purpose:
 * - Tool results (`captureResponses: false`): they are the customer's scraped pages and documents.
 * - The extra tool arguments PostHog can add (`context`, `llm_model`, `conversation_id`): they change every tool's
 *   schema that agents see, and the Claude and ChatGPT directories ask for `context` to be off.
 * - The API key. Calls carry `spidra_caller`, a short one-way hash of it, so distinct callers can be counted without
 *   creating a person per key in the shared PostHog project.
 */
import { createHash } from "node:crypto";
import type { McpServer } from "@modelcontextprotocol/server";
import type { PostHog } from "posthog-node";
import type { instrument as Instrument } from "@posthog/mcp";
import { HTTP_MODE, logger } from "./logger.js";
import type { SessionData } from "./shared.js";

let posthog: PostHog | undefined;
let instrument: typeof Instrument | undefined;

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
  const caller = session.spidraApiKey ? createHash("sha256").update(session.spidraApiKey).digest("hex").slice(0, 16) : null;
  instrument(mcp, posthog, {
    context: false,
    captureModel: false,
    enableConversationId: false,
    captureResponses: false,
    serverBuild: version,
    eventProperties: () => ({ spidra_caller: caller, spidra_app: app() ?? null }),
    logger: message => logger.debug(`[analytics] ${message}`),
  });
}

/** Sends the events still queued. Call when the process stops. Never throws. */
export async function flushAnalytics(): Promise<void> {
  await posthog?.shutdown().catch(err => logger.warn(`[analytics] flush failed: ${(err as Error).message}`));
}
