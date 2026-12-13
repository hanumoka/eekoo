import { sections, sectionIndex, type Domain, type Source } from "./model";

export type DocTier = 1 | 2 | 3 | 4 | 5;
export type DocRole = "decision" | "planning" | "policy" | "design" | "contract" | "impl" | "reference";
export type RelationKind = "확정·근거" | "대체함" | "교차 참조" | "구현 연결";

export type DocNode = {
  id: string;
  title: string;
  path: string;
  tier: DocTier;
  role: DocRole;
  date: string;
  status?: string;
  href: string;
  summary: string;
  sectionCount: number;
  tableCount: number;
  diagramCount: number;
};

export type DocRelation = {
  from: string;
  to: string;
  kind: RelationKind;
  label: string;
  section?: string;
};

export type LintSeverity = "warn" | "info";
export type LintIssue = {
  id: string;
  kind: "uncited-decision" | "superseded-citation" | "broken-anchor";
  severity: LintSeverity;
  sourceId: string;
  sourceTitle: string;
  targetId?: string;
  message: string;
  href: string;
};

export type TierMeta = {
  tier: DocTier;
  label: string;
  role: DocRole;
  rule: string;
  description: string;
};

export const DOC_TIERS: TierMeta[] = [
  {
    tier: 1,
    label: "1층 · 방향과 결정 정본",
    role: "decision",
    rule: "새 결정이 이전 결정과 하위 문서를 대체한다",
    description: "중요한 범위·정책 선택의 이유와 확정 결과를 번호(DEC-NNNN)로 기록한다.",
  },
  {
    tier: 2,
    label: "2층 · 기획과 운영 규칙 정본",
    role: "planning",
    rule: "1층 결정을 따르며 설계·구현보다 우선한다",
    description: "누구에게 무엇을 제공할지(제품 기획)와 무엇을 허용·금지할지(운영 정책)를 정한다.",
  },
  {
    tier: 3,
    label: "3층 · 상위 설계와 동결 계약 정본",
    role: "design",
    rule: "2층 요구·정책을 도메인 경계와 계약으로 구체화한다",
    description: "15개 도메인 후보, 앱 분리 구조, 코드보다 먼저 고정하는 규약을 적는다.",
  },
  {
    tier: 4,
    label: "4층 · 구현 명세와 시각화 (eekoo)",
    role: "impl",
    rule: "1~3층과 어긋나면 구현·명세를 고친다(DEC-0005)",
    description: "실제 로컬 API 명세와 도메인 지도·유스케이스 배치 데이터를 관리한다.",
  },
  {
    tier: 5,
    label: "5층 · 참고 재료와 시각 산출물",
    role: "reference",
    rule: "정본이 아닌 사전 조사·참고 와이어프레임이다",
    description: "기획 조사 자료와 기존 HTML 와이어프레임·분석 보고서를 보관한다.",
  },
];

export type OntologyGraph = {
  nodes: DocNode[];
  nodeById: Map<string, DocNode>;
  relations: DocRelation[];
  outgoing: Map<string, DocRelation[]>;
  incoming: Map<string, DocRelation[]>;
  domainDocs: Map<number, { decisions: Source[]; sections: { docId: string; docTitle: string; title: string; href: string }[] }>;
  lint: LintIssue[];
  stats: {
    totalDocs: number;
    acceptedDecisions: number;
    supersededDecisions: number;
    totalTables: number;
    totalDiagrams: number;
    totalRelations: number;
  };
};

const FILE_TO_ID: Record<string, string> = {
  "requirements.md": "requirements",
  "policies.md": "policies",
  "architecture.md": "architecture",
  "contracts.md": "contracts",
  "platform-api-trial.md": "api",
  "2026-12-12-zm-os-product-planning.md": "planning-guide",
};

const CANONICAL_IDS = new Set(["requirements", "policies", "architecture", "contracts"]);

const NODE_META: Record<string, { tier: DocTier; role: DocRole; href: string; summary: string }> = {
  requirements: { tier: 2, role: "planning", href: "#requirements/manifest", summary: "서비스 매니페스트, 이용 여정, 첫 협업 요구사항과 검증 질문" },
  policies: { tier: 2, role: "policy", href: "#policies", summary: "회원·제작자·운영자 권한, 허용·금지 기준과 미결 항목" },
  architecture: { tier: 3, role: "design", href: "#architecture", summary: "15개 도메인 후보, 세 React 앱과 단일 API, 핵심 흐름" },
  contracts: { tier: 3, role: "contract", href: "#contracts", summary: "코드 구현 전에 동결하는 데이터·권한·에셋 규약" },
  api: { tier: 4, role: "impl", href: "#api", summary: "로컬 시험 서버의 실제 HTTP 메서드·경로·요청 규칙" },
  "planning-guide": { tier: 5, role: "reference", href: "#planning-guide", summary: "제품 기획 문서를 나누고 갱신하는 공개 사례 조사" },
};

function countTables(body: string): number {
  return (body.match(/^\|.+\|\n\|[-:| ]+\|/gm) ?? []).length;
}

function countDiagrams(body: string): number {
  return (body.match(/```(?:mermaid|wireframe)\b/g) ?? []).length;
}

export function buildOntology(docs: Source[], domainList: Domain[] = []): OntologyGraph {
  const nodes: DocNode[] = [];
  const nodeById = new Map<string, DocNode>();
  const docById = new Map<string, Source>();

  for (const d of docs) {
    docById.set(d.id, d);
    const isDec = d.id.startsWith("DEC-");
    const meta = isDec
      ? { tier: 1 as DocTier, role: "decision" as DocRole, href: `#history/${d.id}`, summary: d.title }
      : (NODE_META[d.id] ?? { tier: 5 as DocTier, role: "reference" as DocRole, href: `#${d.id}`, summary: d.title });
    const node: DocNode = {
      id: d.id,
      title: isDec ? `${d.id} · ${d.title}` : d.title,
      path: d.path,
      tier: meta.tier,
      role: meta.role,
      date: d.date,
      status: d.status,
      href: meta.href,
      summary: meta.summary,
      sectionCount: sections(d.body).length,
      tableCount: countTables(d.body),
      diagramCount: countDiagrams(d.body),
    };
    nodes.push(node);
    nodeById.set(node.id, node);
  }

  // Add virtual structural hub node for domain/diagram views if architecture exists
  if (domainList.length > 0) {
    const viewsNode: DocNode = {
      id: "views",
      title: "도메인 지도 · 유스케이스",
      path: "docs/01-architecture/dev-admin-views.json",
      tier: 4,
      role: "impl",
      date: docById.get("architecture")?.date ?? "",
      href: "#domains",
      summary: `${domainList.length}개 도메인 배치·연결선, 유스케이스, 시스템 구성도`,
      sectionCount: domainList.length,
      tableCount: 0,
      diagramCount: 3,
    };
    nodes.push(viewsNode);
    nodeById.set("views", viewsNode);
  }

  const relations: DocRelation[] = [];
  const relSet = new Set<string>();
  const addRel = (from: string, to: string, kind: RelationKind, label: string, section?: string) => {
    if (from === to || !nodeById.has(from) || !nodeById.has(to)) return;
    const key = `${from}|${to}|${kind}|${section ?? ""}`;
    if (relSet.has(key)) return;
    relSet.add(key);
    relations.push({ from, to, kind, label, section });
  };

  // Fixed structural hierarchy links between core layers
  addRel("requirements", "architecture", "교차 참조", "도메인·설계 구체화");
  addRel("policies", "architecture", "교차 참조", "운영 제약 반영");
  addRel("policies", "contracts", "교차 참조", "규칙 계약 동결");
  addRel("architecture", "contracts", "교차 참조", "경계 계약화");
  addRel("architecture", "views", "구현 연결", "도메인 지도 시각화");
  addRel("contracts", "api", "구현 연결", "실제 API 명세 구현");

  const lint: LintIssue[] = [];
  const lintKeys = new Set<string>();
  const addLint = (issue: LintIssue) => {
    if (lintKeys.has(issue.id)) return;
    lintKeys.add(issue.id);
    lint.push(issue);
  };

  const citedByCanonical = new Set<string>();

  for (const d of docs) {
    const isDec = d.id.startsWith("DEC-");
    const isCanonical = CANONICAL_IDS.has(d.id);

    // 1. DEC citations
    const decMatches = new Set(d.body.match(/\bDEC-\d{4}\b/g) ?? []);
    for (const decId of decMatches) {
      if (decId === d.id || !docById.has(decId)) continue;
      const targetDoc = docById.get(decId)!;
      if (isDec) {
        const supersedes = new RegExp(`(?:대체|supersede|바꾼|정정)[\\s\\S]{0,40}${decId}|${decId}[\\s\\S]{0,40}(?:대체|supersede)`, "i").test(d.body);
        addRel(d.id, decId, supersedes ? "대체함" : "교차 참조", supersedes ? "이전 결정 대체" : "관련 결정 인용");
      } else {
        addRel(decId, d.id, "확정·근거", "결정 근거 반영");
        if (isCanonical) {
          citedByCanonical.add(decId);
          if (targetDoc.status === "superseded") {
            addLint({
              id: `superseded:${d.id}:${decId}`,
              kind: "superseded-citation",
              severity: "info",
              sourceId: d.id,
              sourceTitle: d.title,
              targetId: decId,
              message: `${d.title}에서 대체됨(superseded) 상태인 ${decId}(${targetDoc.title})을 인용 중입니다.`,
              href: `#history/${decId}`,
            });
          }
        }
      }
    }

    // 2. Relative markdown links + broken anchor check
    const linkRe = /\[([^\]]+)\]\(([^)]+)\)/g;
    let m: RegExpExecArray | null;
    while ((m = linkRe.exec(d.body)) !== null) {
      const href = m[2]!.trim();
      if (/^https?:\/\//.test(href)) continue;
      const [filePart, anchor] = href.split("#");
      const baseName = filePart ? filePart.split("/").pop() ?? "" : "";
      const targetId = baseName
        ? (FILE_TO_ID[baseName] ?? baseName.match(/^DEC-\d{4}/)?.[0])
        : d.id;
      if (!targetId || !docById.has(targetId)) continue;
      if (targetId !== d.id) {
        addRel(d.id, targetId, "교차 참조", anchor ? `#${anchor}` : "문서 링크");
      }
      if (anchor) {
        const targetDoc = docById.get(targetId)!;
        if (sectionIndex(targetDoc.body, anchor) < 0) {
          addLint({
            id: `anchor:${d.id}:${targetId}:${anchor}`,
            kind: "broken-anchor",
            severity: "warn",
            sourceId: d.id,
            sourceTitle: d.title,
            targetId,
            message: `${d.title}의 절 링크 #${anchor} 대상을 ${targetDoc.title}에서 찾지 못했습니다.`,
            href: nodeById.get(d.id)?.href ?? "#ontology",
          });
        }
      }
    }
  }

  // 3. Uncited accepted DEC check (mirrors zm-docs audit rule!)
  for (const d of docs) {
    if (!d.id.startsWith("DEC-") || d.status !== "accepted") continue;
    if (!citedByCanonical.has(d.id)) {
      addLint({
        id: `uncited:${d.id}`,
        kind: "uncited-decision",
        severity: "warn",
        sourceId: d.id,
        sourceTitle: `${d.id} · ${d.title}`,
        message: `확정된 ${d.id}(${d.title})가 핵심 정본 4종(기획·정책·설계·계약) 어디에도 인용되지 않았습니다.`,
        href: `#history/${d.id}`,
      });
    }
  }

  const outgoing = new Map<string, DocRelation[]>();
  const incoming = new Map<string, DocRelation[]>();
  for (const r of relations) {
    const out = outgoing.get(r.from) ?? [];
    out.push(r);
    outgoing.set(r.from, out);
    const inc = incoming.get(r.to) ?? [];
    inc.push(r);
    incoming.set(r.to, inc);
  }

  // 4. Domain-to-doc / decision cross-index
  const domainDocs = new Map<number, { decisions: Source[]; sections: { docId: string; docTitle: string; title: string; href: string }[] }>();
  const decisionDocs = docs.filter(d => d.id.startsWith("DEC-"));
  const canonicalDocs = docs.filter(d => CANONICAL_IDS.has(d.id));
  for (const dom of domainList) {
    const terms = [dom.name, ...dom.concepts.slice(0, 3)]
      .map(t => t.replace(/·/g, " ").trim())
      .flatMap(t => t.split(/\s+/))
      .filter(t => t.length >= 2);
    const matchedDecs = decisionDocs.filter(dec => terms.some(term => (dec.title + " " + dec.body.slice(0, 400)).includes(term))).slice(0, 8);
    const matchedSecs: { docId: string; docTitle: string; title: string; href: string }[] = [];
    for (const cd of canonicalDocs) {
      const secs = sections(cd.body);
      for (const [idx, sec] of secs.entries()) {
        if (terms.some(term => sec.title.includes(term))) {
          matchedSecs.push({ docId: cd.id, docTitle: cd.title, title: sec.title, href: `#${cd.id}/${idx}` });
        }
      }
    }
    domainDocs.set(dom.id, { decisions: matchedDecs, sections: matchedSecs.slice(0, 8) });
  }

  return {
    nodes,
    nodeById,
    relations,
    outgoing,
    incoming,
    domainDocs,
    lint: lint.sort((a, b) => (a.severity === b.severity ? a.id.localeCompare(b.id) : a.severity === "warn" ? -1 : 1)),
    stats: {
      totalDocs: nodes.length,
      acceptedDecisions: decisionDocs.filter(d => d.status === "accepted").length,
      supersededDecisions: decisionDocs.filter(d => d.status === "superseded").length,
      totalTables: nodes.reduce((acc, n) => acc + n.tableCount, 0),
      totalDiagrams: nodes.reduce((acc, n) => acc + n.diagramCount, 0),
      totalRelations: relations.length,
    },
  };
}

export function extractRelatedDecisions(text: string, docs: Source[], limit = 6): Source[] {
  const ids = [...new Set(text.match(/\bDEC-\d{4}\b/g) ?? [])];
  const byId = new Map(docs.map(d => [d.id, d]));
  return ids.map(id => byId.get(id)).filter((d): d is Source => Boolean(d)).slice(0, limit);
}
