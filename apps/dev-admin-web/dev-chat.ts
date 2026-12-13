import { createHash, randomUUID } from "node:crypto";
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Connect, Plugin } from "vite";
import { z } from "zod";
import {
  extractInlineSkill,
  isValidEffort,
  isValidModel,
  loadCapabilities,
  type AgentInfo,
  type SkillInfo,
} from "./dev-chat-capabilities";
import { hubRoot } from "./dev-library";

export type ChatEngine = "agy" | "claude" | "codex";
export type ChatMode = "ask" | "apply";
export type ChatMessage = {
  id: string;
  role: "user" | "assistant";
  mode: ChatMode;
  engine: ChatEngine;
  text: string;
  createdAt: string;
  durationMs?: number;
  changedFiles?: string[];
  skill?: string;
  agent?: string;
  model?: string;
  effort?: string;
  error?: boolean;
};
export type ChatThread = {
  key: string;
  title: string;
  docPath: string;
  sessions: Partial<Record<ChatEngine, string>>;
  messages: ChatMessage[];
  updatedAt: string;
};

const project = fileURLToPath(new URL("../../", import.meta.url));
const storeDir = join(project, ".dev-admin-chat");
const local = new Set(["127.0.0.1", "::1", "::ffff:127.0.0.1"]);

const sendSchema = z.object({
  key: z.string().min(1).max(160),
  title: z.string().min(1).max(200),
  docPath: z.string().max(240).default(""),
  sectionTitle: z.string().max(200).default(""),
  excerpt: z.string().max(8000).default(""),
  prompt: z.string().min(1).max(8000),
  mode: z.enum(["ask", "apply"]).default("ask"),
  engine: z.enum(["agy", "claude", "codex"]).default("agy"),
  skill: z.string().max(100).optional(),
  agent: z.string().max(100).optional(),
  model: z.string().max(100).optional(),
  effort: z.string().max(40).optional(),
});

let active: { child: ChildProcess; key: string; engine: ChatEngine; mode: ChatMode; cancelled: boolean } | null = null;

function isAuthorized(req: IncomingMessage): boolean {
  const host = req.headers.host ?? "";
  if (!local.has(req.socket.remoteAddress ?? "")) return false;
  if (!/^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/.test(host)) return false;
  if (req.headers.origin && !["http://" + host, "https://" + host].includes(req.headers.origin)) return false;
  if (req.headers["sec-fetch-site"] && req.headers["sec-fetch-site"] !== "same-origin") return false;
  return req.headers["x-zm-view"] === "dev-admin";
}

function sendJson(res: ServerResponse, status: number, payload: unknown): void {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "private, no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.end(JSON.stringify(payload));
}

async function readBody(req: IncomingMessage, maxBytes = 65536): Promise<unknown> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = typeof chunk === "string" ? Buffer.from(chunk) : chunk;
    total += buf.length;
    if (total > maxBytes) throw new Error("BODY_TOO_LARGE");
    chunks.push(buf);
  }
  const text = Buffer.concat(chunks).toString("utf8").trim();
  return text ? JSON.parse(text) : {};
}

export function threadFile(dir: string, key: string): string {
  const hash = createHash("sha256").update(key).digest("hex").slice(0, 24);
  return join(dir, `thread-${hash}.json`);
}

async function loadThread(dir: string, key: string): Promise<ChatThread | null> {
  try {
    return JSON.parse(await readFile(threadFile(dir, key), "utf8")) as ChatThread;
  } catch {
    return null;
  }
}

async function saveThread(dir: string, thread: ChatThread): Promise<void> {
  await mkdir(dir, { recursive: true });
  await writeFile(threadFile(dir, thread.key), JSON.stringify(thread, null, 2), "utf8");
}

async function listThreads(dir: string): Promise<Record<string, { count: number; updatedAt: string; title: string }>> {
  const result: Record<string, { count: number; updatedAt: string; title: string }> = {};
  const entries = await readdir(dir).catch(() => [] as string[]);
  for (const name of entries) {
    if (!name.startsWith("thread-") || !name.endsWith(".json")) continue;
    try {
      const t = JSON.parse(await readFile(join(dir, name), "utf8")) as ChatThread;
      if (t.key && Array.isArray(t.messages)) {
        result[t.key] = { count: t.messages.length, updatedAt: t.updatedAt, title: t.title };
      }
    } catch { /* skip corrupt local cache file */ }
  }
  return result;
}

function gitDirtyFiles(cwd: string, prefix: string): string[] {
  const res = spawnSync("git", ["-C", cwd, "status", "--porcelain"], {
    encoding: "utf8", windowsHide: true, timeout: 5000,
  });
  if (res.status !== 0) return [];
  return res.stdout.split(/\r?\n/).filter(Boolean).map(line => prefix + line.slice(3).trim());
}

function buildPrompt(
  input: z.infer<typeof sendSchema>,
  cleanPrompt: string,
  hasSession: boolean,
  skill?: SkillInfo,
  agent?: AgentInfo,
): string {
  const effectiveMode: ChatMode = agent?.readOnly ? "ask" : input.mode;
  const roleRule = effectiveMode === "ask"
    ? "모드: 질문·검토(읽기 전용). 어떤 파일도 수정·생성·삭제하지 말고 한국어로 간결하고 명확하게 답변한다."
    : [
        "모드: 문서에 반영(편집 허용).",
        "대상 문서(zm-docs의 docs/projects/eekoo/*, docs/governance/decisions/*, docs/research/2026-12-12-zm-os-product-planning.md, registry/tasks.json 또는 eekoo의 docs/01-architecture/dev-admin-views.json) 중 필요한 파일만 정확히 수정한다.",
        "수정 시 zm-docs의 docs/standards/plain-korean.md 문체를 지키고, git commit·git push·git reset 등 git 쓰기 명령은 절대 실행하지 않는다.",
        "수정이 끝나면 어떤 파일의 어느 부분을 어떻게 바꿨는지 한국어로 짧게 보고한다.",
      ].join(" ");
  const skillBlock = skill
    ? [
        `[적용 스킬] ${skill.name} (${skill.displayPath})`,
        `답변이나 작업 전에 반드시 다음 SKILL.md 파일을 읽고, 그 절차·규칙·완료 기준을 따른다: ${skill.filePath}`,
      ].join("\n")
    : "";
  const agentBlock = agent
    ? [
        `[전문 에이전트] ${agent.name} (읽기 전용 검토)`,
        `다음 에이전트 정의를 읽고 그 역할·검토 기준·제약(파일 쓰기 금지)에 맞춰 검토한다: ${input.engine === "codex" && agent.codexFilePath ? agent.codexFilePath : agent.filePath}`,
      ].join("\n")
    : "";
  const header = [
    "[Eekoo Dev Admin 단락별 대화]",
    `대상: ${input.title}`,
    input.docPath ? `문서 경로: ${input.docPath}` : "",
    input.sectionTitle ? `절 제목: ${input.sectionTitle}` : "",
    roleRule,
    skillBlock,
    agentBlock,
  ].filter(Boolean).join("\n");
  if ((!hasSession || input.key.startsWith("relations:")) && input.excerpt.trim()) {
    return `${header}\n\n[현재 화면의 해당 원문]\n${input.excerpt.trim()}\n\n[소유자 요청]\n${cleanPrompt}`;
  }
  return `${header}\n\n[소유자 요청]\n${cleanPrompt}`;
}

export function parseCliJson(engine: ChatEngine, stdout: string): { text: string; sessionId?: string; isError?: boolean } {
  const lines = stdout.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
  if (engine === "codex") {
    let sessionId: string | undefined;
    let finalText = "";
    let lastAgentText = "";
    let turnError = "";
    for (const line of lines) {
      if (!line.startsWith("{") || !line.endsWith("}")) continue;
      try {
        const obj = JSON.parse(line) as Record<string, unknown>;
        if (obj.type === "thread.started" && typeof obj.thread_id === "string") sessionId = obj.thread_id;
        if (obj.type === "item.completed" && obj.item && typeof obj.item === "object") {
          const item = obj.item as Record<string, unknown>;
          if (item.type === "agent_message" && typeof item.text === "string") {
            lastAgentText = item.text.trim();
            if (item.phase === "final_answer") finalText = lastAgentText;
          }
        }
        if (obj.type === "turn.failed" && obj.error && typeof obj.error === "object") {
          const err = obj.error as Record<string, unknown>;
          if (typeof err.message === "string") turnError = err.message;
        }
      } catch { /* ignore non-json line */ }
    }
    const text = finalText || lastAgentText;
    if (text) return { text, sessionId, isError: false };
    return { text: turnError || stdout.trim() || "(Codex 응답을 해석하지 못했습니다.)", sessionId, isError: true };
  }
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i]!;
    if (!line.startsWith("{") || !line.endsWith("}")) continue;
    try {
      const obj = JSON.parse(line) as Record<string, unknown>;
      if (engine === "agy" && obj.event === "result" && obj.result && typeof obj.result === "object") {
        const r = obj.result as Record<string, unknown>;
        const text = typeof r.response === "string" ? r.response.trim() : "";
        const sessionId = typeof r.conversation_id === "string" ? r.conversation_id : undefined;
        const isError = r.status !== "SUCCESS";
        return { text: text || "(응답 내용이 비어 있습니다.)", sessionId, isError };
      }
      if (engine === "agy" && ("response" in obj || "conversation_id" in obj)) {
        const text = typeof obj.response === "string" ? obj.response.trim() : "";
        const sessionId = typeof obj.conversation_id === "string" ? obj.conversation_id : undefined;
        const isError = obj.status !== "SUCCESS";
        return { text: text || "(응답 내용이 비어 있습니다.)", sessionId, isError };
      }
      if (engine === "claude" && ("result" in obj || "session_id" in obj)) {
        const text = typeof obj.result === "string" ? obj.result.trim() : "";
        const sessionId = typeof obj.session_id === "string" ? obj.session_id : undefined;
        const isError = obj.is_error === true;
        return { text: text || "(응답 내용이 비어 있습니다.)", sessionId, isError };
      }
    } catch { /* try previous line */ }
  }
  return { text: stdout.trim() || "(AI 응답을 해석하지 못했습니다.)", isError: true };
}

export type StreamChunk = {
  sessionId?: string;
  delta?: string;
  status?: string;
  finalText?: string;
  isError?: boolean;
};

export function parseStreamLine(engine: ChatEngine, rawLine: string): StreamChunk | null {
  const line = rawLine.trim();
  if (!line.startsWith("{") || !line.endsWith("}")) return null;
  let obj: Record<string, unknown>;
  try {
    obj = JSON.parse(line) as Record<string, unknown>;
  } catch {
    return null;
  }
  if (engine === "agy") {
    if (obj.event === "init" && typeof obj.conversation_id === "string") {
      return { sessionId: obj.conversation_id, status: "세션 초기화 완료" };
    }
    if (obj.event === "step_update" && obj.step_update && typeof obj.step_update === "object") {
      const su = obj.step_update as Record<string, unknown>;
      if (typeof su.text_delta === "string" && su.text_delta.length > 0) {
        return { delta: su.text_delta };
      }
      const st = typeof su.step_type === "string" ? su.step_type : "";
      if (st && !["user_input", "system_message", "agent_response"].includes(st)) {
        return { status: `단계 실행: ${st}` };
      }
    }
    if (obj.event === "result" && obj.result && typeof obj.result === "object") {
      const r = obj.result as Record<string, unknown>;
      return {
        sessionId: typeof r.conversation_id === "string" ? r.conversation_id : undefined,
        finalText: typeof r.response === "string" ? r.response.trim() : undefined,
        isError: r.status !== "SUCCESS",
      };
    }
    return null;
  }
  if (engine === "claude") {
    if (obj.type === "system" && obj.subtype === "hook_started" && typeof obj.hook_name === "string") {
      return { status: `훅 실행: ${obj.hook_name}` };
    }
    if (obj.type === "stream_event" && obj.event && typeof obj.event === "object") {
      const ev = obj.event as Record<string, unknown>;
      if (ev.type === "content_block_delta" && ev.delta && typeof ev.delta === "object") {
        const d = ev.delta as Record<string, unknown>;
        if (d.type === "text_delta" && typeof d.text === "string") return { delta: d.text };
      }
      if (ev.type === "content_block_start" && ev.content_block && typeof ev.content_block === "object") {
        const cb = ev.content_block as Record<string, unknown>;
        if (cb.type === "tool_use" && typeof cb.name === "string") return { status: `도구 실행: ${cb.name}` };
      }
    }
    if (obj.type === "result") {
      return {
        sessionId: typeof obj.session_id === "string" ? obj.session_id : undefined,
        finalText: typeof obj.result === "string" ? obj.result.trim() : undefined,
        isError: obj.is_error === true,
      };
    }
    return null;
  }
  if (engine === "codex") {
    if (obj.type === "thread.started" && typeof obj.thread_id === "string") {
      return { sessionId: obj.thread_id, status: "Codex 세션 시작" };
    }
    if (obj.type === "item.started" && obj.item && typeof obj.item === "object") {
      const item = obj.item as Record<string, unknown>;
      if (item.type === "command_execution") return { status: "명령 실행 중…" };
      if (item.type === "reasoning") return { status: "추론 중…" };
    }
    if (obj.type === "item.completed" && obj.item && typeof obj.item === "object") {
      const item = obj.item as Record<string, unknown>;
      if (item.type === "file_change") return { status: "파일 변경 반영됨" };
      if (item.type === "agent_message" && typeof item.text === "string") {
        if (item.phase === "commentary") return { status: item.text.slice(0, 90) };
        return { delta: item.text, finalText: item.text.trim() };
      }
    }
    return null;
  }
  return null;
}

function killTree(child: ChildProcess): void {
  if (!child.pid) return;
  if (process.platform === "win32") {
    spawnSync("taskkill", ["/pid", String(child.pid), "/t", "/f"], { stdio: "ignore", windowsHide: true });
  } else {
    child.kill("SIGTERM");
  }
}

function resolveCodexBin(): string {
  if (process.env.CODEX_BIN) return process.env.CODEX_BIN;
  if (process.platform === "win32") {
    const native = join(process.env.LOCALAPPDATA ?? "", "Programs", "OpenAI", "Codex", "bin", "codex.exe");
    if (existsSync(native)) return native;
    return "codex.exe";
  }
  return "codex";
}

export type CliRunOptions = {
  model?: string;
  effort?: string;
  agent?: string;
  streaming?: boolean;
};

export function buildCliInvocation(
  engine: ChatEngine,
  mode: ChatMode,
  prompt: string,
  repo: string,
  sessionId: string | undefined,
  opts: CliRunOptions = {},
): { command: string; args: string[] } {
  const command = engine === "agy"
    ? (process.platform === "win32" ? "agy.exe" : "agy")
    : engine === "claude"
      ? (process.platform === "win32" ? "claude.exe" : "claude")
      : resolveCodexBin();

  const args = engine === "agy"
    ? [
        "--output-format", opts.streaming ? "stream-json" : "json",
        "--mode", mode === "apply" ? "accept-edits" : "plan",
        "--print-timeout", mode === "apply" ? "240s" : "150s",
        "--add-dir", repo,
        ...(opts.model ? ["--model", opts.model] : []),
        ...(opts.effort ? ["--effort", opts.effort] : []),
        ...(opts.agent ? ["--agent", opts.agent] : []),
        ...(sessionId ? ["-r", sessionId] : []),
        "-p", prompt,
      ]
    : engine === "claude"
      ? [
          "-p",
          "--output-format", opts.streaming ? "stream-json" : "json",
          ...(opts.streaming ? ["--verbose", "--include-partial-messages"] : []),
          "--permission-mode", mode === "apply" ? "acceptEdits" : "plan",
          ...(mode === "apply" ? ["--allowedTools", "Read,Edit,Write,Grep,Glob,Skill,Bash(python *),PowerShell(python *)"] : []),
          ...(opts.model ? ["--model", opts.model] : []),
          ...(opts.effort ? ["--effort", opts.effort] : []),
          ...(opts.agent ? ["--agent", opts.agent] : []),
          "--add-dir", repo,
          ...(sessionId ? ["--resume", sessionId] : []),
          "--",
          prompt,
        ]
      : sessionId
        ? [
            "exec",
            "--sandbox", mode === "apply" ? "workspace-write" : "read-only",
            "--add-dir", repo,
            "resume", "--json",
            ...(opts.model ? ["-m", opts.model] : []),
            ...(opts.effort ? ["-c", `model_reasoning_effort=${opts.effort}`] : []),
            "--", sessionId, prompt,
          ]
        : [
            "exec", "--json",
            "--sandbox", mode === "apply" ? "workspace-write" : "read-only",
            "--add-dir", repo,
            ...(opts.model ? ["-m", opts.model] : []),
            ...(opts.effort ? ["-c", `model_reasoning_effort=${opts.effort}`] : []),
            "--", prompt,
          ];
  return { command, args };
}

async function runCli(
  engine: ChatEngine,
  mode: ChatMode,
  prompt: string,
  hub: string,
  repo: string,
  sessionId: string | undefined,
  key: string,
  opts: CliRunOptions = {},
  onChunk?: (chunk: StreamChunk) => void,
): Promise<{ text: string; sessionId?: string; isError?: boolean; durationMs: number }> {
  const start = Date.now();
  const { command, args } = buildCliInvocation(engine, mode, prompt, repo, sessionId, opts);

  return await new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd: hub,
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
    });
    active = { child, key, engine, mode, cancelled: false };
    let stdout = "";
    let stderr = "";
    let lineBuf = "";
    let streamedText = "";
    let streamedSession = sessionId;
    child.stdout.on("data", d => {
      const piece = d.toString("utf8");
      stdout += piece;
      if (!onChunk) return;
      lineBuf += piece;
      const parts = lineBuf.split(/\r?\n/);
      lineBuf = parts.pop() ?? "";
      for (const ln of parts) {
        const ch = parseStreamLine(engine, ln);
        if (!ch) continue;
        if (ch.sessionId) streamedSession = ch.sessionId;
        if (ch.delta) streamedText += ch.delta;
        onChunk(ch);
      }
    });
    child.stderr.on("data", d => { stderr += d.toString("utf8"); });
    const timer = setTimeout(() => {
      if (active?.child === child) active.cancelled = true;
      killTree(child);
    }, mode === "apply" ? 260_000 : 170_000);

    child.on("error", err => {
      clearTimeout(timer);
      if (active?.child === child) active = null;
      reject(new Error(`${engine} 실행 실패: ${err.message}`));
    });
    child.on("close", code => {
      clearTimeout(timer);
      if (onChunk && lineBuf.trim()) {
        const ch = parseStreamLine(engine, lineBuf);
        if (ch) {
          if (ch.sessionId) streamedSession = ch.sessionId;
          if (ch.delta) streamedText += ch.delta;
          onChunk(ch);
        }
      }
      const wasCancelled = active?.child === child && active.cancelled;
      if (active?.child === child) active = null;
      const durationMs = Date.now() - start;
      if (wasCancelled) {
        resolve({ text: "요청이 중단되었습니다.", isError: true, durationMs });
        return;
      }
      const parsed = parseCliJson(engine, stdout);
      if (parsed.isError && streamedText.trim() && code === 0) {
        resolve({ text: streamedText.trim(), sessionId: parsed.sessionId ?? streamedSession, isError: false, durationMs });
        return;
      }
      if (code !== 0 && parsed.isError) {
        const detail = (stderr || stdout).trim().slice(0, 500);
        resolve({ text: detail || `${engine} 종료 코드 ${code}`, sessionId: parsed.sessionId ?? streamedSession, isError: true, durationMs });
        return;
      }
      resolve({ ...parsed, sessionId: parsed.sessionId ?? streamedSession, durationMs });
    });
  });
}

export function createChatMiddleware(dir = storeDir, hub = hubRoot(project), repo = project): Connect.NextHandleFunction {
  return async (req, res, next) => {
    const rawUrl = req.url ?? "";
    const pathname = rawUrl.split("?")[0] ?? "";
    if (!pathname.startsWith("/dev-admin/chat/")) return next();
    if (!isAuthorized(req)) {
      sendJson(res, 403, { error: "로컬 Dev Admin 요청만 허용합니다." });
      return;
    }
    const url = new URL(rawUrl, "http://127.0.0.1");
    try {
      if (req.method === "GET" && pathname === "/dev-admin/chat/capabilities") {
        const caps = await loadCapabilities(hub, repo);
        sendJson(res, 200, {
          skills: caps.skills.map(({ filePath: _fp, ...rest }) => rest),
          agents: caps.agents.map(({ filePath: _fp, codexFilePath: _cfp, ...rest }) => rest),
          engines: caps.engines,
        });
        return;
      }
      if (req.method === "GET" && pathname === "/dev-admin/chat/threads") {
        const threads = await listThreads(dir);
        const dirtyFiles = gitDirtyFiles(hub, "zm-docs/");
        sendJson(res, 200, {
          threads,
          busy: active ? { key: active.key, engine: active.engine, mode: active.mode } : null,
          dirtyFiles,
        });
        return;
      }
      if (req.method === "GET" && pathname === "/dev-admin/chat/thread") {
        const key = url.searchParams.get("key") ?? "";
        if (!key) { sendJson(res, 400, { error: "key가 필요합니다." }); return; }
        const thread = await loadThread(dir, key);
        const dirtyFiles = gitDirtyFiles(hub, "zm-docs/");
        sendJson(res, 200, { thread, dirtyFiles });
        return;
      }
      if (req.method === "DELETE" && pathname === "/dev-admin/chat/thread") {
        const key = url.searchParams.get("key") ?? "";
        if (!key) { sendJson(res, 400, { error: "key가 필요합니다." }); return; }
        await rm(threadFile(dir, key), { force: true });
        sendJson(res, 200, { ok: true });
        return;
      }
      if (req.method === "DELETE" && pathname === "/dev-admin/chat/threads") {
        const entries = await readdir(dir).catch(() => [] as string[]);
        let deleted = 0;
        for (const name of entries) {
          if (!name.startsWith("thread-") || !name.endsWith(".json")) continue;
          await rm(join(dir, name), { force: true });
          deleted++;
        }
        sendJson(res, 200, { ok: true, deleted });
        return;
      }
      if (req.method === "POST" && pathname === "/dev-admin/chat/cancel") {
        if (active) {
          active.cancelled = true;
          killTree(active.child);
        }
        sendJson(res, 200, { ok: true });
        return;
      }
      if (req.method === "POST" && pathname === "/dev-admin/chat/send") {
        if (active) {
          sendJson(res, 409, { error: "이미 다른 AI 응답을 기다리는 중입니다. 완료되거나 중단한 뒤 다시 보내 주세요." });
          return;
        }
        const parsed = sendSchema.safeParse(await readBody(req));
        if (!parsed.success) {
          sendJson(res, 400, { error: "요청 형식이 올바르지 않습니다." });
          return;
        }
        const input = parsed.data;
        const caps = await loadCapabilities(hub, repo);
        const inline = extractInlineSkill(input.prompt, input.engine, caps.skills);
        const requestedSkill = input.skill?.trim() || inline.skill?.name;
        const skill = requestedSkill
          ? caps.skills.find(s => s.name === requestedSkill && s.engines.includes(input.engine))
          : undefined;
        if (input.skill?.trim() && !skill) {
          sendJson(res, 400, { error: `현재 엔진에서 사용할 수 없는 스킬입니다: ${input.skill}` });
          return;
        }
        const agent = input.agent?.trim()
          ? caps.agents.find(a => a.name === input.agent?.trim())
          : undefined;
        if (input.agent?.trim() && !agent) {
          sendJson(res, 400, { error: `등록되지 않은 에이전트입니다: ${input.agent}` });
          return;
        }
        const model = input.model?.trim() || undefined;
        if (model && !isValidModel(model)) {
          sendJson(res, 400, { error: "올바르지 않은 모델 이름입니다." });
          return;
        }
        const effort = input.effort?.trim() || undefined;
        if (effort && !isValidEffort(effort)) {
          sendJson(res, 400, { error: "올바르지 않은 effort 값입니다." });
          return;
        }
        const effectiveMode: ChatMode = agent?.readOnly ? "ask" : input.mode;
        const cleanPrompt = inline.skill && !input.skill?.trim() ? inline.cleanPrompt : input.prompt.trim();
        const now = new Date().toISOString();
        const thread: ChatThread = (await loadThread(dir, input.key)) ?? {
          key: input.key, title: input.title, docPath: input.docPath,
          sessions: {}, messages: [], updatedAt: now,
        };
        thread.title = input.title;
        if (input.docPath) thread.docPath = input.docPath;
        thread.messages.push({
          id: randomUUID(), role: "user", mode: effectiveMode, engine: input.engine,
          text: input.prompt.trim(), createdAt: now,
          ...(skill ? { skill: skill.name } : {}),
          ...(agent ? { agent: agent.name } : {}),
          ...(model ? { model } : {}),
          ...(effort ? { effort } : {}),
        });
        thread.updatedAt = now;
        await saveThread(dir, thread);

        const wantsStream = (req.headers.accept ?? "").includes("text/event-stream");
        const writeSse = (event: string, data: unknown) => {
          if (!wantsStream || res.writableEnded) return;
          res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
        };
        if (wantsStream) {
          res.statusCode = 200;
          res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
          res.setHeader("Cache-Control", "no-cache, no-transform");
          res.setHeader("Connection", "keep-alive");
          res.setHeader("X-Content-Type-Options", "nosniff");
          res.flushHeaders?.();
          writeSse("status", { text: `${input.engine} 시작 중…` });
        }

        const beforeDirty = new Set([...gitDirtyFiles(hub, "zm-docs/"), ...gitDirtyFiles(repo, "eekoo/")]);
        const prevSession = thread.sessions[input.engine];
        const prompt = buildPrompt(input, cleanPrompt, Boolean(prevSession), skill, agent);
        const reply = await runCli(
          input.engine, effectiveMode, prompt, hub, repo, prevSession, input.key,
          { model, effort, agent: agent?.name, streaming: wantsStream },
          wantsStream
            ? ch => {
                if (ch.status) writeSse("status", { text: ch.status });
                if (ch.delta) writeSse("delta", { text: ch.delta });
              }
            : undefined,
        );
        const afterDirtyList = [...gitDirtyFiles(hub, "zm-docs/"), ...gitDirtyFiles(repo, "eekoo/")];
        const changedFiles = effectiveMode === "apply"
          ? afterDirtyList.filter(f => !beforeDirty.has(f) || f.startsWith("zm-docs/docs/projects/eekoo/") || f.startsWith("zm-docs/docs/governance/decisions/") || f.startsWith("eekoo/docs/"))
          : [];

        if (reply.sessionId) thread.sessions[input.engine] = reply.sessionId;
        const assistantMsg: ChatMessage = {
          id: randomUUID(), role: "assistant", mode: effectiveMode, engine: input.engine,
          text: reply.text, createdAt: new Date().toISOString(),
          durationMs: reply.durationMs,
          ...(skill ? { skill: skill.name } : {}),
          ...(agent ? { agent: agent.name } : {}),
          ...(model ? { model } : {}),
          ...(effort ? { effort } : {}),
          ...(changedFiles.length ? { changedFiles } : {}),
          ...(reply.isError ? { error: true } : {}),
        };
        thread.messages.push(assistantMsg);
        thread.updatedAt = assistantMsg.createdAt;
        await saveThread(dir, thread);
        if (wantsStream) {
          writeSse("done", { thread, message: assistantMsg, changedFiles, dirtyFiles: afterDirtyList });
          res.end();
        } else {
          sendJson(res, 200, { thread, message: assistantMsg, changedFiles, dirtyFiles: afterDirtyList });
        }
        return;
      }
      sendJson(res, 404, { error: "지원하지 않는 경로입니다." });
    } catch (err) {
      const msg = err instanceof Error ? err.message : "요청 처리 실패";
      sendJson(res, msg === "BODY_TOO_LARGE" ? 413 : 500, { error: msg });
    }
  };
}

// Local dev server only — never mounted in preview or production builds.
export function devChat(): Plugin {
  return {
    name: "zm-local-dev-chat",
    configureServer(server) {
      server.middlewares.use(createChatMiddleware());
    },
  };
}
