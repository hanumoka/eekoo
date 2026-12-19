import {
  archiveStart,
  docHref,
  endpoints,
  keyFromHash,
  sections,
  sectionIndex,
  slug,
  type Domain,
  type Source,
} from "./model";

export type DocNode = { id: string; title: string; path: string; href: string; status?: string };
export type DocRelation = {
  from: string;
  to: string;
  kind: "인용" | "대체" | "참조";
  label: string;
  archived: boolean;
  href: string;
};
export type LintIssue = {
  id: string;
  kind: "uncited-decision" | "superseded-citation" | "broken-anchor" | "relation";
  sourceId: string;
  sourceTitle: string;
  targetId?: string;
  message: string;
  href: string;
};
export type Evidence = { title: string; href: string; docId: string; reference?: string };
export type Concept = { id: string; title: string; domain: Domain; api: Evidence[] };
export type BusinessLink = {
  from: string;
  to: string;
  label: string;
  state: "미결" | "후보" | "확정";
  note: string;
  evidence: Evidence[];
};
export type OntologyGraph = ReturnType<typeof buildOntology>;
const canonical = new Set(["index", "requirements", "policies", "architecture", "contracts"]);

export function resolveLink(doc: Source, link: string, docs: Source[]) {
  if (/^[a-z]+:|^\/\//i.test(link)) return;
  const [file, fragment] = link.split("#");
  const path = file ? new URL(file, "https://docs.invalid/" + doc.path).pathname.slice(1) : doc.path;
  const target = docs.find((d) => d.path === path);
  if (!target) return;
  const index = fragment ? sectionIndex(target.body, fragment) : undefined;
  const nested =
    fragment &&
    index != null &&
    index >= 0 &&
    slug(sections(target.body)[index]!.title) !== slug(keyFromHash(fragment));
  const href = docHref(target.id, index) + (nested ? "/" + encodeURIComponent(keyFromHash(fragment)) : "");
  return { target, index, href };
}

const mdLinks = (body: string) => body.matchAll(/\[([^\]]+)\]\(([^)]+)\)/g);
export function extractRelatedDecisions(text: string, docs: Source[], limit = 6): Source[] {
  const ids = [...new Set(text.match(/\bDEC-\d{4}\b/g) ?? [])];
  const byId = new Map(docs.map((d) => [d.id, d]));
  return ids
    .map((id) => byId.get(id))
    .filter((d): d is Source => Boolean(d))
    .slice(0, limit);
}

function business(docs: Source[], domains: Domain[], report: (issue: LintIssue) => void) {
  const concepts = new Map<string, Concept>();
  const links: BusinessLink[] = [];
  const design = docs.find((d) => d.id === "architecture");
  const title = "업무 데이터의 연결";
  const entries = sections(design?.body ?? "");
  const index = entries.findIndex((s) => s.title === title);
  const href = docHref("architecture", index < 0 ? undefined : index);
  const warn = (message: string) =>
    report({
      id: "relation:" + message,
      kind: "relation",
      sourceId: "architecture",
      sourceTitle: title,
      href,
      message,
    });
  if (!design) return { concepts, links, href };
  if (index < 0) {
    warn("설계 문서에 업무 데이터의 연결 절이 없습니다.");
    return { concepts, links, href };
  }
  const api = endpoints(docs.find((d) => d.id === "api")?.body ?? "");
  // Product routes are implementation references, not evidence of an agreed policy.
  const routes: Record<string, string[]> = {
    활동명: ["PUT /me/profile", "GET /operator/members?q="],
    "제작자 이름": ["PUT /me/creator-name", "GET /games?q="],
    "작품 목록": ["GET /games?q="],
  };
  function concept(cell: string): Concept | undefined {
    const m = cell.match(/^(\d+)\s+(.+)$/);
    const domain = domains.find((d) => d.id === Number(m?.[1]));
    if (!m || !domain) return;
    const title = m[2]!;
    const id = domain.id + "-" + title;
    const refs = (routes[title] ?? []).flatMap((route) => {
      const i = api.findIndex((a) => a.method + " " + a.path === route);
      if (i < 0) {
        warn(title + "에 연결된 API 명세를 찾지 못했습니다. " + route);
        return [];
      }
      return [{ title: route, docId: "api", href: docHref("api", i) }];
    });
    return { id, title, domain, api: refs };
  }
  for (const row of (entries[index]?.text ?? "").split("\n")) {
    if (!row.startsWith("|") || /^\|\s*(출발|[-:])/.test(row)) continue;
    const fields = row
      .split("|")
      .slice(1, -1)
      .map((v) => v.trim());
    const [first, label, last, state, note, refs] = fields;
    const a = concept(first ?? ""),
      b = concept(last ?? "");
    if (
      !a ||
      !b ||
      a.id === b.id ||
      !label ||
      !note ||
      !refs ||
      fields.length !== 6 ||
      (state !== "미결" && state !== "후보" && state !== "확정")
    ) {
      warn("도메인 번호와 관계 표의 여섯 칸을 확인하세요. " + row.slice(0, 64));
      continue;
    }
    const evidence: Evidence[] = [];
    for (const m of mdLinks(refs)) {
      const ref = resolveLink(design, m[2]!, docs);
      if (!ref || ref.index === -1 || ref.target.status === "superseded")
        warn("관계의 근거를 찾지 못했습니다. " + m[1]);
      else evidence.push({ title: m[1]!, href: ref.href, docId: ref.target.id, reference: m[2]! });
    }
    if (!evidence.length) {
      warn("유효한 근거가 없습니다. " + first + " → " + last);
      continue;
    }
    if (links.some((l) => l.from === a.id && l.to === b.id && l.label === label)) {
      warn("같은 관계가 중복됐습니다. " + first + " → " + last);
      continue;
    }
    concepts.set(a.id, a);
    concepts.set(b.id, b);
    links.push({ from: a.id, to: b.id, label, state, note, evidence });
  }
  for (const d of domains) {
    if (![...concepts.values()].some((c) => c.domain.id === d.id))
      warn(d.name + "에 연결한 업무 데이터가 없습니다.");
  }
  return { concepts, links, href };
}

export function buildOntology(docs: Source[], domains: Domain[] = []) {
  const nodes: DocNode[] = docs.map(({ id, title, status, path }) => ({
    id,
    title,
    path,
    status,
    href: docHref(id),
  }));
  const nodeById = new Map(nodes.map((n) => [n.id, n]));
  const issues = new Map<string, LintIssue>();
  const report = (issue: LintIssue) => {
    issues.set(issue.id, issue);
  };
  const cited = new Set<string>();
  const byPair = new Map<string, DocRelation>();
  // A → B means B explicitly refers to A. Repeated mentions never create a reverse link.
  function add(
    from: string,
    to: string,
    kind: DocRelation["kind"],
    label: string,
    href: string,
    archived = false,
  ) {
    if (from === to || !nodeById.has(from) || !nodeById.has(to)) return;
    const key = from + "|" + to;
    const prev = byPair.get(key);
    if (prev && (prev.kind === "대체" || (kind !== "대체" && (!prev.archived || archived)))) return;
    byPair.set(key, { from, to, kind, label, href, archived });
  }
  for (const doc of docs) {
    for (const old of doc.supersedes ?? []) add(old, doc.id, "대체", "이전 결정을 대체", docHref(doc.id));
    for (const next of doc.supersededBy ?? []) add(doc.id, next, "대체", "이전 결정을 대체", docHref(next));
    const boundary = archiveStart(doc);
    for (const [i, entry] of sections(doc.body).entries()) {
      const archived = i >= boundary || doc.id.startsWith("update-");
      const href = docHref(doc.id, i);
      const text = entry.title + "\n" + entry.text;
      for (const id of new Set(text.match(/\bDEC-\d{4}\b/g) ?? [])) {
        if (id === doc.id) continue;
        add(id, doc.id, "인용", entry.title, href, archived);
        if (!canonical.has(doc.id)) continue;
        cited.add(id);
        if (!archived && nodeById.get(id)?.status === "superseded") {
          report({
            id: "superseded:" + doc.id + ":" + id,
            kind: "superseded-citation",
            sourceId: doc.id,
            sourceTitle: doc.title,
            targetId: id,
            message: entry.title + "에서 대체된 " + id + "의 적용 범위를 확인하세요.",
            href,
          });
        }
      }
      for (const m of mdLinks(text)) {
        const ref = resolveLink(doc, m[2]!, docs);
        if (!ref) continue;
        if (ref.index === -1) {
          report({
            id: "anchor:" + doc.id + ":" + m[2],
            kind: "broken-anchor",
            sourceId: doc.id,
            sourceTitle: doc.title,
            targetId: ref.target.id,
            message: "연결한 절을 찾지 못했습니다. " + m[2],
            href,
          });
        }
        if (!ref.target.id.startsWith("DEC-")) {
          add(ref.target.id, doc.id, "참조", entry.title, href, archived);
        }
      }
    }
  }
  for (const doc of docs) {
    if (
      doc.id.startsWith("DEC-") &&
      doc.status === "accepted" &&
      !doc.supersededBy?.length &&
      !cited.has(doc.id)
    ) {
      report({
        id: "uncited:" + doc.id,
        kind: "uncited-decision",
        sourceId: doc.id,
        sourceTitle: doc.title,
        message: doc.id + "를 프로젝트 홈·기획·정책·설계·계약에서 인용할지 확인하세요.",
        href: docHref(doc.id),
      });
    }
  }
  const model = business(docs, domains, report);
  const incoming = new Map<string, DocRelation[]>(),
    outgoing = new Map<string, DocRelation[]>();
  const relations = [...byPair.values()];
  for (const r of relations) {
    incoming.set(r.to, [...(incoming.get(r.to) ?? []), r]);
    outgoing.set(r.from, [...(outgoing.get(r.from) ?? []), r]);
  }
  return { nodes, nodeById, relations, outgoing, incoming, ...model, lint: [...issues.values()] };
}

// Follow references one step. Never interpret a citation as a verified code impact.
export function affected(graph: OntologyGraph, id: string) {
  return {
    documents: (graph.outgoing.get(id) ?? []).filter(
      (r) => !r.archived && graph.nodeById.get(r.to)?.status !== "superseded",
    ),
    links: graph.links.filter((r) => r.evidence.some((e) => e.docId === id)),
  };
}
