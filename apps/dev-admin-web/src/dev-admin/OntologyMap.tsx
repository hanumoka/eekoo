import { useState } from "react";
import {
  IconArrowDownRight,
  IconArrowUpRight,
  IconCheck,
  IconExternalLink,
  IconLink,
} from "@tabler/icons-react";
import { RelationExplorer, docGraphHref } from "./RelationExplorer";
import { ChatTrigger, type ChatSummary, type ChatTarget } from "./ChatDrawer";
import type { HtmlArtifact, Source } from "./model";
import type { DocRelation, OntologyGraph } from "./ontology";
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

export function BacklinksBar({ docId, graph }: { docId: string; graph: OntologyGraph }) {
  const ordered = (rows: DocRelation[] = []) =>
    [...rows].sort(
      (a, b) =>
        Number(a.archived) - Number(b.archived) || Number(b.kind === "대체") - Number(a.kind === "대체"),
    );
  const incomingNodes = ordered(graph.incoming.get(docId)).map((rel) => ({
    rel,
    node: graph.nodeById.get(rel.from)!,
  }));
  const outgoingNodes = ordered(graph.outgoing.get(docId)).map((rel) => ({
    rel,
    node: graph.nodeById.get(rel.to)!,
  }));
  if (!incomingNodes.length && !outgoingNodes.length) return null;
  return (
    <section className="dv-backlinks" aria-label="연결된 문서와 역링크">
      <div className="dv-backlinks-head">
        <IconLink size={14} />
        <strong>연결된 문서 · 역링크</strong>
        <small>
          참고한 문서 {incomingNodes.length} · 인용한 곳 {outgoingNodes.length}
        </small>
        <a href={docGraphHref(docId)} className="dv-backlinks-map">
          관계 탐색
          <IconArrowUpRight size={13} />
        </a>
      </div>
      <details>
        <summary>인용과 대체 기록 펼쳐 보기</summary>
        <div className="dv-backlinks-cols">
          {incomingNodes.length > 0 && (
            <div className="dv-backlinks-group">
              <span>
                <IconArrowDownRight size={13} />이 문서에서 참고한 자료
              </span>
              <div>
                {incomingNodes.map(({ rel, node }) => (
                  <a key={node.id} href={node.href} title={rel.label}>
                    <em>{rel.archived ? "이력" : rel.kind}</em>
                    {node.id.startsWith("DEC-") ? node.id : node.title}
                  </a>
                ))}
              </div>
            </div>
          )}
          {outgoingNodes.length > 0 && (
            <div className="dv-backlinks-group">
              <span>
                <IconArrowUpRight size={13} />이 문서를 인용한 곳
              </span>
              <div>
                {outgoingNodes.map(({ rel, node }) => (
                  <a key={node.id} href={rel.href} title={rel.label}>
                    <em>{rel.archived ? "이력" : rel.kind}</em>
                    {node.id.startsWith("DEC-") ? node.id : node.title}
                  </a>
                ))}
              </div>
            </div>
          )}
        </div>
      </details>
    </section>
  );
}

export function OntologyMap({
  graph,
  docs,
  artifacts = [],
  counts = {},
  onChat,
  route,
}: {
  graph: OntologyGraph;
  docs: Source[];
  artifacts?: HtmlArtifact[];
  counts?: ChatSummary;
  onChat: (t: ChatTarget) => void;
  route: string;
}) {
  const [activeArtifact, setActiveArtifact] = useState("");
  const currentArtifact =
    artifacts.find((a) => a.name === activeArtifact) ??
    artifacts.find((a) => a.kind === "wireframe") ??
    artifacts[0];
  const [, mode, id] = route.split("/");
  const tab = mode || "business";
  const docId = (tab === "docs" || tab === "impact") && id ? id : "DEC-0302";
  const tabs = [
    ["business", "업무 관계"],
    ["docs", "문서 연결"],
    ["impact", "변경 영향"],
    ["lint", "정합성 점검"],
    ["wireframes", "시각 자료"],
  ] as const;
  return (
    <section className="rel-root">
      <div className="dv-head">
        <div>
          <h1>관계 탐색</h1>
        </div>
      </div>
      <nav className="dv-tabs" aria-label="관계 탐색 방식">
        {tabs.map(([v, label]) => (
          <a
            key={v}
            aria-current={v === tab ? "page" : undefined}
            href={"#ontology/" + v + (v === "docs" || v === "impact" ? "/" + docId : "")}
          >
            {label}
            {v === "lint" && graph.lint.length > 0 ? " " + graph.lint.length : ""}
          </a>
        ))}
      </nav>
      {tab !== "lint" && tab !== "wireframes" && (
        <RelationExplorer graph={graph} docs={docs} route={route} counts={counts} onChat={onChat} />
      )}
      {tab === "lint" && (
        <div className="dv-lint-view">
          {graph.lint.length === 0 ? (
            <div className="dv-lint-ok">
              <IconCheck size={20} />
              읽어 온 문서에서 미인용 결정, 현재 본문의 대체된 결정 인용, 잘못된 절 링크와 업무 관계 오류를
              발견하지 못했습니다.
            </div>
          ) : (
            graph.lint.map((item) => (
              <article key={item.id} className="dv-lint-card sev-warn">
                <div className="dv-lint-body">
                  <div className="dv-lint-meta">
                    <em>
                      {item.kind === "relation"
                        ? "업무 연결"
                        : item.kind === "uncited-decision"
                          ? "미인용 결정"
                          : item.kind === "superseded-citation"
                            ? "대체된 결정 재인용"
                            : "깨진 절 링크"}
                    </em>
                    <strong>{item.sourceTitle}</strong>
                  </div>
                  <p>{item.message}</p>
                </div>
                <div className="dv-lint-actions">
                  <a href={item.href}>
                    문서 보기
                    <IconArrowUpRight size={14} />
                  </a>
                  <ChatTrigger
                    target={{
                      key: ("lint:" + item.id).slice(0, 160),
                      title: `정합성 점검 · ${item.sourceTitle}`,
                      docPath: graph.nodeById.get(item.sourceId)?.path ?? "",
                      sectionTitle: item.sourceTitle,
                      excerpt: `[정합성 점검 항목]\n${item.message}\n\n이 문제를 어떻게 해소하면 좋을지(정본 반영 또는 정리 방안) 검토해 주세요.`,
                    }}
                    counts={counts}
                    onOpen={onChat}
                    label="AI 대화"
                    compact
                  />
                </div>
              </article>
            ))
          )}
        </div>
      )}

      {tab === "wireframes" && (
        <div className="dv-wf-gallery">
          <div className="dv-wf-sidebar">
            <div className="dv-wf-sec">
              <h3>실시간 인터랙티브 시안 (eekoo)</h3>
              <a href="/preview" target="_blank" rel="noreferrer">
                클라이언트 시안 (/preview)
                <IconExternalLink size={14} />
              </a>
              <a href="/preview/design" target="_blank" rel="noreferrer">
                공용 디자인 토큰 (/preview/design)
                <IconExternalLink size={14} />
              </a>
              <a href="/admin/?preview=overview" target="_blank" rel="noreferrer">
                운영 Admin 시안 (/admin/)
                <IconExternalLink size={14} />
              </a>
            </div>
            <div className="dv-wf-sec">
              <h3>zm-docs HTML 와이어프레임 · 보고서 ({artifacts.length})</h3>
              {artifacts.map((a) => (
                <button
                  key={a.name}
                  type="button"
                  className={currentArtifact?.name === a.name ? "is-active" : ""}
                  onClick={() => setActiveArtifact(a.name)}
                >
                  <em className={a.kind === "wireframe" ? "is-wf" : ""}>
                    {a.kind === "wireframe" ? "와이어프레임" : "시각 보고서"}
                  </em>
                  <strong>{a.title}</strong>
                  <small>{a.name}</small>
                </button>
              ))}
            </div>
          </div>

          <div className="dv-wf-stage">
            {currentArtifact && (
              <div className="dv-wf-embed">
                <div className="dv-wf-embed-head">
                  <div>
                    <strong>{currentArtifact.title}</strong>
                    <code>zm-docs / {currentArtifact.path}</code>
                  </div>
                  <a href={currentArtifact.href} target="_blank" rel="noreferrer">
                    새 창으로 열기
                    <IconExternalLink size={14} />
                  </a>
                </div>
                <iframe src={currentArtifact.href} title={currentArtifact.title} />
              </div>
            )}
            <div className="dv-wf-demo">
              <h3>Markdown 내장 와이어프레임 미리보기 (` ```wireframe `)</h3>
              <WireframeBlock code={SAMPLE_WIREFRAME} />
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
