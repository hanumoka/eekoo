import { isValidElement, useState, type ReactNode } from "react";
import Markdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import { IconArrowRight, IconChevronRight, IconCopy, IconFileText, IconSearch } from "@tabler/icons-react";
import { archiveStart as boundaryOf, endpoints, match, sections, sectionIndex, type Source } from "./model";
import { ChatTrigger, type ChatSummary, type ChatTarget } from "./ChatDrawer";
import { BacklinksBar } from "./OntologyMap";
import { resolveLink, extractRelatedDecisions, type OntologyGraph } from "./ontology";
import { MermaidBlock, RichTable, WireframeBlock } from "./RichBlocks";

const status: Record<string, string> = {
  accepted: "확정", proposed: "제안", superseded: "대체됨", rejected: "기각", deprecated: "종료",
};
const links: Record<string, string> = {
  "requirements.md": "requirements", "policies.md": "policies", "architecture.md": "architecture", "contracts.md": "contracts",
};

export function Reader({ body, docs = [], source, components }: {
  body: string; docs?: Source[]; source?: Source; components?: Pick<Components, "td" | "table">;
}) {
  function link(href: string | undefined, children: ReactNode) {
    if (!href) return children;
    if (/^https:\/\//.test(href)) return <a href={href} target="_blank" rel="noreferrer">{children}</a>;
    const resolved = source && resolveLink(source,href,docs);
    if (resolved && resolved.index !== -1) return <a href={resolved.href}>{children}</a>;
    const decision = href.match(/DEC-\d+/)?.[0];
    if (decision && docs.some(d => d.id === decision)) return <a href={"#history/" + decision}>{children}</a>;
    const [path, section] = href.split("#");
    const id = path ? links[path.split("/").pop() ?? ""] : source?.id;
    const doc = docs.find(d => d.id === id);
    if (!doc) return <span title={href}>{children}</span>;
    const index = section ? sectionIndex(doc.body, section) : 0;
    if (index < 0) return <span title={href}>{children}</span>;
    return <a href={"#" + id + "/" + index}>{children}</a>;
  }
  return <div className="dv-md"><Markdown remarkPlugins={[remarkGfm]} skipHtml components={{
    a: ({ href, children }) => link(href, children),
    img: ({ alt }) => <span>{alt}</span>,
    table: ({ children }) => <RichTable>{children}</RichTable>,
    pre: ({ children }) => {
      if (isValidElement<{ className?: string; children?: ReactNode }>(children)) {
        const cls = children.props.className ?? "";
        const raw = String(children.props.children ?? "").replace(/\n$/, "");
        if (/\blanguage-mermaid\b/.test(cls)) return <MermaidBlock code={raw} />;
        if (/\blanguage-wireframe\b/.test(cls)) return <WireframeBlock code={raw} />;
      }
      return <details><summary>원문 코드 보기</summary><pre>{children}</pre></details>;
    },
    ...components,
  }}>{body}</Markdown></div>;
}

export function SourceLine({ source, suffix }: { source: Source; suffix?: string }) {
  return <div className="dv-path"><IconFileText size={15} />
    <span>{source.id === "api" ? "eekoo" : "zm-docs"} / {source.path}{suffix}</span>
    {source.date && <time>{source.date}</time>}
  </div>;
}
function Filter({ value, onChange, label }: { value: string; onChange: (value: string) => void; label: string }) {
  return <label className="dv-filter"><IconSearch size={17} />
    <input aria-label={label} type="search" placeholder={label} value={value} onChange={e => onChange(e.target.value)} />
  </label>;
}
function Empty() { return <p className="dv-empty">일치하는 항목이 없습니다.</p>; }

export function Documents({ source, docs, selected, archiveStart, graph, counts = {}, onChat = () => {} }: {
  source: Source; docs: Source[]; selected: number; archiveStart?: number; graph?: OntologyGraph; counts?: ChatSummary; onChat?: (t: ChatTarget) => void;
}) {
  const [filter, setFilter] = useState("");
  const entries = sections(source.body).map((s, i) => ({ ...s, i }));
  const visible = entries.slice(archiveStart ?? 0).filter(s => match(s.title + " " + s.text, filter));
  const focused = visible.find(s => s.i === selected) ?? visible[0];
  const archive = archiveStart ?? boundaryOf(source);
  const notes: Record<string, string> = {
    requirements: "서비스의 목적과 이용자별 경험을 확인합니다.",
    policies: "회원, 스튜디오 담당자와 서비스 운영자의 권한과 적용 기준을 확인합니다.",
    contracts: "제품 기획 단계의 계약 초안입니다. 실제 요청과 응답은 API 명세에서 확인할 수 있습니다.",
    architecture: "구성 요소의 역할과 데이터가 필요한 순서를 정리한 설계 원문입니다.",
  };
  return <>
    {archiveStart === undefined && <div className="dv-head"><div><h1>{source.title} <sup>{entries.length}</sup></h1><p>{notes[source.id]}</p></div>
      {source.id === "architecture" && <a className="dv-btn" href="#system">구성도 보기<IconArrowRight size={16} /></a>}</div>}
    <div className="dv-split">
      <div className="dv-index">
        <Filter value={filter} onChange={setFilter} label="문서 안에서 검색" />
        <div className="dv-index-list">
          {visible.map(s => <a key={s.i} href={"#" + source.id + "/" + s.i} aria-current={focused === s ? "true" : undefined}>
            <small>{String(s.i + 1 - (archiveStart ?? 0)).padStart(2,"0")}</small>{archiveStart===undefined && s.i>=archive?"이전 · ":""}{s.title}
          </a>)}
        </div>
      </div>
      {focused ? <article className="dv-paper">
        {archive >= 0 && focused.i >= archive && <span className="dv-flag">이전 기획 참고 자료</span>}
        <div className="dv-paper-head">
          <h2>{focused.title}</h2>
          <ChatTrigger target={{
            key: `doc:${source.id}:${focused.title}`,
            title: `${source.title} · ${focused.title}`,
            docPath: source.path,
            sectionTitle: focused.title,
            excerpt: (() => {
              const rel = extractRelatedDecisions(focused.text, docs);
              const relNote = rel.length ? `\n\n[연결된 관련 결정]\n${rel.map(d => `- ${d.id} (${d.status ?? ""}): ${d.title}`).join("\n")}` : "";
              return `## ${focused.title}\n${focused.text}${relNote}`;
            })(),
          }} counts={counts} onOpen={onChat} label="AI 대화" />
        </div>
        <Reader body={focused.text} docs={docs} source={source} />
        {graph && <BacklinksBar docId={source.id} graph={graph} />}
        <SourceLine source={source} />
        {entries[focused.i + 1] && !filter && <a className="dv-next" href={"#" + source.id + "/" + (focused.i+1)}>
          다음 절 · {entries[focused.i + 1]?.title}<IconArrowRight size={16} /></a>}
      </article> : <Empty />}
    </div>
  </>;
}

export function Decisions({ docs, selected, graph, counts = {}, onChat = () => {} }: {
  docs: Source[]; selected: string; graph?: OntologyGraph; counts?: ChatSummary; onChat?: (t: ChatTarget) => void;
}) {
  const [filter, setFilter] = useState("");
  const entries = docs.filter(d => d.id.startsWith("DEC-"));
  const visible = entries.filter(s => match(s.id + " " + s.title + " " + s.body, filter));
  const focused = visible.find(s => s.id === selected) ?? visible[0];
  return <>
    <div className="dv-head"><div><h1>결정 기록 <sup>{entries.length}</sup></h1>
      <p>Eekoo에 관한 결정의 배경과 적용 범위를 번호순으로 확인합니다.</p></div></div>
    <div className="dv-split">
      <div className="dv-index">
        <Filter value={filter} onChange={setFilter} label="결정 번호 또는 내용" />
        <div className="dv-index-list">{visible.map(d => <a key={d.id} className="dv-record"
          href={"#history/" + d.id} aria-current={focused === d ? "true" : undefined}>
          <small>{d.id} · {d.date}</small>{d.title}</a>)}</div>
      </div>
      {focused ? <article className="dv-paper">
        <div className="dv-kicker">{focused.id} · {status[focused.status ?? ""] ?? focused.status}</div>
        <div className="dv-paper-head">
          <h2>{focused.title}</h2>
          <ChatTrigger target={{
            key: `dec:${focused.id}`,
            title: `${focused.id} · ${focused.title}`,
            docPath: focused.path,
            sectionTitle: focused.title,
            excerpt: focused.body,
          }} counts={counts} onOpen={onChat} label="AI 대화" />
        </div>
        <Reader body={focused.body.replace(/^# [^\n]*\n/, "")} docs={docs} source={focused} />
        {graph && <BacklinksBar docId={focused.id} graph={graph} />}
        <SourceLine source={focused} />
      </article> : <Empty />}
    </div>
  </>;
}

export function ApiBrowser({ source, selected }: { source: Source; selected: number }) {
  const [filter, setFilter] = useState("");
  const [group, setGroup] = useState("전체");
  const [method, setMethod] = useState("전체");
  const [copied, setCopied] = useState("");
  const entries = endpoints(source.body).map((e, i) => ({ ...e, i }));
  const visible = entries.filter(e => (group === "전체" || e.group === group) &&
    (method === "전체" || method === e.method) && match(e.method + " /v1" + e.path + " " + e.details.join(" "), filter));
  const current = visible.find(e => e.i === selected) ?? visible[0];
  const path = current ? current.method + " /v1" + current.path : "";
  const intro = source.body.split("\n").find(line => line.startsWith("API는 "));
  return <>
    <div className="dv-head"><div><h1>API 명세 <sup>{entries.length}</sup></h1>
      <p>로컬 시험 API 계약에 기록된 요청과 응답입니다. 서버에 요청을 보내지 않습니다.</p></div></div>
    <div className="dv-toolbar">
      <Filter label="경로 또는 설명 검색" value={filter} onChange={setFilter} />
      <select aria-label="기능 분류" value={group} onChange={e => setGroup(e.target.value)}>
        {["전체", ...new Set(entries.map(e => e.group))].map(g => <option key={g} value={g}>{g === "전체" ? "모든 기능" : g}</option>)}
      </select>
      <select aria-label="HTTP 메서드" value={method} onChange={e => setMethod(e.target.value)}>
        {["전체", ...new Set(entries.map(e => e.method))].map(m => <option key={m} value={m}>{m === "전체" ? "모든 메서드" : m}</option>)}
      </select>
      <small>{visible.length}개</small>
    </div>
    {current ? <div className="dv-split dv-api">
      <div className="dv-index dv-index-list">{visible.map(e =>
        <a href={"#api/" + e.i} key={e.i} aria-current={e === current ? "true" : undefined}>
          <span className={"dv-method m-" + e.method}>{e.method}</span><code>{e.path}</code><IconChevronRight size={15} />
        </a>)}</div>
      <article className="dv-paper">
        <div className="dv-api-line"><span className={"dv-method m-" + current.method}>{current.method}</span>{current.group}
          <button onClick={async () => {
            try { await navigator.clipboard.writeText(path); setCopied(path); }
            catch { setCopied("unavailable"); }
          }}><IconCopy size={15} />{copied === path ? "복사됨" : "경로 복사"}</button>
        </div>
        <h2 className="dv-mono">/v1{current.path}</h2>
        {copied === "unavailable" && <small>경로를 선택해서 복사해 주세요.</small>}
        <h3>입력과 응답</h3>
        {current.details.map((d,i) => <Reader key={i} body={d} />)}
        {intro && <><h3>공통 규칙</h3><Reader body={intro} /></>}
        <SourceLine source={source} suffix={" · " + current.lines.join(", ") + "행"} />
      </article>
    </div> : <Empty />}
  </>;
}
