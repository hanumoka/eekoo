import { spawn, spawnSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import { isAbsolute, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import type { Connect, Plugin } from "vite";
import { z } from "zod";
import { hubRoot } from "./dev-library";

export type RepoId = "zm-docs" | "eekoo";

export type GitFileEntry = {
  path: string;
  code: string;
  staged: boolean;
  untracked: boolean;
};

export type RepoGitStatus = {
  id: RepoId;
  name: string;
  branch: string;
  ahead: number;
  behind: number;
  files: GitFileEntry[];
};

const project = fileURLToPath(new URL("../../", import.meta.url));
const local = new Set(["127.0.0.1", "::1", "::ffff:127.0.0.1"]);

const commitSchema = z.object({
  repo: z.enum(["zm-docs", "eekoo"]),
  files: z.array(z.string().min(1).max(320)).min(1).max(200),
  message: z.string().trim().min(1).max(500),
  push: z.boolean().default(false),
  runDoctor: z.boolean().default(true),
});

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

function gitRun(cwd: string, args: string[], timeout = 15_000): { status: number; stdout: string; stderr: string } {
  const res = spawnSync("git", ["-C", cwd, "-c", "core.quotepath=false", ...args], {
    encoding: "utf8",
    windowsHide: true,
    timeout,
  });
  return {
    status: res.status ?? 1,
    stdout: res.stdout ?? "",
    stderr: res.stderr ?? "",
  };
}

function safeRepoPath(cwd: string, relPath: string): string | null {
  if (!relPath || relPath.includes("\0") || isAbsolute(relPath)) return null;
  const full = resolve(cwd, relPath);
  const rel = relative(resolve(cwd), full);
  if (!rel || rel.startsWith(".." + sep) || rel === ".." || isAbsolute(rel)) return null;
  return rel.replaceAll("\\", "/");
}

export function inspectRepoGit(id: RepoId, cwd: string): RepoGitStatus {
  const branchRes = gitRun(cwd, ["rev-parse", "--abbrev-ref", "HEAD"]);
  const branch = branchRes.status === 0 ? branchRes.stdout.trim() : "unknown";
  let ahead = 0;
  let behind = 0;
  const ab = gitRun(cwd, ["rev-list", "--left-right", "--count", "@{upstream}...HEAD"]);
  if (ab.status === 0) {
    const parts = ab.stdout.trim().split(/\s+/);
    behind = Number(parts[0] ?? 0) || 0;
    ahead = Number(parts[1] ?? 0) || 0;
  }
  const st = gitRun(cwd, ["status", "--porcelain=v1", "-uall"]);
  const files: GitFileEntry[] = [];
  if (st.status === 0) {
    for (const line of st.stdout.split(/\r?\n/)) {
      if (line.length < 4) continue;
      const xy = line.slice(0, 2);
      let filePath = line.slice(3).trim();
      if (filePath.includes(" -> ")) filePath = filePath.split(" -> ").pop()!.trim();
      filePath = filePath.replace(/^"|"$/g, "");
      const untracked = xy === "??";
      const staged = !untracked && xy[0] !== " ";
      files.push({ path: filePath, code: xy.trim() || "M", staged, untracked });
    }
  }
  return { id, name: id, branch, ahead, behind, files };
}

async function runDoctorAsync(hub: string): Promise<{ ok: boolean; code: number; output: string; durationMs: number }> {
  const start = Date.now();
  return await new Promise(resolvePromise => {
    const child = spawn("python", ["-X", "utf8", "scripts/doctor.py", "--check"], {
      cwd: hub,
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
    });
    let out = "";
    child.stdout.on("data", d => { out += d.toString("utf8"); });
    child.stderr.on("data", d => { out += d.toString("utf8"); });
    const timer = setTimeout(() => {
      if (process.platform === "win32" && child.pid) {
        spawnSync("taskkill", ["/pid", String(child.pid), "/t", "/f"], { stdio: "ignore", windowsHide: true });
      } else {
        child.kill("SIGTERM");
      }
    }, 120_000);
    child.on("error", err => {
      clearTimeout(timer);
      resolvePromise({ ok: false, code: 1, output: `doctor.py 실행 실패: ${err.message}`, durationMs: Date.now() - start });
    });
    child.on("close", code => {
      clearTimeout(timer);
      resolvePromise({
        ok: code === 0,
        code: code ?? 1,
        output: out.trim().slice(-12_000),
        durationMs: Date.now() - start,
      });
    });
  });
}

export function createGitMiddleware(hub = hubRoot(project), repo = project): Connect.NextHandleFunction {
  const repoDir = (id: RepoId) => (id === "zm-docs" ? hub : repo);

  return async (req, res, next) => {
    const rawUrl = req.url ?? "";
    const pathname = rawUrl.split("?")[0] ?? "";
    if (!pathname.startsWith("/dev-admin/git/")) return next();
    if (!isAuthorized(req)) {
      sendJson(res, 403, { error: "로컬 Dev Admin 요청만 허용합니다." });
      return;
    }
    const url = new URL(rawUrl, "http://127.0.0.1");
    try {
      if (req.method === "GET" && pathname === "/dev-admin/git/status") {
        const repos = [inspectRepoGit("zm-docs", hub), inspectRepoGit("eekoo", repo)];
        sendJson(res, 200, { repos });
        return;
      }
      if (req.method === "GET" && pathname === "/dev-admin/git/diff") {
        const id = url.searchParams.get("repo");
        const rawPath = url.searchParams.get("path") ?? "";
        if (id !== "zm-docs" && id !== "eekoo") {
          sendJson(res, 400, { error: "repo는 zm-docs 또는 eekoo여야 합니다." });
          return;
        }
        const cwd = repoDir(id);
        const safe = safeRepoPath(cwd, rawPath);
        if (!safe) {
          sendJson(res, 400, { error: "올바르지 않은 파일 경로입니다." });
          return;
        }
        const st = inspectRepoGit(id, cwd);
        const entry = st.files.find(f => f.path === safe);
        if (entry?.untracked) {
          const content = await readFile(resolve(cwd, safe), "utf8").catch(() => "(미리보기 불가 — 바이너리 또는 읽기 실패)");
          const preview = content.slice(0, 40_000);
          sendJson(res, 200, { path: safe, untracked: true, diff: preview });
          return;
        }
        const unstaged = gitRun(cwd, ["diff", "--", safe]).stdout;
        const staged = gitRun(cwd, ["diff", "--cached", "--", safe]).stdout;
        const combined = [staged && "# Staged\n" + staged, unstaged].filter(Boolean).join("\n").trim();
        sendJson(res, 200, { path: safe, untracked: false, diff: combined || "(표시할 diff 없음)" });
        return;
      }
      if (req.method === "POST" && pathname === "/dev-admin/git/doctor") {
        const result = await runDoctorAsync(hub);
        sendJson(res, 200, result);
        return;
      }
      if (req.method === "POST" && pathname === "/dev-admin/git/commit") {
        const parsed = commitSchema.safeParse(await readBody(req));
        if (!parsed.success) {
          sendJson(res, 400, { error: "저장소, 파일 목록, 커밋 메시지를 확인해 주세요." });
          return;
        }
        const input = parsed.data;
        const cwd = repoDir(input.repo);
        const current = inspectRepoGit(input.repo, cwd);
        const dirtySet = new Set(current.files.map(f => f.path));
        const selected: string[] = [];
        for (const f of input.files) {
          const safe = safeRepoPath(cwd, f);
          if (!safe || !dirtySet.has(safe)) {
            sendJson(res, 400, { error: `커밋할 수 없는 파일 경로입니다: ${f}` });
            return;
          }
          if (!selected.includes(safe)) selected.push(safe);
        }

        let doctorOutput = "";
        if (input.repo === "zm-docs" && input.runDoctor) {
          const doc = await runDoctorAsync(hub);
          doctorOutput = doc.output;
          if (!doc.ok) {
            sendJson(res, 422, {
              ok: false,
              stage: "doctor",
              error: "zm-docs doctor.py --check 검사에 실패해 커밋을 중단했습니다.",
              output: doc.output,
            });
            return;
          }
        }

        const addRes = gitRun(cwd, ["add", "--", ...selected], 20_000);
        if (addRes.status !== 0) {
          sendJson(res, 500, { error: `git add 실패: ${(addRes.stderr || addRes.stdout).trim()}` });
          return;
        }
        const commitRes = gitRun(cwd, ["commit", "-m", input.message, "--", ...selected], 30_000);
        if (commitRes.status !== 0) {
          sendJson(res, 422, {
            ok: false,
            stage: "commit",
            error: "git commit 실패",
            output: (commitRes.stderr || commitRes.stdout).trim(),
          });
          return;
        }
        const sha = gitRun(cwd, ["rev-parse", "--short", "HEAD"]).stdout.trim();
        let pushed = false;
        let pushOutput = "";
        if (input.push) {
          const pushRes = gitRun(cwd, ["push"], 45_000);
          pushOutput = (pushRes.stdout + "\n" + pushRes.stderr).trim();
          if (pushRes.status !== 0) {
            sendJson(res, 200, {
              ok: true,
              sha,
              pushed: false,
              pushError: pushOutput || "git push 실패",
              commitOutput: commitRes.stdout.trim(),
              doctorOutput,
            });
            return;
          }
          pushed = true;
        }
        sendJson(res, 200, {
          ok: true,
          sha,
          pushed,
          pushOutput,
          commitOutput: commitRes.stdout.trim(),
          doctorOutput,
        });
        return;
      }
      sendJson(res, 404, { error: "지원하지 않는 Git 경로입니다." });
    } catch (err) {
      const msg = err instanceof Error ? err.message : "요청 처리 실패";
      sendJson(res, msg === "BODY_TOO_LARGE" ? 413 : 500, { error: msg });
    }
  };
}

export function devGit(): Plugin {
  return {
    name: "zm-local-dev-git",
    configureServer(server) {
      server.middlewares.use(createGitMiddleware());
    },
  };
}
