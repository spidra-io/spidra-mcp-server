// Skills over MCP (io.modelcontextprotocol/skills, SEP-2640): the server serves the plugin's skills to 2026-07-28
// clients, the files verify against their digests, every tool a skill names exists, and older clients keep working.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readdirSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import path from "node:path";

import { Client as ModernClient } from "@modelcontextprotocol/client";
import { StdioClientTransport as ModernStdio } from "@modelcontextprotocol/client/stdio";
import { SkillsClient } from "@modelcontextprotocol/client/ext/skills";
import { Client as LegacyClient } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport as LegacyStdio } from "@modelcontextprotocol/sdk/client/stdio.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, "..");
const SERVER_ENTRY = process.env.SPIDRA_MCP_ENTRY || path.join(ROOT, "dist", "index.js");
const SKILL_FOLDERS = readdirSync(path.join(ROOT, "plugin", "skills")).sort();
// tools/list and the skills calls never reach the API; the URL only has to pass the server's own check.
const env = () => ({ ...process.env, SPIDRA_API_KEY: "spd_skills_key", SPIDRA_API_URL: "http://127.0.0.1:9/api" });

async function modern() {
  const client = new ModernClient({ name: "skills-test", version: "1" }, { versionNegotiation: { mode: { pin: "2026-07-28" } } });
  await client.connect(new ModernStdio({ command: process.execPath, args: [SERVER_ENTRY], env: env() }));
  return client;
}

test("a 2026-07-28 client lists every skill in plugin/skills and reads each one, verified", async () => {
  const client = await modern();
  try {
    const skills = new SkillsClient(client);
    assert.equal(skills.supported, true);
    const { skills: entries } = await skills.list();
    assert.deepEqual(entries.map(s => s.frontmatter.name).sort(), SKILL_FOLDERS);
    for (const entry of entries) {
      assert.match(entry.uri, /^skill:\/\/[a-z-]+\/SKILL\.md$/);
      assert.ok(String(entry.frontmatter.description).length > 50, `${entry.frontmatter.name} needs a real description`);
      const file = await skills.read(entry);
      assert.ok(file.body && file.body.length > 200, `${entry.frontmatter.name} has a body`);
    }
  } finally {
    await client.close();
  }
});

test("every spidra_ tool a skill names is a real tool", async () => {
  const client = await modern();
  try {
    const tools = new Set((await client.listTools()).tools.map(t => t.name));
    const skills = new SkillsClient(client);
    for (const entry of (await skills.list()).skills) {
      const { body } = await skills.read(entry);
      for (const name of new Set(body.match(/spidra_[a-z_]+/g) ?? [])) {
        assert.ok(tools.has(name), `${entry.frontmatter.name} names ${name}, which isn't a tool`);
      }
    }
  } finally {
    await client.close();
  }
});

test("resources/list has each skill's SKILL.md and nothing else (the SDK lists them; supporting files stay out)", async () => {
  const client = await modern();
  try {
    const { resources } = await client.listResources();
    assert.deepEqual(resources.map(r => r.uri).sort(), SKILL_FOLDERS.map(f => `skill://${f}/SKILL.md`));
  } finally {
    await client.close();
  }
});

test("a 2025-era client still lists and calls tools, and can read a skill as a plain resource", async () => {
  const client = new LegacyClient({ name: "legacy", version: "1" });
  await client.connect(new LegacyStdio({ command: process.execPath, args: [SERVER_ENTRY], env: env() }));
  try {
    assert.ok((await client.listTools()).tools.length > 0);
    const { contents } = await client.readResource({ uri: "skill://web-data/SKILL.md" });
    assert.match(contents[0].text, /^---\nname: web-data/);
  } finally {
    await client.close();
  }
});

test("the npm package ships the skills (the hosted server runs from it)", () => {
  const out = execFileSync("npm", ["pack", "--dry-run", "--json", "--ignore-scripts"], { cwd: ROOT, encoding: "utf8" });
  const files = JSON.parse(out)[0].files.map(f => f.path);
  for (const folder of SKILL_FOLDERS) assert.ok(files.includes(`plugin/skills/${folder}/SKILL.md`), `${folder} is in the package`);
});
