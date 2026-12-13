import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Plugin } from "vite";

type SidecarState = { port: number; token: string; pid: number; startedAt: string };

const appDir = fileURLToPath(new URL("./", import.meta.url));
const project = fileURLToPath(new URL("../../", import.meta.url));
const stateFile = join(project, ".dev-admin-chat", "sidecar.json");
const local = new Set(["127.0.0.1", "::1", "::ffff:127.0.0.1"]);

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
  res.end(JSON.stringify(payload));
}

async function readAliveState(): Promise<SidecarState | null> {
  try {
    const state = JSON.parse(await readFile(stateFile, "utf8")) as SidecarState;
    if (!state.port || !state.token) return null;
    const r = await fetch(`http://127.0.0.1:${state.port}/dev-admin/sidecar/health`, {
      signal: AbortSignal.timeout(800),
    });
    if (r.ok) return state;
  } catch { /* not running yet */ }
  return null;
}

let starting: Promise<SidecarState> | null = null;

async function ensureRunning(): Promise<SidecarState> {
  const existing = await readAliveState();
  if (existing) return existing;
  if (starting) return starting;

  starting = (async () => {
    const tsxBin = join(appDir, "node_modules", ".bin", process.platform === "win32" ? "tsx.cmd" : "tsx");
    const entry = join(appDir, "dev-sidecar.ts");
    const cmd = existsSync(tsxBin) ? tsxBin : (process.platform === "win32" ? "pnpm.cmd" : "pnpm");
    const args = existsSync(tsxBin) ? [entry] : ["exec", "tsx", entry];
    const child = spawn(cmd, args, {
      cwd: appDir,
      detached: true,
      stdio: "ignore",
      windowsHide: true,
      shell: process.platform === "win32",
    });
    child.unref();

    for (let i = 0; i < 30; i++) {
      await new Promise(r => setTimeout(r, 250));
      const state = await readAliveState();
      if (state) return state;
    }
    throw new Error("로컬 터미널 사이드카(127.0.0.1:4319)가 시간 내에 응답하지 않았습니다.");
  })();

  try {
    return await starting;
  } finally {
    starting = null;
  }
}

export function devSidecarBridge(): Plugin {
  return {
    name: "zm-local-dev-sidecar-bridge",
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        if (req.method !== "GET" || (req.url ?? "").split("?")[0] !== "/dev-admin/sidecar-info") {
          return next();
        }
        if (!isAuthorized(req)) {
          sendJson(res, 403, { error: "로컬 Dev Admin 요청만 허용합니다." });
          return;
        }
        try {
          const state = await ensureRunning();
          sendJson(res, 200, { ok: true, port: state.port, token: state.token });
        } catch (err) {
          sendJson(res, 503, { ok: false, error: err instanceof Error ? err.message : "사이드카 시작 실패" });
        }
      });
    },
  };
}
