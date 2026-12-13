import { randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import * as pty from "node-pty";
import { WebSocketServer, type WebSocket } from "ws";
import { hubRoot } from "./dev-library";

export type TerminalPreset = "pwsh" | "agy" | "claude" | "codex";
export type TerminalCwd = "zm-docs" | "eekoo";

type PtySession = {
  id: string;
  preset: TerminalPreset;
  cwdId: TerminalCwd;
  title: string;
  term: pty.IPty;
  buffer: string;
  pending: string;
  flushTimer: ReturnType<typeof setTimeout> | null;
  clients: Set<WebSocket>;
  alive: boolean;
  exitCode?: number;
  createdAt: string;
};

const project = fileURLToPath(new URL("../../", import.meta.url));
const hub = hubRoot(project);
const stateDir = join(project, ".dev-admin-chat");
const stateFile = join(stateDir, "sidecar.json");
const PORT = Number(process.env.DEV_SIDECAR_PORT || 4319);
const TOKEN = process.env.DEV_SIDECAR_TOKEN || randomBytes(32).toString("hex");
const MAX_BUFFER = 256 * 1024;
const ALLOWED_ORIGINS = new Set([
  "http://localhost:4300",
  "http://127.0.0.1:4300",
  "http://localhost:4303",
  "http://127.0.0.1:4303",
]);
const LOCAL_ADDRS = new Set(["127.0.0.1", "::1", "::ffff:127.0.0.1"]);

const sessions = new Map<string, PtySession>();

function resolveCodexBin(): string {
  if (process.env.CODEX_BIN) return process.env.CODEX_BIN;
  if (process.platform === "win32") {
    const native = join(process.env.LOCALAPPDATA ?? "", "Programs", "OpenAI", "Codex", "bin", "codex.exe");
    if (existsSync(native)) return native;
    return "codex.exe";
  }
  return "codex";
}

function resolveShellBin(): string {
  if (process.platform !== "win32") return process.env.SHELL || "bash";
  const pwsh7 = "C:\\Program Files\\PowerShell\\7\\pwsh.exe";
  if (existsSync(pwsh7)) return pwsh7;
  return "powershell.exe";
}

function tokenMatches(candidate: string): boolean {
  const a = Buffer.from(candidate);
  const b = Buffer.from(TOKEN);
  return a.length === b.length && timingSafeEqual(a, b);
}

function isOriginAllowed(req: IncomingMessage): boolean {
  const addr = req.socket.remoteAddress ?? "";
  if (!LOCAL_ADDRS.has(addr)) return false;
  const origin = req.headers.origin;
  if (origin && !ALLOWED_ORIGINS.has(origin)) return false;
  return true;
}

function isHttpAuthorized(req: IncomingMessage): boolean {
  if (!isOriginAllowed(req)) return false;
  const header = typeof req.headers["x-zm-sidecar-token"] === "string" ? req.headers["x-zm-sidecar-token"] : "";
  return tokenMatches(header);
}

function sendJson(res: ServerResponse, status: number, payload: unknown): void {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "private, no-store");
  res.end(JSON.stringify(payload));
}

async function readJson(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const c of req) {
    const buf = typeof c === "string" ? Buffer.from(c) : c;
    total += buf.length;
    if (total > 32_768) throw new Error("BODY_TOO_LARGE");
    chunks.push(buf);
  }
  const text = Buffer.concat(chunks).toString("utf8").trim();
  return text ? JSON.parse(text) as Record<string, unknown> : {};
}

function presetCommand(preset: TerminalPreset): { file: string; args: string[]; title: string } {
  if (preset === "agy") {
    return {
      file: process.platform === "win32" ? "agy.exe" : "agy",
      args: ["--add-dir", project],
      title: "Antigravity CLI",
    };
  }
  if (preset === "claude") {
    return {
      file: process.platform === "win32" ? "claude.exe" : "claude",
      args: ["--add-dir", project],
      title: "Claude Code",
    };
  }
  if (preset === "codex") {
    return {
      file: resolveCodexBin(),
      args: ["--add-dir", project],
      title: "Codex CLI",
    };
  }
  return {
    file: resolveShellBin(),
    args: process.platform === "win32" ? ["-NoLogo"] : [],
    title: "PowerShell",
  };
}

function createSession(preset: TerminalPreset, cwdId: TerminalCwd, cols = 100, rows = 28): PtySession {
  const { file, args, title } = presetCommand(preset);
  const cwd = cwdId === "eekoo" ? project : hub;
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (typeof v === "string") env[k] = v;
  }
  env.TERM = "xterm-256color";
  env.COLORTERM = "truecolor";

  const term = pty.spawn(file, args, {
    name: "xterm-256color",
    cols: Math.max(40, Math.min(240, cols)),
    rows: Math.max(10, Math.min(100, rows)),
    cwd,
    env,
    useConpty: process.platform === "win32",
  });

  const session: PtySession = {
    id: randomUUID().slice(0, 12),
    preset,
    cwdId,
    title: `${title} (${cwdId})`,
    term,
    buffer: "",
    pending: "",
    flushTimer: null,
    clients: new Set(),
    alive: true,
    createdAt: new Date().toISOString(),
  };

  const flush = () => {
    session.flushTimer = null;
    if (!session.pending) return;
    const chunk = session.pending;
    session.pending = "";
    const msg = JSON.stringify({ type: "data", data: chunk });
    for (const ws of session.clients) {
      if (ws.readyState === ws.OPEN) ws.send(msg);
    }
  };

  term.onData(data => {
    session.buffer += data;
    if (session.buffer.length > MAX_BUFFER) {
      session.buffer = session.buffer.slice(-MAX_BUFFER);
    }
    session.pending += data;
    if (!session.flushTimer) {
      session.flushTimer = setTimeout(flush, 16);
    }
  });

  term.onExit(({ exitCode }) => {
    flush();
    session.alive = false;
    session.exitCode = exitCode;
    const msg = JSON.stringify({ type: "exit", exitCode });
    for (const ws of session.clients) {
      if (ws.readyState === ws.OPEN) ws.send(msg);
    }
  });

  sessions.set(session.id, session);
  return session;
}

function killSession(session: PtySession): void {
  if (session.flushTimer) clearTimeout(session.flushTimer);
  try {
    session.term.kill();
  } catch { /* ignore */ }
  if (process.platform === "win32" && session.term.pid) {
    spawnSync("taskkill", ["/pid", String(session.term.pid), "/t", "/f"], { stdio: "ignore", windowsHide: true });
  }
  for (const ws of session.clients) {
    try { ws.close(); } catch { /* ignore */ }
  }
  sessions.delete(session.id);
}

function summarize(s: PtySession) {
  return {
    id: s.id,
    preset: s.preset,
    cwdId: s.cwdId,
    title: s.title,
    alive: s.alive,
    exitCode: s.exitCode,
    createdAt: s.createdAt,
  };
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url ?? "/", "http://127.0.0.1");
  const path = url.pathname;
  if (path === "/dev-admin/sidecar/health") {
    if (!isOriginAllowed(req)) { sendJson(res, 403, { error: "forbidden" }); return; }
    sendJson(res, 200, { ok: true, pid: process.pid, sessions: sessions.size });
    return;
  }
  if (!isHttpAuthorized(req)) {
    sendJson(res, 403, { error: "유효한 로컬 사이드카 토큰이 필요합니다." });
    return;
  }
  try {
    if (req.method === "GET" && path === "/dev-admin/sidecar/sessions") {
      sendJson(res, 200, { sessions: [...sessions.values()].map(summarize) });
      return;
    }
    if (req.method === "POST" && path === "/dev-admin/sidecar/sessions") {
      const body = await readJson(req);
      const preset = body.preset === "agy" || body.preset === "claude" || body.preset === "codex" ? body.preset : "pwsh";
      const cwdId: TerminalCwd = body.cwdId === "eekoo" ? "eekoo" : "zm-docs";
      const cols = typeof body.cols === "number" ? body.cols : 100;
      const rows = typeof body.rows === "number" ? body.rows : 28;
      const session = createSession(preset, cwdId, cols, rows);
      sendJson(res, 200, { session: summarize(session) });
      return;
    }
    const matchDel = path.match(/^\/dev-admin\/sidecar\/sessions\/([A-Za-z0-9_-]+)$/);
    if (req.method === "DELETE" && matchDel) {
      const s = sessions.get(matchDel[1]!);
      if (s) killSession(s);
      sendJson(res, 200, { ok: true });
      return;
    }
    sendJson(res, 404, { error: "지원하지 않는 사이드카 경로입니다." });
  } catch (err) {
    sendJson(res, 500, { error: err instanceof Error ? err.message : "사이드카 오류" });
  }
});

const wss = new WebSocketServer({ noServer: true });

server.on("upgrade", (req, socket, head) => {
  const url = new URL(req.url ?? "/", "http://127.0.0.1");
  const match = url.pathname.match(/^\/dev-admin\/sidecar\/ws\/([A-Za-z0-9_-]+)$/);
  const token = url.searchParams.get("token") ?? "";
  if (!match || !isOriginAllowed(req) || !tokenMatches(token)) {
    socket.write("HTTP/1.1 403 Forbidden\r\n\r\n");
    socket.destroy();
    return;
  }
  const session = sessions.get(match[1]!);
  if (!session) {
    socket.write("HTTP/1.1 404 Not Found\r\n\r\n");
    socket.destroy();
    return;
  }
  wss.handleUpgrade(req, socket, head, ws => {
    session.clients.add(ws);
    if (session.buffer) {
      ws.send(JSON.stringify({ type: "replay", data: session.buffer }));
    }
    if (!session.alive) {
      ws.send(JSON.stringify({ type: "exit", exitCode: session.exitCode ?? 0 }));
    }
    ws.on("message", raw => {
      try {
        const msg = JSON.parse(raw.toString("utf8")) as { type?: string; data?: string; cols?: number; rows?: number };
        if (msg.type === "input" && typeof msg.data === "string" && session.alive) {
          session.term.write(msg.data);
        } else if (msg.type === "resize" && typeof msg.cols === "number" && typeof msg.rows === "number" && session.alive) {
          const cols = Math.max(40, Math.min(240, Math.floor(msg.cols)));
          const rows = Math.max(10, Math.min(100, Math.floor(msg.rows)));
          session.term.resize(cols, rows);
          ws.send(JSON.stringify({ type: "resized", cols, rows }));
        }
      } catch { /* ignore malformed ws frame */ }
    });
    ws.on("close", () => { session.clients.delete(ws); });
  });
});

function shutdown() {
  for (const s of [...sessions.values()]) killSession(s);
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 1500);
}
process.once("SIGINT", shutdown);
process.once("SIGTERM", shutdown);

await mkdir(stateDir, { recursive: true });
server.listen(PORT, "127.0.0.1", async () => {
  await writeFile(stateFile, JSON.stringify({
    port: PORT,
    token: TOKEN,
    pid: process.pid,
    startedAt: new Date().toISOString(),
  }, null, 2), { mode: 0o600 });
  console.info(`[dev-sidecar] listening on http://127.0.0.1:${PORT} (pid ${process.pid})`);
});
