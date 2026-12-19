export type Source = {
  id: string;
  path: string;
  title: string;
  date: string;
  status?: string;
  supersedes?: string[];
  supersededBy?: string[];
  body: string;
};
export type Views = {
  positions: [number, number, number][];
  links: [number, number][];
  cases: { title: string; source: string; heading: string; note: string; steps: [string,string][] }[];
  services: { label: string; tech: string; icon: string; path: string; href: string; body: string }[];
};
export type HtmlArtifact = {
  name: string;
  title: string;
  path: string;
  href: string;
  kind: "wireframe" | "report";
  date: string;
};
export type Library = {
  views?: Views;
  docs: Source[];
  artifacts?: HtmlArtifact[];
  missing: string[];
  modified: number;
};
export type Domain = {
  id: number;
  name: string;
  group: number;
  description: string;
  concepts: string[];
};
export type Endpoint = {
  method: string;
  path: string;
  details: string[];
  group: string;
  lines: number[];
};

export const designations = {
  index: "문서 안내", requirements: "제품 기획", policies: "운영 정책", architecture: "아키텍처",
  contracts: "계약 초안", api: "API 명세",
};
export const groups = ["팀과 협업", "게임과 커뮤니티", "서비스 확장"];
const clean = (text: string) => text.replace(/\*\*|\x60/g, "").trim();

export function domains(body: string): Domain[] {
  const result: Domain[] = [];
  let group = -1;
  for (const line of body.split("\n")) {
    if (/^\|\s*도메인 후보\s*\|/.test(line)) group++;
    if (group < 0) continue;
    if (/^## /.test(line)) break;
    const row = line.match(/^\|\s*(\d+)\.\s*([^|]+)\|([^|]+)\|([^|]+)\|/);
    if (!row) continue;
    result.push({
      id: Number(row[1]), name: clean(row[2]!), group,
      description: clean(row[3]!), concepts: row[4]!.split(/,\s*/).map(clean),
    });
  }
  return result;
}

function apiGroup(path: string) {
  if (path.startsWith("/operator/")) return "운영";
  if (path.startsWith("/developer/") || path.startsWith("/versions/")) return "제작·배포";
  const resource = path.split("?")[0]!.replace(/^\/me\//, "/");
  if (/^\/studios(\/|$)/.test(resource)) return "스튜디오";
  if (/^\/(recruitment-roles|collaboration)$/.test(resource) ||
      /^\/projects\/[^/]+\/(applications|candidates|proposals)(\/|$)/.test(resource) ||
      path.startsWith("/projects?section=recruit")) return "팀원 모집";
  if (/^\/projects(\/|$)/.test(resource)) return "프로젝트";
  if (/^\/(games|store|me\/apps)/.test(path)) return "게임 탐색";
  if (/^\/(app-|apps|preview-|me\/app-)/.test(path)) return "실행·동의";
  if (/^\/(health|test)/.test(path)) return "시스템";
  return "회원·인증";
}

// Preserve literal pipes inside examples. A method may have more than one row in the contract.
export function endpoints(body: string): Endpoint[] {
  const byRoute = new Map<string, Endpoint>();
  for (const [i, line] of body.split("\n").entries()) {
    const row = line.match(/^\|\s*([A-Z][^|/]*?)\s+(\/.*?)(?<!\\)\s*\|\s*(.*?)\s*\|\s*$/);
    if (!row) continue;
    const methods = row[1]!.split(/\s*,\s*|\s+또는\s+/);
    if (!methods.every(method => /^(GET|POST|PUT|PATCH|DELETE)$/.test(method))) continue;
    const path = row[2]!.trim().replaceAll("\\|", "|");
    for (const method of methods) {
      const key = method + " " + path;
      const item = byRoute.get(key) ?? { method, path, details: [], group: apiGroup(path), lines: [] };
      item.details.push(row[3]!.replaceAll("\\|", "|"));
      item.lines.push(i + 1);
      byRoute.set(key, item);
    }
  }
  return [...byRoute.values()];
}

export function sections(body: string) {
  return body.split(/\n(?=## )/).map(part => {
    const [heading, ...rest] = part.split("\n");
    return { title: clean((heading ?? "").replace(/^#+ /, "")), text: rest.join("\n").trim() };
  }).filter(section => section.title && section.text);
}

const planningTitles = new Map([
  ["서비스 매니페스트", { key: "manifest", label: "서비스 매니페스트" }],
  ["스튜디오를 중심으로 한 재기획", { key: "journey", label: "이용 여정" }],
  ["첫 협업 요구사항", { key: "brief", label: "첫 협업 요구사항" }],
  ["검증 계획과 남은 질문", { key: "validation", label: "검증과 질문" }],
]);

export function planningSections(body: string) {
  const entries = sections(body).map((s, index) => ({
    ...s, index, ...planningTitles.get(s.title),
  }));
  const start = entries.findIndex(s => s.title === "게임 커뮤니티의 확정 범위");
  const current = start < 0 ? entries : entries.slice(0, start);
  return { current, archive: start < 0 ? [] : entries.slice(start) };
}

export function subsections(text: string) {
  const [lead, ...parts] = text.split(/(?:^|\n)### /);
  return {
    lead: lead?.trim() ?? "",
    parts: parts.map(part => {
      const [title, ...lines] = part.split("\n");
      return { title: title?.trim() ?? "", text: lines.join("\n").trim() };
    }),
  };
}

export const slug = (title: string) => title.toLowerCase().replace(/[^\p{L}\p{N} -]/gu, "").replaceAll(" ", "-");

export function sectionIndex(body: string, fragment: string) {
  // Markdown passes URL-encoded fragments for Korean headings.
  let target;
  try { target = slug(decodeURIComponent(fragment)); }
  catch { return -1; }
  return sections(body).findIndex(s => slug(s.title) === target ||
    s.text.split("\n").some(line => /^#{3,6} /.test(line) && slug(line.replace(/^#+ /, "")) === target));
}

export const match = (text: string, term: string) => text.toLowerCase().includes(term.trim().toLowerCase());

// The same boundary applies to readers, search, citations and the impact view.
export function archiveStart(doc: Source) {
  const entries = sections(doc.body);
  const first: Record<string, string> = {
    index: "재기획 이전의 진행 기록",
    requirements: "게임 커뮤니티의 확정 범위",
    architecture: "큰 그림",
  };
  const index = entries.findIndex(s => s.title === first[doc.id] || s.title.startsWith("전환 전 앱 플랫폼 명세"));
  return index < 0 ? entries.length : index;
}

export function docHref(id: string, section?: number) {
  if (id.startsWith("DEC-")) return "#history/" + id;
  return "#" + id + (section == null ? "" : "/" + section);
}

export function keyFromHash(value: string) {
  try { return decodeURIComponent(value); } catch { return ""; }
}
