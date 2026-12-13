import { useMemo, useState } from "react";
import {
  IconAlertTriangle, IconArrowDownRight, IconArrowUpRight, IconCheck,
  IconExternalLink, IconHierarchy3, IconLayoutBoard, IconLink, IconShieldCheck, IconTable,
} from "@tabler/icons-react";
import { ChatTrigger, type ChatSummary, type ChatTarget } from "./ChatDrawer";
import type { HtmlArtifact, Source } from "./model";
import { DOC_TIERS, type DocNode, type OntologyGraph } from "./ontology";
import { WireframeBlock } from "./RichBlocks";
import "./ontology.css";

const SAMPLE_WIREFRAME = `title: Eekoo 스튜디오 첫 협업 화면 (예시)
nav: Eekoo | 둘러보기 | 스튜디오 | 내 프로필
tabs: 프로젝트* | 모집 | 기여 기록 | 피드백
hero: 스튜디오 협업 보드 — 팀원과 첫 데모 기능을 나누고 바로 시험합니다
card: 작업 제안 | 방 생성 API와 참가 화면을 이번 주 목표로 등록
card: 진행 상태 | 담당자 지정 · 진행 중 · 시험 요청 단계 표시
card: 플레이테스트 | 공유 주소로 빌드 실행 후 피드백 수집
actions: [새 작업 만들기*] [데모 버전 올리기]
note: Markdown 문서 안에 \`\`\`wireframe 코드 블록을 넣으면 이와 같이 바로 렌더링됩니다.`;

export function BacklinksBar({
  docId,
  graph,
}: {
  docId: string;
  graph: OntologyGraph;
}) {
  const inc = graph.incoming.get(docId) ?? [];
  const out = graph.outgoing.get(docId) ?? [];
  const incomingNodes = useMemo(() => {
    const seen = new Set<string>();
    return inc.map(r => ({ rel: r, node: graph.nodeById.get(r.from) }))
      .filter((x): x is { rel: typeof inc[number]; node: DocNode } => Boolean(x.node) && !seen.has(x.node!.id) && Boolean(seen.add(x.node!.id)));
  }, [inc, graph.nodeById]);
  const outgoingNodes = useMemo(() => {
    const seen = new Set<string>();
    return out.map(r => ({ rel: r, node: graph.nodeById.get(r.to) }))
      .filter((x): x is { rel: typeof out[number]; node: DocNode } => Boolean(x.node) && !seen.has(x.node!.id) && Boolean(seen.add(x.node!.id)));
  }, [out, graph.nodeById]);

  if (!incomingNodes.length && !outgoingNodes.length) return null;

  const topIn = incomingNodes.slice(0, 10);
  const topOut = outgoingNodes.slice(0, 10);
  return <section className="dv-backlinks" aria-label="연결된 문서와 역링크">
    <div className="dv-backlinks-head">
      <IconLink size={14} />
      <strong>연결된 문서 · 역링크</strong>
      <small>상위·근거 {incomingNodes.length} · 하위·참조 {outgoingNodes.length}</small>
      <a href="#ontology" className="dv-backlinks-map">체계도에서 보기<IconArrowUpRight size={13} /></a>
    </div>
    <div className="dv-backlinks-cols">
      {topIn.length > 0 && <div className="dv-backlinks-group">
        <span><IconArrowDownRight size={13} />이 문서를 근거로 삼거나 가리키는 항목</span>
        <div>
          {topIn.map(({ rel, node }) => <a key={node.id} href={node.href} className={"role-" + node.role} title={rel.label}>
            <em>{rel.kind}</em>{node.id.startsWith("DEC-") ? node.id : node.title}
          </a>)}
          {incomingNodes.length > topIn.length && <a href="#ontology" className="is-more">+{incomingNodes.length - topIn.length}건 더 보기</a>}
        </div>
      </div>}
      {topOut.length > 0 && <div className="dv-backlinks-group">
        <span><IconArrowUpRight size={13} />이 문서가 연결하는 하위·관련 문서</span>
        <div>
          {topOut.map(({ rel, node }) => <a key={node.id} href={node.href} className={"role-" + node.role} title={rel.label}>
            <em>{rel.kind}</em>{node.id.startsWith("DEC-") ? node.id : node.title}
          </a>)}
          {outgoingNodes.length > topOut.length && <a href="#ontology" className="is-more">+{outgoingNodes.length - topOut.length}건 더 보기</a>}
        </div>
      </div>}
    </div>
  </section>;
}

export function OntologyMap({
  graph,
  docs,
  artifacts = [],
  counts,
  onChat,
}: {
  graph: OntologyGraph;
  docs: Source[];
  artifacts?: HtmlArtifact[];
  counts: ChatSummary;
  onChat: (t: ChatTarget) => void;
}) {
  const [tab, setTab] = useState<"map" | "lint" | "wireframes">("map");
  const [selectedId, setSelectedId] = useState("requirements");
  const [decQuery, setDecQuery] = useState("");
  const [activeArtifact, setActiveArtifact] = useState<string>(
    () => artifacts.find(a => a.kind === "wireframe")?.name ?? artifacts[0]?.name ?? "",
  );

  const selected = graph.nodeById.get(selectedId) ?? graph.nodes[0];
  const decisions = useMemo(
    () => graph.nodes.filter(n => n.tier === 1),
    [graph.nodes],
  );
  const visibleDecisions = useMemo(() => {
    const q = decQuery.trim().toLowerCase();
    const list = q ? decisions.filter(d => d.title.toLowerCase().includes(q) || d.id.toLowerCase().includes(q)) : decisions;
    return list.slice(0, 12);
  }, [decisions, decQuery]);

  const relatedSet = useMemo(() => {
    const set = new Set<string>();
    if (!selected) return set;
    set.add(selected.id);
    for (const r of graph.incoming.get(selected.id) ?? []) set.add(r.from);
    for (const r of graph.outgoing.get(selected.id) ?? []) set.add(r.to);
    return set;
  }, [selected, graph]);

  const selectedIn = useMemo(() => {
    if (!selected) return [];
    const seen = new Set<string>();
    return (graph.incoming.get(selected.id) ?? [])
      .map(r => ({ rel: r, node: graph.nodeById.get(r.from) }))
      .filter((x): x is { rel: { from: string; to: string; kind: "확정·근거" | "대체함" | "교차 참조" | "구현 연결"; label: string }; node: DocNode } =>
        Boolean(x.node) && !seen.has(x.node!.id) && Boolean(seen.add(x.node!.id)));
  }, [selected, graph]);

  const selectedOut = useMemo(() => {
    if (!selected) return [];
    const seen = new Set<string>();
    return (graph.outgoing.get(selected.id) ?? [])
      .map(r => ({ rel: r, node: graph.nodeById.get(r.to) }))
      .filter((x): x is { rel: { from: string; to: string; kind: "확정·근거" | "대체함" | "교차 참조" | "구현 연결"; label: string }; node: DocNode } =>
        Boolean(x.node) && !seen.has(x.node!.id) && Boolean(seen.add(x.node!.id)));
  }, [selected, graph]);

  const selectedLint = useMemo(
    () => selected ? graph.lint.filter(l => l.sourceId === selected.id || l.targetId === selected.id) : [],
    [selected, graph.lint],
  );

  const warnCount = graph.lint.filter(l => l.severity === "warn").length;
  const currentArtifact = artifacts.find(a => a.name === activeArtifact) ?? artifacts[0];

  function buildChatTarget(node: DocNode): ChatTarget {
    const rawDoc = docs.find(d => d.id === node.id);
    const inSummary = selectedIn.slice(0, 8).map(x => `- ${x.rel.kind}: ${x.node.title}`).join("\n");
    const outSummary = selectedOut.slice(0, 8).map(x => `- ${x.rel.kind}: ${x.node.title}`).join("\n");
    const excerpt = [
      `[문서 위계] ${node.tier}층 (${node.path})`,
      inSummary ? `[상위 근거·역링크]\n${inSummary}` : "",
      outSummary ? `[하위 연결 문서]\n${outSummary}` : "",
      rawDoc ? `[문서 앞부분]\n${rawDoc.body.slice(0, 2200)}` : node.summary,
    ].filter(Boolean).join("\n\n");
    return {
      key: `ontology:${node.id}`,
      title: `문서 체계도 · ${node.title}`,
      docPath: node.path,
      sectionTitle: node.title,
      excerpt,
    };
  }

  return <>
    <div className="dv-head">
      <div>
        <h1>문서 체계도 <sup>{graph.stats.totalDocs}</sup></h1>
        <p>정본 위계(1층 결정 → 4층 구현)와 문서 간 연결, 정합성 점검(Lint), 와이어프레임을 한 화면에서 확인합니다.</p>
      </div>
      <div className="dv-onto-kpis">
        <span><b>{graph.stats.acceptedDecisions}</b>확정 결정</span>
        <span><b>{graph.stats.totalTables}</b>표</span>
        <span><b>{graph.stats.totalRelations}</b>연결</span>
        <span className={warnCount > 0 ? "is-warn" : "is-ok"}><b>{graph.lint.length}</b>점검 항목</span>
      </div>
    </div>

    <div className="dv-onto-tabs" role="tablist" aria-label="문서 체계도 보기 전환">
      <button type="button" role="tab" aria-selected={tab === "map"} onClick={() => setTab("map")}>
        <IconHierarchy3 size={15} />위계 · 관계 지도
      </button>
      <button type="button" role="tab" aria-selected={tab === "lint"} onClick={() => setTab("lint")}>
        <IconShieldCheck size={15} />정합성 점검 (Lint)
        <b className={warnCount > 0 ? "is-warn" : ""}>{graph.lint.length}</b>
      </button>
      <button type="button" role="tab" aria-selected={tab === "wireframes"} onClick={() => setTab("wireframes")}>
        <IconLayoutBoard size={15} />와이어프레임 · 시각 자료
        <b>{artifacts.length}</b>
      </button>
    </div>

    {tab === "map" && <div className="dv-onto-layout">
      <div className="dv-onto-tiers">
        {DOC_TIERS.map(tier => {
          const tierNodes = graph.nodes.filter(n => n.tier === tier.tier);
          return <section key={tier.tier} className={"dv-tier-band role-" + tier.role}>
            <header className="dv-tier-head">
              <div>
                <strong>{tier.label}</strong>
                <small>{tier.description}</small>
              </div>
              <em className="dv-tier-rule">{tier.rule}</em>
            </header>

            {tier.tier === 1 ? <div className="dv-tier-decs">
              <div className="dv-tier-dec-bar">
                <span>확정 {graph.stats.acceptedDecisions}건 · 대체됨 {graph.stats.supersededDecisions}건 (클릭하면 연결된 하위 문서를 강조합니다)</span>
                <input
                  type="search"
                  value={decQuery}
                  onChange={e => setDecQuery(e.target.value)}
                  placeholder="결정 번호·제목 필터…"
                  aria-label="결정 필터"
                />
              </div>
              <div className="dv-tier-dec-pills">
                {visibleDecisions.map(d => {
                  const isSel = selected?.id === d.id;
                  const isRel = relatedSet.has(d.id);
                  return <button
                    key={d.id}
                    type="button"
                    className={"dv-dec-pill" + (isSel ? " is-selected" : "") + (!isRel ? " is-dimmed" : "") + (d.status === "superseded" ? " is-old" : "")}
                    onClick={() => setSelectedId(d.id)}
                    title={d.title}
                  >
                    <strong>{d.id}</strong>
                    <span>{d.title.replace(/^DEC-\d+\s*·\s*/, "")}</span>
                  </button>;
                })}
              </div>
            </div> : <div className="dv-tier-cards">
              {tierNodes.map(n => {
                const isSel = selected?.id === n.id;
                const isRel = relatedSet.has(n.id);
                const incCnt = (graph.incoming.get(n.id) ?? []).length;
                const outCnt = (graph.outgoing.get(n.id) ?? []).length;
                return <button
                  key={n.id}
                  type="button"
                  className={"dv-onto-card role-" + n.role + (isSel ? " is-selected" : "") + (!isRel ? " is-dimmed" : "")}
                  onClick={() => setSelectedId(n.id)}
                >
                  <div className="dv-onto-card-top">
                    <strong>{n.title}</strong>
                    {n.date && <small>{n.date}</small>}
                  </div>
                  <p>{n.summary}</p>
                  <div className="dv-onto-card-meta">
                    <span>절 {n.sectionCount}</span>
                    {n.tableCount > 0 && <span><IconTable size={12} />표 {n.tableCount}</span>}
                    <span>근거 {incCnt} · 연결 {outCnt}</span>
                  </div>
                </button>;
              })}
            </div>}
          </section>;
        })}
      </div>

      {selected && <aside className="dv-onto-inspect">
        <div className="dv-onto-inspect-head">
          <div>
            <span className={"dv-role-tag role-" + selected.role}>{selected.tier}층 정본</span>
            <h2>{selected.title}</h2>
            <code className="dv-mono">{selected.path}</code>
          </div>
          <div className="dv-onto-inspect-actions">
            <a className="dv-onto-open" href={selected.href}>원문 열기<IconArrowUpRight size={14} /></a>
            <ChatTrigger target={buildChatTarget(selected)} counts={counts} onOpen={onChat} label="AI 대화" compact />
          </div>
        </div>

        <p className="dv-onto-inspect-rule">
          <strong>충돌 판정 기준:</strong> {DOC_TIERS.find(t => t.tier === selected.tier)?.rule}
        </p>

        {selectedLint.length > 0 && <div className="dv-onto-block">
          <h3><IconAlertTriangle size={14} />점검 알림 ({selectedLint.length})</h3>
          <div className="dv-onto-lint-mini">
            {selectedLint.map(l => <a key={l.id} href={l.href} className={"sev-" + l.severity}>{l.message}</a>)}
          </div>
        </div>}

        <div className="dv-onto-block">
          <h3><IconArrowDownRight size={14} />상위 근거 · 역링크 ({selectedIn.length})</h3>
          {selectedIn.length === 0
            ? <p className="dv-onto-empty">연결된 상위 근거가 없습니다.</p>
            : <div className="dv-onto-rel-list">
                {selectedIn.slice(0, 14).map(({ rel, node }) => <button key={node.id} type="button" onClick={() => setSelectedId(node.id)}>
                  <em className={"role-" + node.role}>{rel.kind}</em>
                  <span>{node.title}</span>
                </button>)}
                {selectedIn.length > 14 && <small>외 {selectedIn.length - 14}건 더 연결됨</small>}
              </div>}
        </div>

        <div className="dv-onto-block">
          <h3><IconArrowUpRight size={14} />하위 영향 · 참조 문서 ({selectedOut.length})</h3>
          {selectedOut.length === 0
            ? <p className="dv-onto-empty">연결된 하위 문서가 없습니다.</p>
            : <div className="dv-onto-rel-list">
                {selectedOut.slice(0, 14).map(({ rel, node }) => <button key={node.id} type="button" onClick={() => setSelectedId(node.id)}>
                  <em className={"role-" + node.role}>{rel.kind}</em>
                  <span>{node.title}</span>
                </button>)}
                {selectedOut.length > 14 && <small>외 {selectedOut.length - 14}건 더 연결됨</small>}
              </div>}
        </div>
      </aside>}
    </div>}

    {tab === "lint" && <div className="dv-lint-view">
      {graph.lint.length === 0
        ? <div className="dv-lint-ok"><IconCheck size={20} />모든 정본 문서와 결정 기록의 링크·인용 정합성이 깨끗합니다.</div>
        : graph.lint.map(item => <article key={item.id} className={"dv-lint-card sev-" + item.severity}>
            <div className="dv-lint-body">
              <div className="dv-lint-meta">
                <em>{item.kind === "uncited-decision" ? "미인용 결정" : item.kind === "superseded-citation" ? "대체된 결정 재인용" : "깨진 절 링크"}</em>
                <strong>{item.sourceTitle}</strong>
              </div>
              <p>{item.message}</p>
            </div>
            <div className="dv-lint-actions">
              <a href={item.href}>문서 보기<IconArrowUpRight size={14} /></a>
              <ChatTrigger target={{
                key: `lint:${item.id}`,
                title: `정합성 점검 · ${item.sourceTitle}`,
                docPath: graph.nodeById.get(item.sourceId)?.path ?? "",
                sectionTitle: item.sourceTitle,
                excerpt: `[정합성 점검 항목]\n${item.message}\n\n이 문제를 어떻게 해소하면 좋을지(정본 반영 또는 정리 방안) 검토해 주세요.`,
              }} counts={counts} onOpen={onChat} label="AI 대화" compact />
            </div>
          </article>)}
    </div>}

    {tab === "wireframes" && <div className="dv-wf-gallery">
      <div className="dv-wf-sidebar">
        <div className="dv-wf-sec">
          <h3>실시간 인터랙티브 시안 (eekoo)</h3>
          <a href="/preview" target="_blank" rel="noreferrer">클라이언트 시안 (/preview)<IconExternalLink size={14} /></a>
          <a href="/preview/design" target="_blank" rel="noreferrer">공용 디자인 토큰 (/preview/design)<IconExternalLink size={14} /></a>
          <a href="/admin/?preview=overview" target="_blank" rel="noreferrer">운영 Admin 시안 (/admin/)<IconExternalLink size={14} /></a>
        </div>
        <div className="dv-wf-sec">
          <h3>zm-docs HTML 와이어프레임 · 보고서 ({artifacts.length})</h3>
          {artifacts.map(a => <button
            key={a.name}
            type="button"
            className={currentArtifact?.name === a.name ? "is-active" : ""}
            onClick={() => setActiveArtifact(a.name)}
          >
            <em className={a.kind === "wireframe" ? "is-wf" : ""}>{a.kind === "wireframe" ? "와이어프레임" : "시각 보고서"}</em>
            <strong>{a.title}</strong>
            <small>{a.name}</small>
          </button>)}
        </div>
      </div>

      <div className="dv-wf-stage">
        {currentArtifact && <div className="dv-wf-embed">
          <div className="dv-wf-embed-head">
            <div>
              <strong>{currentArtifact.title}</strong>
              <code>zm-docs / {currentArtifact.path}</code>
            </div>
            <a href={currentArtifact.href} target="_blank" rel="noreferrer">새 창으로 열기<IconExternalLink size={14} /></a>
          </div>
          <iframe src={currentArtifact.href} title={currentArtifact.title} />
        </div>}
        <div className="dv-wf-demo">
          <h3>Markdown 내장 와이어프레임 미리보기 (` ```wireframe `)</h3>
          <WireframeBlock code={SAMPLE_WIREFRAME} />
        </div>
      </div>
    </div>}
  </>;
}
