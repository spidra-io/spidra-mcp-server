/*
 * Which AI app is calling, as a short key the Spidra API stores with each job ("mcp:cursor"), so the dashboard can
 * show "MCP · Cursor". It comes from the client's own name (clientInfo in the MCP handshake, or the 2026 per-request
 * envelope), else the platform it calls from (Anthropic or OpenAI servers), else a known app in its User-Agent. It is
 * for reporting only.
 */

const KNOWN: [RegExp, string][] = [
  [/claude[\s_-]*code/, "claude-code"],
  [/claude|anthropic/, "claude"],
  [/chatgpt|openai/, "chatgpt"],
  [/codex/, "codex"],
  [/cursor/, "cursor"],
  [/windsurf|codeium/, "windsurf"],
  [/visual[\s_-]*studio[\s_-]*code|vscode|copilot/, "vscode"],
  [/gemini/, "gemini"],
  [/\broo\b|roo[\s_-]*code|roo-cline/, "roo-code"],
  [/cline/, "cline"],
  [/\bzed\b/, "zed"],
  [/goose/, "goose"],
  [/opencode/, "opencode"],
  [/\bkiro\b/, "kiro"],
  [/lm[\s_-]*studio/, "lm-studio"],
  [/\bn8n\b/, "n8n"],
  [/raycast/, "raycast"],
  [/\bcontinue\b/, "continue"],
];

const known = (text: string): string | undefined => KNOWN.find(([re]) => re.test(text))?.[1];

/** A client name as a key: a known app, else the name as a slug of at most 16 characters. */
export function appKey(name: string | undefined): string | undefined {
  const text = name?.toLowerCase().trim();
  if (!text) return undefined;
  const slug = text
    .replace(/[^a-z0-9.]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 16)
    .replace(/-+$/, "");
  return known(text) ?? (slug || undefined);
}

/** A known app named in a User-Agent; undefined for generic ones (node, undici, python-httpx, curl). */
export function appFromUserAgent(userAgent: string | undefined): string | undefined {
  return userAgent ? known(userAgent.toLowerCase()) : undefined;
}

/** The app for a call from one of the AI platforms that call from their own servers. */
export function appFromPlatform(platform: "anthropic" | "openai" | undefined): string | undefined {
  return platform === "anthropic" ? "claude" : platform === "openai" ? "chatgpt" : undefined;
}
