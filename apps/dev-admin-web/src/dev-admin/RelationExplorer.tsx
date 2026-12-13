import { useMemo } from "react";
import { IconArrowRight, IconArrowUpRight, IconChevronLeft, IconChevronRight } from "@tabler/icons-react";
import { ChatTrigger, type ChatTarget, type ChatSummary } from "./ChatDrawer";
import { RelationCanvas, type Scene } from "./RelationCanvas";
import { affected, type OntologyGraph, type DocRelation } from "./ontology";
import { keyFromHash, type Source } from "./model";

type Props = {
  graph: OntologyGraph;
  docs: Source[];
  route: string;
  counts?: ChatSummary;
  onChat: (t: ChatTarget) => void;
};
const pageSize = 4;
const shortTitle = (id: string, title: string) =>
  id.startsWith("DEC-") ? id : id.startsWith("update-") ? id.slice(-5) + " 기록" : title;
export function relationHref(id: string) {
  return "#ontology/business/" + encodeURIComponent(id);
}
export function docGraphHref(id: string) {
  return "#ontology/docs/" + encodeURIComponent(id);
}

export function relationContext(graph: OntologyGraph, docs: Source[], route: string) {
  const [, mode, raw = "", page] = route.split("/");
  if (mode === "lint" || mode === "wireframes") return;
  const id = keyFromHash(raw);
  const business = mode !== "docs" && mode !== "impact";
  const impact = mode === "impact";
  const focus = business
    ? (graph.concepts.get(id) ??
      [...graph.concepts.values()].find((c) => c.domain.id === 2) ??
      graph.concepts.values().next().value)
    : undefined;
  const doc = business
    ? undefined
    : (graph.nodeById.get(id) ?? graph.nodeById.get("DEC-0302") ?? graph.nodes[0]);
  if (!focus && !doc) return;
  const key = (focus ?? doc)!.id;
  const name = (focus ?? doc)!.title;
  const review = affected(graph, key);
  const related = graph.links.filter((r) => r.from === key || r.to === key);
  const out = graph.outgoing.get(key) ?? [],
    inc = graph.incoming.get(key) ?? [];
  const refs = impact
    ? review.documents
    : [...out, ...inc].sort(
        (a, b) =>
          Number(a.archived) - Number(b.archived) || Number(b.kind === "대체") - Number(a.kind === "대체"),
      );
  const connections = business ? related : refs;
  const others = [...new Set(connections.map((r) => (r.from === key ? r.to : r.from)))];
  const pages = Math.max(1, Math.ceil(others.length / pageSize));
  const current = Math.min(pages - 1, Math.max(0, Math.floor(Number(page) || 0)));
  const subset = others.slice(current * pageSize, (current + 1) * pageSize);
  const getName = (v: string) =>
    business ? graph.concepts.get(v)!.title : shortTitle(v, graph.nodeById.get(v)!.title);
  const vertex = (id: string) => ({ id, name: getName(id) });
  const scene: Scene = { center: vertex(key), neighbors: subset.map(vertex), lines: [] };
  const visible = [key, ...subset];
  const drawn = new Map<string, Scene["lines"][number]>();
  for (const r of business ? graph.links : refs) {
    const i = visible.indexOf(r.from),
      j = visible.indexOf(r.to);
    if (i < 0 || j < 0) continue;
    // Reserve the middle for the selected concept. A diagonal between opposite corners crosses it.
    if (i && j && (subset.length !== 4 || i + j === 5)) continue;
    const pair = [i, j].sort().join("/");
    const existing = drawn.get(pair);
    if (existing) {
      if (
        !business &&
        existing.from === r.to &&
        existing.label === "인용됨" &&
        "archived" in r &&
        !r.archived
      ) {
        existing.label = "상호 인용";
        existing.both = true;
      }
      continue;
    }
    const line =
      "state" in r ? r : { ...r, label: r.kind === "대체" ? "대체됨" : r.archived ? "이력 참조" : "인용됨" };
    drawn.set(pair, line);
    scene.lines.push(line);
  }
  const source = docs.find((d) => d.id === (business ? "architecture" : key));
  const evidence = business ? related.flatMap((l) => l.evidence) : [];
  const linked = [...new Set(evidence.map((e) => e.docId))];
  const trail = business
    ? related.map((r) =>
        [
          getName(r.from),
          r.label,
          getName(r.to),
          r.state,
          r.note,
          r.evidence.map((e) => e.title + " (" + e.docId + ", " + decodeURI(e.href) + ")").join(", "),
        ].join(" · "),
      )
    : [...refs]
        .sort(
          (a, b) =>
            Number(subset.includes(b.from) || subset.includes(b.to)) -
            Number(subset.includes(a.from) || subset.includes(a.to)),
        )
        .map((r) => [r.from, r.kind, r.to, r.label, r.archived ? "과거" : "", r.href].join(" "));
  const snippet = source?.body.split("## 전환 전 앱 플랫폼 명세")[0]?.slice(0, 1600);
  const chat: ChatTarget = {
    key: "relations:" + (business ? "concept" : impact ? "impact" : "docs") + ":" + key,
    title: (impact ? "변경 영향 · " : "관계 검토 · ") + getName(key),
    docPath: source?.path ?? "",
    sectionTitle: business ? "업무 데이터의 연결" : name,
    excerpt: [
      "인용은 검토할 후보입니다. 후보·미결은 승인된 정책으로 간주하지 마세요. 원문에서 적용 범위를 확인하세요.",
      ...(business
        ? [
            focus!.domain.description,
            ...linked.map((v) => docs.find((d) => d.id === v)?.path),
            ...focus!.api.map((e) => e.title),
          ]
        : [snippet, ...review.links.map((l) => l.state + " · " + l.note)]),
      ...trail,
    ]
      .join("\n")
      .slice(0, 7900),
  };
  return {
    business,
    impact,
    key,
    focus,
    doc,
    name,
    related,
    review,
    refs,
    scene,
    pages,
    current,
    others,
    subset,
    chat,
  };
}

export function RelationExplorer({ graph, docs, route, counts = {}, onChat }: Props) {
  const state = useMemo(() => relationContext(graph, docs, route), [graph, docs, route]);
  if (!state)
    return (
      <div className="dv-empty">
        연결할 항목이 없습니다. <a href="#architecture">설계 원문</a>과 <a href="#ontology/lint">정합성 점검</a>
        을 확인하세요.
      </div>
    );
  const {
    business,
    impact,
    key,
    focus,
    doc,
    name,
    related,
    review,
    refs,
    scene,
    pages,
    current,
    others,
    subset,
    chat,
  } = state;
  const base = business ? relationHref(key) : impact ? "#ontology/impact/" + key : docGraphHref(key);
  const go = (v: string) => {
    location.hash = business ? relationHref(v) : impact ? "#ontology/impact/" + v : docGraphHref(v);
  };
  const find = (id: string) => graph.nodeById.get(id)!;
  const label = (r: DocRelation) =>
    r.kind === "대체" ? (r.to === key ? "이전 결정" : "후속 결정") : r.to === key ? "참고한 문서" : "인용한 곳";
  const items = business ? [...graph.concepts.values()].sort((a, b) => a.domain.id - b.domain.id) : graph.nodes;
  const fallback = graph.nodeById.get("architecture");
  const pending = related.filter((l) => l.state === "미결");
  const currentRows = related.filter((l) => subset.includes(l.from) || subset.includes(l.to));
  return (
    <>
      <div className="rel-toolbar">
        <label>
          {business ? "업무 개념" : "기준 문서"}
          <select value={key} onChange={(e) => go(e.target.value)}>
            {items.map((v) => (
              <option key={v.id} value={v.id}>
                {"domain" in v
                  ? v.title + (v.title === v.domain.name ? "" : " · " + v.domain.name)
                  : (v.id.startsWith("DEC-") ? v.id + " · " : "") + v.title}
              </option>
            ))}
          </select>
        </label>
        {business && (
          <a href={graph.href}>
            관계 표 원문 <IconArrowUpRight size={15} />
          </a>
        )}
        {doc && (
          <a href={doc.href}>
            원문 열기 <IconArrowUpRight size={15} />
          </a>
        )}
      </div>
      <div className="rel-layout">
        <section className="rel-plot" aria-label="연결된 항목 탐색">
          <div className="rel-key">
            {business ? (
              <>
                <span>확정</span>
                <span>후보</span>
                <span>미결</span>
              </>
            ) : (
              <span>{impact ? "선택한 문서를 인용하는 곳" : "근거에서 인용한 곳으로 표시"}</span>
            )}
          </div>
          {others.length ? (
            <RelationCanvas scene={scene} go={go} />
          ) : (
            <div className="dv-empty">직접 연결된 문서가 없습니다.</div>
          )}
          <div className="rel-step">
            <span>주변 항목을 누르면 중심이 바뀝니다.</span>
            {pages > 1 && (
              <div>
                <button
                  aria-label="앞 연결 보기"
                  disabled={!current}
                  onClick={() => (location.hash = base + "/" + (current - 1))}
                >
                  <IconChevronLeft size={18} />
                </button>
                {current * pageSize + 1}–{Math.min(others.length, (current + 1) * pageSize)} / {others.length}
                <button
                  aria-label="다음 연결 보기"
                  disabled={current + 1 === pages}
                  onClick={() => (location.hash = base + "/" + (current + 1))}
                >
                  <IconChevronRight size={18} />
                </button>
              </div>
            )}
          </div>
        </section>
        <aside className="rel-side" aria-label="선택한 항목과 근거">
          <div className="rel-cap">
            {focus ? (
              <a href={"#domains/" + focus.domain.id}>
                D-{String(focus.domain.id).padStart(2, "0")} · {focus.domain.name}
              </a>
            ) : (
              <span>
                {key} {doc?.status === "superseded" ? "· 대체됨" : ""}
              </span>
            )}
            <ChatTrigger target={chat} counts={counts} onOpen={onChat} label="AI 대화" compact />
          </div>
          <h2 aria-live="polite">{name}</h2>
          {focus && (
            <>
              {pending.length > 0 ? (
                <div className="rel-question">
                  <strong>결정할 질문</strong>
                  {pending.map((r) => (
                    <p key={r.note}>{r.note}</p>
                  ))}
                </div>
              ) : (
                <p>{related[0]?.note}</p>
              )}
              <h3>연결과 근거</h3>
              {currentRows.map((r) => {
                const other = graph.concepts.get(r.from === key ? r.to : r.from)!;
                return (
                  <div className="rel-item" key={r.from + r.to + r.label}>
                    <a href={relationHref(other.id)}>
                      <em data-kind={r.state}>{r.state}</em>
                      {other.title}
                      <IconArrowRight size={15} />
                    </a>
                    {r.state !== "미결" && (pending.length > 0 || r !== related[0]) && <p>{r.note}</p>}
                    <div className="rel-sources">
                      {r.evidence.map((e) => (
                        <a key={e.href + e.title} href={e.href}>
                          {e.title}
                          <IconArrowUpRight size={13} />
                        </a>
                      ))}
                    </div>
                  </div>
                );
              })}
              {focus.api.length > 0 && (
                <>
                  <h3>구현 명세</h3>
                  {focus.api.map((e) => (
                    <a className="rel-api" key={e.href} href={e.href}>
                      {e.title}
                    </a>
                  ))}
                </>
              )}
              {fallback && (
                <a className="rel-more" href={docGraphHref("architecture")}>
                  설계 문서의 연결 보기 <IconArrowRight size={16} />
                </a>
              )}
            </>
          )}
          {doc && (
            <>
              <p>
                {impact
                  ? "선택한 문서를 직접 인용한 곳과 이 문서가 근거인 업무를 보여 줍니다. 실제 변경이 필요한지는 원문을 대조하세요."
                  : "연결은 문서에 적힌 인용과 대체 기록을 따릅니다. 문서의 우선순위를 뜻하지 않습니다."}
              </p>
              <a className="rel-more" href={impact ? docGraphHref(key) : "#ontology/impact/" + key}>
                {impact ? "모든 인용 보기" : "변경 영향 확인"} <IconArrowRight size={16} />
              </a>
              {review.links.length > 0 && (
                <details open={impact}>
                  <summary>관련 업무 {review.links.length}건</summary>
                  {review.links.map((l) => (
                    <a className="rel-more" key={l.from + l.to + l.label} href={relationHref(l.from)}>
                      {graph.concepts.get(l.from)?.title} · {l.label} · {graph.concepts.get(l.to)?.title}
                    </a>
                  ))}
                </details>
              )}
              {refs
                .filter((r) => subset.includes(r.from) || subset.includes(r.to))
                .map((r) => {
                  const other = find(r.from === key ? r.to : r.from);
                  return (
                    <div className="rel-item" key={r.from + "|" + r.to}>
                      <a href={impact ? "#ontology/impact/" + other.id : docGraphHref(other.id)}>
                        <em>
                          {r.archived ? "이력 · " : ""}
                          {label(r)}
                        </em>
                        {other.id.startsWith("DEC-") ? other.id : ""} <IconArrowRight size={15} />
                      </a>
                      <p>{other.title}</p>
                      <div className="rel-sources">
                        <a href={r.href}>
                          {r.label}
                          <IconArrowUpRight size={13} />
                        </a>
                      </div>
                    </div>
                  );
                })}
            </>
          )}
        </aside>
      </div>
    </>
  );
}
