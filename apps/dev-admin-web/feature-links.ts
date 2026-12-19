import { posix } from "node:path";
import { endpoints, type Source } from "./src/dev-admin/model.ts";
import { resolveLink, type BusinessLink } from "./src/dev-admin/ontology.ts";

export const guide = "docs/01-architecture/feature-checks.md";
const heading = "기능별 인수 조건";
const marker = "인수 조건 · ";

function table(body: string, header: string) {
  const lines = body.split(/\r?\n/);
  const cells = (line: string) => line.trim().slice(1, -1).split("|").map(v => v.trim());
  const start = lines.findIndex(line => line.startsWith("|") && cells(line).join("|") === header);
  const columns = header.split("|").length;
  const divider = cells(lines[start + 1] ?? "");
  if (start < 0 || divider.length !== columns || !divider.every(v => /^:?-{3,}:?$/.test(v)))
    throw new Error("표 제목과 구분선을 확인하세요. " + header);
  const rows = new Map<string, string[]>();
  for (const line of lines.slice(start + 2)) {
    if (!line.startsWith("|")) break;
    const [first, ...values] = cells(line);
    const key = first?.match(/^`([a-z][a-z0-9-]*)`$/)?.[1];
    if (!key || !line.trimEnd().endsWith("|") || values.length !== columns - 1 || values.some(v => !v))
      throw new Error("기능 이름 또는 빈칸을 확인하세요. " + line.slice(0, 60));
    if (rows.has(key)) throw new Error("중복된 기능 이름 " + key);
    rows.set(key, values);
  }
  if (!rows.size) throw new Error("기능이 없는 표 " + header);
  return rows;
}

function codeList(value: string, key: string) {
  return value.split("·").map(part => {
    const text = part.trim().match(/^`([^`]+)`$/)?.[1];
    if (!text) throw new Error(key + "의 화면 또는 API 표기 오류 " + part);
    return text;
  });
}

export function checkFeatures(docs: Source[], links: BusinessLink[], product: string, isFile: (path: string) => boolean) {
  const requirements = docs.find(d => d.id === "requirements");
  if (!requirements) throw new Error("요구사항을 찾을 수 없습니다. ZM_DOCS_ROOT를 확인하세요.");
  const section = requirements.body.replaceAll("\r\n", "\n").split("### " + heading + "\n")[1]?.split(/\n#{1,3} /)[0];
  if (!section) throw new Error("요구사항에서 " + heading + " 절을 찾을 수 없습니다.");
  const conditions = table(section, "기능|시작 조건과 행동|통과 기준|확인할 원문");
  const references = table(product, "기능|화면|API 명세|구현|시험");
  const api = new Set(endpoints(docs.find(d => d.id === "api")?.body ?? "").map(e => e.method + " " + e.path));
  const decisions = new Set(docs.filter(d => /^DEC-\d{4}$/.test(d.id) && d.status === "accepted" &&
    !d.supersededBy?.length).map(d => d.id));
  const relations = new Map<string, BusinessLink[]>();
  for (const link of links) {
    for (const source of link.evidence) {
      if (!source.title.startsWith(marker)) continue;
      const key = source.title.slice(marker.length);
      if (!conditions.has(key) || source.docId !== "requirements" || !source.href.endsWith("/" + encodeURIComponent(heading.replaceAll(" ", "-"))))
        throw new Error(key + "의 업무 관계가 인수 조건을 가리키지 않습니다.");
      const rows = relations.get(key) ?? [];
      rows.push(link);
      relations.set(key, rows);
    }
  }
  for (const key of references.keys()) {
    if (!conditions.has(key)) throw new Error(key + "의 인수 조건 누락");
  }
  return [...conditions].map(([key, [action, expected, origin]]) => {
    const rows = relations.get(key);
    if (!rows) throw new Error(key + "의 업무 관계 누락");
    const rules = new Set<string>();
    const related = rows.map(link => {
      const description = [link.from, link.label, link.to].join(" → ") + " (" + link.state + ")";
      const sources = link.evidence.flatMap(({ docId, reference }) => {
        if (docId === "policies" && reference?.startsWith("policies.md#") && reference.split("#")[1]) return [reference];
        return decisions.has(docId) ? [docId] : [];
      });
      if (link.state === "확정" && !sources.length)
        throw new Error(key + "의 정책 절 또는 유효한 결정 누락 " + description);
      for (const source of sources) rules.add(source);
      return description;
    });
    const contract = origin!.match(/^\[[^\]]+\]\((contracts\.md#[^)]+)\)$/)?.[1];
    const target = contract && resolveLink(requirements, contract, docs);
    if (!target || target.index === -1) throw new Error(key + "의 계약 절 누락");
    const record = references.get(key);
    if (!record) throw new Error(key + "의 구현과 시험 누락");
    const [screens, methods, code, tests] = record;
    const routes = codeList(methods!, key);
    for (const route of routes) if (!api.has(route)) throw new Error(key + "의 API 명세 누락 " + route);
    const files = (value: string, test: boolean) => value.split("·").map(part => {
      const href = part.trim().match(/^\[[^\]]+\]\(([^)]+)\)$/)?.[1];
      const file = href && posix.join(posix.dirname(guide), href);
      if (!file || !file.startsWith("apps/") || file.includes("\\") || !isFile(file))
        throw new Error(key + "의 제품 파일 누락 " + part);
      if (test !== /\/(?:test|e2e)\//.test(file)) throw new Error(key + "의 구현과 시험 구분 오류 " + file);
      return file;
    });
    return { key, action, expected, contract, related, rules: [...rules], screens: codeList(screens!, key), routes,
      code: files(code!, false), tests: files(tests!, true) };
  });
}
