import { existsSync } from "node:fs";
import { readFile, readdir } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import type { ChatEngine } from "./dev-chat";

export type SkillScope = "zm-docs" | "eekoo" | "user-common" | "claude" | "codex";

export type SkillInfo = {
  name: string;
  description: string;
  scope: SkillScope;
  engines: ChatEngine[];
  manualOnly: boolean;
  recommended: boolean;
  filePath: string;
  displayPath: string;
};

export type AgentInfo = {
  name: string;
  description: string;
  filePath: string;
  codexFilePath?: string;
  readOnly: boolean;
};

export type OptionItem = { id: string; label: string };

export type EngineCapabilities = {
  defaultModel: string;
  defaultEffort: string;
  models: OptionItem[];
  efforts: OptionItem[];
};

export type ChatCapabilities = {
  skills: SkillInfo[];
  agents: AgentInfo[];
  engines: Record<ChatEngine, EngineCapabilities>;
};

const RECOMMENDED_SKILLS = new Set([
  "zm-specify",
  "zm-decision-record",
  "zm-product-discovery",
  "zm-task-capture",
  "zm-doc-audit",
  "zm-change-review",
  "eekoo-web-design",
]);

const VALID_EFFORTS = new Set(["none", "low", "medium", "high", "xhigh", "max", "persistent"]);
const MODEL_RE = /^[A-Za-z0-9._:@/-]{1,80}$/;

export function isValidEffort(value: string): boolean {
  return VALID_EFFORTS.has(value);
}

export function isValidModel(value: string): boolean {
  return MODEL_RE.test(value);
}

export function parseFrontmatter(content: string): Record<string, string> {
  const normalized = content.replace(/\r\n/g, "\n");
  const match = normalized.match(/^---\n([\s\S]*?)\n---/);
  if (!match) return {};
  const lines = match[1]!.split("\n");
  const out: Record<string, string> = {};
  let activeKey = "";
  let blockLines: string[] = [];

  const flush = () => {
    if (activeKey && blockLines.length) {
      out[activeKey] = blockLines.join(" ").replace(/\s+/g, " ").trim();
    }
    activeKey = "";
    blockLines = [];
  };

  for (const line of lines) {
    if (activeKey && (/^\s+/.test(line) || line.trim() === "")) {
      if (line.trim()) blockLines.push(line.trim());
      continue;
    }
    flush();
    const kv = line.match(/^([A-Za-z0-9_-]+):\s*(.*)$/);
    if (!kv) continue;
    const key = kv[1]!;
    const raw = kv[2]!.trim();
    if (raw === ">" || raw === ">-" || raw === "|" || raw === "|-") {
      activeKey = key;
      blockLines = [];
    } else {
      out[key] = raw.replace(/^["']|["']$/g, "").trim();
    }
  }
  flush();
  return out;
}

async function scanSkillDir(
  dir: string,
  scope: SkillScope,
  engines: ChatEngine[],
  displayPrefix: string,
): Promise<SkillInfo[]> {
  if (!existsSync(dir)) return [];
  const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
  const list: SkillInfo[] = [];
  for (const entry of entries) {
    if (!entry.isDirectory() || entry.name.startsWith(".")) continue;
    const filePath = join(dir, entry.name, "SKILL.md");
    if (!existsSync(filePath)) continue;
    try {
      const content = await readFile(filePath, "utf8");
      const fm = parseFrontmatter(content);
      const name = fm.name || entry.name;
      const description = (fm.description || "").slice(0, 220);
      const manualOnly = fm["disable-model-invocation"] === "true";
      list.push({
        name,
        description,
        scope,
        engines,
        manualOnly,
        recommended: RECOMMENDED_SKILLS.has(name),
        filePath,
        displayPath: `${displayPrefix}/${entry.name}/SKILL.md`,
      });
    } catch { /* skip unreadable skill file */ }
  }
  return list;
}

async function scanAgents(hub: string): Promise<AgentInfo[]> {
  const dir = join(hub, ".claude", "agents");
  if (!existsSync(dir)) return [];
  const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
  const list: AgentInfo[] = [];
  for (const entry of entries) {
    if (!entry.isFile() || !entry.name.endsWith(".md")) continue;
    const filePath = join(dir, entry.name);
    const stem = entry.name.slice(0, -3);
    try {
      const content = await readFile(filePath, "utf8");
      const fm = parseFrontmatter(content);
      const codexCandidate = join(hub, ".codex", "agents", `${stem}.toml`);
      list.push({
        name: fm.name || stem,
        description: (fm.description || "").slice(0, 200),
        filePath,
        ...(existsSync(codexCandidate) ? { codexFilePath: codexCandidate } : {}),
        readOnly: true,
      });
    } catch { /* skip unreadable agent file */ }
  }
  return list.sort((a, b) => a.name.localeCompare(b.name));
}

async function readLocalDefaults(home: string): Promise<Record<ChatEngine, { defaultModel: string; defaultEffort: string }>> {
  const defaults: Record<ChatEngine, { defaultModel: string; defaultEffort: string }> = {
    agy: { defaultModel: "", defaultEffort: "" },
    claude: { defaultModel: "", defaultEffort: "" },
    codex: { defaultModel: "", defaultEffort: "" },
  };
  try {
    const agy = JSON.parse(await readFile(join(home, ".gemini", "antigravity-cli", "settings.json"), "utf8")) as Record<string, unknown>;
    if (typeof agy.model === "string") defaults.agy.defaultModel = agy.model;
    if (typeof agy.effort === "string") defaults.agy.defaultEffort = agy.effort;
  } catch { /* ignore */ }
  try {
    const claude = JSON.parse(await readFile(join(home, ".claude", "settings.json"), "utf8")) as Record<string, unknown>;
    if (typeof claude.model === "string") defaults.claude.defaultModel = claude.model;
    if (typeof claude.effortLevel === "string") defaults.claude.defaultEffort = claude.effortLevel;
  } catch { /* ignore */ }
  try {
    const toml = await readFile(join(home, ".codex", "config.toml"), "utf8");
    const m = toml.match(/^\s*model\s*=\s*"([^"]+)"/m);
    const e = toml.match(/^\s*model_reasoning_effort\s*=\s*"([^"]+)"/m);
    if (m?.[1]) defaults.codex.defaultModel = m[1];
    if (e?.[1]) defaults.codex.defaultEffort = e[1];
  } catch { /* ignore */ }
  return defaults;
}

function withDefaultOption(items: OptionItem[], detected: string): OptionItem[] {
  const head: OptionItem = {
    id: "",
    label: detected ? `기본값 (${detected})` : "기본값 (CLI 설정)",
  };
  const rest = items.slice();
  if (detected && isValidModel(detected) && !rest.some(i => i.id === detected)) {
    rest.unshift({ id: detected, label: detected });
  }
  return [head, ...rest];
}

export async function loadCapabilities(hub: string, repo: string, home = homedir()): Promise<ChatCapabilities> {
  const [zmSkills, eekooSkills, userCommon, claudeSkills, codexSkills, agents, defaults] = await Promise.all([
    scanSkillDir(join(hub, ".agents", "skills"), "zm-docs", ["agy", "claude", "codex"], "zm-docs/.agents/skills"),
    scanSkillDir(join(repo, ".agents", "skills"), "eekoo", ["agy", "claude", "codex"], "eekoo/.agents/skills"),
    scanSkillDir(join(home, ".agents", "skills"), "user-common", ["agy", "claude", "codex"], "~/.agents/skills"),
    scanSkillDir(join(home, ".claude", "skills"), "claude", ["claude"], "~/.claude/skills"),
    scanSkillDir(join(home, ".codex", "skills"), "codex", ["codex"], "~/.codex/skills"),
    scanAgents(hub),
    readLocalDefaults(home),
  ]);

  // Project skills win over user-level skills with the same name.
  const merged = new Map<string, SkillInfo>();
  for (const s of [...zmSkills, ...eekooSkills, ...userCommon, ...claudeSkills, ...codexSkills]) {
    const existing = merged.get(s.name);
    if (!existing) {
      merged.set(s.name, s);
    } else if (existing.scope === "user-common" && (s.scope === "claude" || s.scope === "codex")) {
      // Keep user-common copy that already serves all engines.
    }
  }

  const scopeRank: Record<SkillScope, number> = {
    "zm-docs": 0,
    "eekoo": 1,
    "claude": 2,
    "codex": 2,
    "user-common": 3,
  };
  const skills = [...merged.values()].sort((a, b) =>
    Number(b.recommended) - Number(a.recommended)
    || scopeRank[a.scope] - scopeRank[b.scope]
    || a.name.localeCompare(b.name),
  );

  const agyModels: OptionItem[] = [
    { id: "gemini-4-neon-high", label: "Gemini 4 Neon (High)" },
    { id: "gemini-4-neon-xhigh", label: "Gemini 4 Neon (XHigh)" },
    { id: "gemini-4-neon-medium", label: "Gemini 4 Neon (Medium)" },
    { id: "gemini-4-neon-low", label: "Gemini 4 Neon (Low)" },
    { id: "claude-opus-5-5-high", label: "Claude Opus 5.5 (High)" },
    { id: "claude-sonnet-5-5-high", label: "Claude Sonnet 5.5 (High)" },
  ];
  const claudeModels: OptionItem[] = [
    { id: "opus", label: "Opus (최신)" },
    { id: "sonnet", label: "Sonnet (최신)" },
    { id: "fable", label: "Fable (최신)" },
  ];
  const codexModels: OptionItem[] = [
    { id: "gpt-6.3-astra", label: "gpt-6.3-astra" },
    { id: "gpt-5.4", label: "gpt-5.4" },
    { id: "gpt-5.3-codex", label: "gpt-5.3-codex" },
  ];

  const engines: Record<ChatEngine, EngineCapabilities> = {
    agy: {
      ...defaults.agy,
      models: withDefaultOption(agyModels, defaults.agy.defaultModel),
      efforts: withDefaultOption([
        { id: "low", label: "low (빠름)" },
        { id: "medium", label: "medium" },
        { id: "high", label: "high" },
        { id: "xhigh", label: "xhigh" },
        { id: "max", label: "max (깊게)" },
      ], defaults.agy.defaultEffort),
    },
    claude: {
      ...defaults.claude,
      models: withDefaultOption(claudeModels, defaults.claude.defaultModel),
      efforts: withDefaultOption([
        { id: "low", label: "low (빠름)" },
        { id: "medium", label: "medium" },
        { id: "high", label: "high" },
        { id: "xhigh", label: "xhigh" },
        { id: "max", label: "max (깊게)" },
      ], defaults.claude.defaultEffort),
    },
    codex: {
      ...defaults.codex,
      models: withDefaultOption(codexModels, defaults.codex.defaultModel),
      efforts: withDefaultOption([
        { id: "low", label: "low (빠름)" },
        { id: "medium", label: "medium" },
        { id: "high", label: "high" },
        { id: "xhigh", label: "xhigh" },
        { id: "persistent", label: "persistent (최대)" },
      ], defaults.codex.defaultEffort),
    },
  };

  return { skills, agents, engines };
}

export function extractInlineSkill(
  prompt: string,
  engine: ChatEngine,
  skills: SkillInfo[],
): { skill?: SkillInfo; cleanPrompt: string } {
  const m = prompt.trim().match(/^[/\$]([A-Za-z0-9_-]+)(?:\s+([\s\S]*))?$/);
  if (!m) return { cleanPrompt: prompt.trim() };
  const token = m[1]!;
  const found = skills.find(s => s.name === token && s.engines.includes(engine));
  if (!found) return { cleanPrompt: prompt.trim() };
  const rest = (m[2] ?? "").trim();
  return {
    skill: found,
    cleanPrompt: rest || "현재 보고 있는 단락과 문서를 대상으로 이 스킬 절차대로 검토하고 결과를 알려 주세요.",
  };
}
