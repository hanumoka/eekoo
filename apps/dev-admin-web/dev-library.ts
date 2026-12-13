import { createHash } from "node:crypto";
import { readFile, readdir, realpath, stat } from "node:fs/promises";
import { basename, dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import type { Connect, Plugin } from "vite";
import { z } from "zod";
import { parse } from "yaml";
import { designations, type Library, type Source } from "./src/dev-admin/model";

const project = fileURLToPath(new URL("../../", import.meta.url));
const projectDocs = "docs/projects/eekoo/";
const guide = "docs/research/2026-12-12-zm-os-product-planning.md";
const decisions = "docs/governance/decisions/";
const apiDoc = "docs/01-architecture/platform-api-trial.md";
const viewFile = "docs/01-architecture/dev-admin-views.json";
const artifactDir = "human-docs/artifacts/html/";
const artifactNameRe = /^(?:zm-os|eekoo)-[\w-]+\.html$/;
const id = z.number().int().positive();
const viewSchema = z.object({
  positions: z.array(z.tuple([id, id.max(3), id.max(50)])).min(1),
  links: z.array(z.tuple([id, id])),
  cases: z.array(z.object({
    title: z.string(), source: z.enum(["requirements", "architecture", "policies", "contracts"]),
    heading: z.string(), note: z.string(), steps: z.array(z.tuple([z.string(), z.string()])).min(1),
  })).min(1),
  services: z.array(z.object({
    label: z.string(), tech: z.string(), icon: z.string(), path: z.string(),
    href: z.string().regex(/^(?:#[\w/-]+|\/[\w/-]*)$/).refine(v => !v.startsWith("//")), body: z.string(),
  })).length(6),
});

export function hubRoot(repo: string): string {
  if (process.env.ZM_DOCS_ROOT) return resolve(process.env.ZM_DOCS_ROOT);
  const parent = dirname(repo);
  const main = basename(parent) === "worktrees" && basename(dirname(parent)) === ".claude"
    ? dirname(dirname(parent)) : repo;
  return join(dirname(main), "zm-docs");
}
function meta(header: string, key: string) {
  return header.match(new RegExp("^" + key + ":[ \\t]*(.+)$", "m"))?.[1]?.trim() ?? "";
}

// Read the structured fields only. Historic titles can contain plain YAML punctuation.
function decisionFields(header: string) {
  const fields = [...header.matchAll(/^(projects|supersedes|superseded_by):[^\n]*(?:\n[ \t]*-[ \t]+[^\n]*)*/gm)]
    .map(m => m[0]).join("\n");
  const info = parse(fields) ?? {};
  const ids = (value: unknown, pattern: RegExp) =>
    [value].flat().filter((v): v is string => typeof v === "string" && pattern.test(v));
  return { relevant: ids(info.projects, /^PRJ-003$/).length > 0,
    supersedes: ids(info.supersedes, /^DEC-\d{4}$/),
    supersededBy: ids(info.superseded_by, /^DEC-\d{4}$/) };
}

export async function library(hub: string, repo: string): Promise<Library> {
  const missing: string[] = [];
  let modified = 0;
  const load = async (root: string, path: string, id: string, title?: string): Promise<Source | undefined> => {
    try {
      const file = await realpath(join(root, path));
      const local = relative(await realpath(root), file);
      if (local.startsWith(".." + sep) || resolve(root, local) !== resolve(root, path)) throw new Error("Outside source");
      const content = (await readFile(file, "utf8")).replaceAll("\r\n", "\n");
      const header = content.match(/^---\n([\s\S]*?)\n---\n/)?.[1] ?? "";
      const fields = !title ? decisionFields(header) : undefined;
      if (fields && !fields.relevant) return;
      const info = await stat(file);
      modified = Math.max(modified, info.mtimeMs);
      const body = content.replace(/^---\n[\s\S]*?\n---\n/, "").trim();
      return {
        id, path, title: title ?? (meta(header, "title") || id),
        date: meta(header, "date") || meta(header, "last_reviewed"),
        status: meta(header, "status"), body, supersedes: fields?.supersedes, supersededBy: fields?.supersededBy,
      };
    } catch {
      missing.push(path);
    }
  };
  const records = await readdir(join(hub, decisions)).catch(() => {
    missing.push(decisions);
    return [] as string[];
  });
  const pages = await Promise.all([
    ...Object.entries(designations).map(([id, title]) =>
      id === "api" ? load(repo, apiDoc, id, title) : load(hub, projectDocs + id + ".md", id, title)),
    load(hub, guide, "planning-guide", "기획 자료"),
    ...records.filter(name => /^DEC-\d+-[\w-]+\.md$/.test(name)).sort().reverse()
      .map(name => load(hub, decisions + name, name.split("-").slice(0, 2).join("-"))),
  ]);
  const home = pages.find(d => d?.id === "index");
  if (home) {
    const updates = new Set([...home.body.split("## 재기획 이전의 진행 기록")[0]!.matchAll(/\]\(updates\/(\d{4}-\d\d-\d\d)\.md(?:#[^)]*)?\)/g)].map(m => m[1]!));
    for (const date of updates) pages.push(await load(hub, projectDocs + "updates/" + date + ".md", "update-" + date, date + " 검증 기록"));
  }
  const viewData = await load(repo, viewFile, "views", "다이어그램");
  let views;
  if (viewData) {
    try { views = viewSchema.parse(JSON.parse(viewData.body)); }
    catch { missing.push(viewFile); }
  }
  const htmlFiles = await readdir(join(hub, artifactDir)).catch(() => [] as string[]);
  const artifacts = (await Promise.all(
    htmlFiles.filter(name => artifactNameRe.test(name)).sort().map(async name => {
      try {
        const full = join(hub, artifactDir, name);
        const head = (await readFile(full, "utf8")).slice(0, 2000);
        const title = head.match(/<title>([^<]+)<\/title>/i)?.[1]?.trim() || name.replace(/\.html$/, "");
        const info = await stat(full);
        return {
          name,
          title,
          path: artifactDir + name,
          href: "/dev-admin/artifact/" + name,
          kind: name.includes("wireframe") ? "wireframe" as const : "report" as const,
          date: info.mtime.toISOString().slice(0, 10),
        };
      } catch {
        return null;
      }
    }),
  )).filter((item): item is NonNullable<typeof item> => item !== null);
  return { docs: pages.filter((item): item is Source => !!item), views, artifacts, missing: missing.sort(), modified };
}

const local = new Set(["127.0.0.1", "::1", "::ffff:127.0.0.1"]);
export const serveLibrary: Connect.NextHandleFunction = async (req, res, next) => {
  // Keep the original document URL, including query strings and browser-side hash links.
  const pathname = req.url?.split("?")[0] ?? "";
  if (pathname === "/dev-admin") req.url = req.url!.replace("/dev-admin", "/dev-admin/");
  if (pathname.startsWith("/dev-admin/artifact/")) {
    const host = req.headers.host ?? "";
    const fileName = pathname.slice("/dev-admin/artifact/".length);
    res.setHeader("Cache-Control", "private, no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    if (req.method !== "GET" || !local.has(req.socket.remoteAddress ?? "") ||
        !/^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/.test(host) ||
        (req.headers["sec-fetch-site"] && req.headers["sec-fetch-site"] !== "same-origin") ||
        !artifactNameRe.test(fileName)) {
      res.writeHead(403).end();
      return;
    }
    try {
      const base = await realpath(join(hubRoot(project), artifactDir));
      const full = await realpath(join(base, fileName));
      if (relative(base, full).startsWith("..") || full !== join(base, fileName)) {
        res.writeHead(403).end();
        return;
      }
      const html = await readFile(full, "utf8");
      res.setHeader("Content-Type", "text/html; charset=utf-8");
      res.end(html);
    } catch {
      res.writeHead(404).end();
    }
    return;
  }
  if (pathname !== "/dev-admin/library.json") return next();
  const host = req.headers.host ?? "";
  res.setHeader("Cache-Control", "private, no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");
  if (req.method !== "GET" || !local.has(req.socket.remoteAddress ?? "") ||
      !/^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/.test(host) ||
      (req.headers.origin && !["http://" + host, "https://" + host].includes(req.headers.origin)) ||
      (req.headers["sec-fetch-site"] && req.headers["sec-fetch-site"] !== "same-origin") ||
      req.headers["x-zm-view"] !== "dev-admin") {
    res.writeHead(403).end();
    return;
  }
  try {
    const data = JSON.stringify(await library(hubRoot(project), project));
    const etag = '"' + createHash("sha256").update(data).digest("hex") + '"';
    res.setHeader("ETag", etag);
    if (req.headers["if-none-match"] === etag) { res.writeHead(304).end(); return; }
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.end(data);
  } catch { res.writeHead(500).end(); }
};

// Do not place local project documents in Vite's public directory or production assets.
export function devLibrary(): Plugin {
  return {
    name: "zm-local-documents",
    configureServer(server) { server.middlewares.use(serveLibrary); },
    configurePreviewServer(server) { server.middlewares.use(serveLibrary); },
  };
}
