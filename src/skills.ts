import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { McpServer } from "@modelcontextprotocol/server";
import type { SkillCatalog } from "@modelcontextprotocol/server/ext/skills";
import { loadSkills } from "@modelcontextprotocol/server/ext/skills/node";
import { logger } from "./logger.js";

/*
 * Agent Skills served over MCP (the io.modelcontextprotocol/skills extension, SEP-2640): how-to guides a client loads
 * only when a task needs them, e.g. Claude's "spidra:web-data". They're the same folders the Claude Code plugin ships
 * (plugin/skills), so there is one copy. Only 2026-07-28 sessions see them; older clients get the server as before.
 *
 * Every edit to a skill's files makes clients ask the user to approve it again, so change them deliberately.
 */

/** plugin/skills next to dist/ (in the npm package) or src/ (in the repo). */
export const SKILLS_DIR = fileURLToPath(new URL("../plugin/skills", import.meta.url));

let catalog: SkillCatalog | undefined;

/** Loads the skills once at startup. A problem is logged and the server runs without skills, never crashes. */
export async function initSkills(dir: string = SKILLS_DIR): Promise<void> {
  if (!existsSync(dir)) {
    logger.warn(`No skills folder at ${dir}; serving without skills.`);
    return;
  }
  try {
    // Not strict: a skill with a problem is skipped (and logged) instead of taking the others down with it.
    // tests/skills.test.mjs fails on any skill that isn't served.
    catalog = await loadSkills(dir, {
      // Skills only change with a release, and they're the same for everyone.
      cacheHint: { ttlMs: 3_600_000, cacheScope: "public" },
      onWarning: w => logger.warn(`skills: ${JSON.stringify(w)}`),
    });
  } catch (err) {
    catalog = undefined;
    logger.error(`Couldn't load the skills, serving without them: ${(err as Error).message}`);
  }
}

/** Serves the loaded skills on one server instance. Must run before it connects. */
export function attachSkills(mcp: McpServer): void {
  catalog?.attach(mcp);
}

/** The skills being served, for logs and tests. */
export const skillNames = (): string[] => catalog?.entries.map(s => s.frontmatter.name as string) ?? [];
