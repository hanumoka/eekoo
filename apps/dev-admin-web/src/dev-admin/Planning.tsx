import type { CSSProperties } from "react";
import type { Components } from "react-markdown";
import {
  IconArchive, IconArrowRight, IconBook2, IconCalendar, IconChecklist, IconCode, IconDeviceGamepad2,
  IconFileText, IconFlag, IconFlask, IconPencil, IconRoute, IconUsers,
} from "@tabler/icons-react";
import { BacklinksBar } from "./OntologyMap";
import type { OntologyGraph } from "./ontology";
import { Documents, Reader, SourceLine } from "./Documents";
import { planningSections, subsections, type Source } from "./model";
import { ChatTrigger, type ChatSummary, type ChatTarget } from "./ChatDrawer";
import "./planning.css";

const symbols = new Map([
  ["manifest", IconFlag], ["journey", IconRoute], ["brief", IconChecklist], ["validation", IconFlask],
]);
const roles = new Map([
  ["개인 제작자", IconPencil], ["참여할 개발자", IconCode],
  ["스튜디오 구성원", IconUsers], ["플레이어", IconDeviceGamepad2],
]);

type Props = { source: Source; docs: Source[]; counts?: ChatSummary; onChat?: (t: ChatTarget) => void };
type Page = ReturnType<typeof planningSections>["current"][number];
const pageUrl = (entry: Page) => "#requirements/" + (entry.key ?? entry.index);
function subTarget(source: Source, pageTitle: string, partTitle: string, text: string): ChatTarget {
  return {
    key: `req:${pageTitle}:${partTitle}`,
    title: `${pageTitle} · ${partTitle}`,
    docPath: source.path,
    sectionTitle: `${pageTitle} > ${partTitle}`,
    excerpt: `## ${pageTitle}\n### ${partTitle}\n${text}`,
  };
}

// Keep column names from the source visible when a narrow screen stacks each row.
const planningTable: Components["table"] = ({ node, children }) => {
  const head = node?.children.find(n => n.type === "element" && n.tagName === "thead");
  const row = head?.type === "element" && head.children.find(n => n.type === "element" && n.tagName === "tr");
  const labels = row && row.type === "element" ? row.children.flatMap(n =>
    n.type === "element" ? [n.children.map(c => c.type === "text" ? c.value : "").join("")] : []) : [];
  const style = { "--second": JSON.stringify(labels[1]), "--third": JSON.stringify(labels[2]) } as CSSProperties;
  return <div className="dv-table"><table style={style}>{children}</table></div>;
};

function Manifest({ page, counts = {}, onChat = () => {}, ...props }: Props & { page: Page }) {
  const { lead, parts } = subsections(page.text);
  const pageTarget: ChatTarget = {
    key: "req:" + page.title, title: page.title, docPath: props.source.path,
    sectionTitle: page.title, excerpt: `## ${page.title}\n${lead}`,
  };
  return <>
    <header className="dv-vision">
      <div className="dv-paper-head">
        <h2><IconFlag size={17} />{page.title}</h2>
        <ChatTrigger target={pageTarget} counts={counts} onOpen={onChat} label="AI 대화" />
      </div>
      <Reader {...props} body={lead} />
    </header>
    <div className="dv-vision-body">
      {parts.map(part => <section key={part.title} className={
        part.text.startsWith("|") ? "dv-audience" : part.title.includes("질문") ? "dv-question" : undefined
      }>
        <div className="dv-subhead">
          <h3>{part.title}</h3>
          <ChatTrigger target={subTarget(props.source, page.title, part.title, part.text)} counts={counts} onOpen={onChat} compact />
        </div>
        <Reader {...props} body={part.text} components={{
          table: planningTable,
          td: ({ children }) => {
            const Symbol = typeof children === "string" && roles.get(children);
            return <td>{Symbol ? <span className="dv-person"><Symbol size={19} />{children}</span> : children}</td>;
          },
        }} />
      </section>)}
    </div>
  </>;
}

function Journey({ page, counts = {}, onChat = () => {}, ...props }: Props & { page: Page }) {
  const { lead, parts } = subsections(page.text);
  const pageTarget: ChatTarget = {
    key: "req:" + page.title, title: page.title, docPath: props.source.path,
    sectionTitle: page.title, excerpt: `## ${page.title}\n${lead}`,
  };
  return <>
    <div className="dv-kicker">기획 예시</div>
    <div className="dv-paper-head">
      <h2>{page.title}</h2>
      <ChatTrigger target={pageTarget} counts={counts} onOpen={onChat} label="AI 대화" />
    </div>
    <Reader {...props} body={lead} />
    {parts.map(part => <section key={part.title} className="dv-journey">
      <div className="dv-subhead">
        <h3>{part.title}</h3>
        <ChatTrigger target={subTarget(props.source, page.title, part.title, part.text)} counts={counts} onOpen={onChat} compact />
      </div>
      <Reader {...props} body={part.text} />
    </section>)}
    <a className="dv-btn" href="#cases">역할별 유스케이스 보기<IconArrowRight size={16} /></a>
  </>;
}

function DraftPage({ page, counts = {}, onChat = () => {}, ...props }: Props & { page: Page }) {
  const { lead, parts } = subsections(page.text);
  const pageTarget: ChatTarget = {
    key: "req:" + page.title, title: page.title, docPath: props.source.path,
    sectionTitle: page.title, excerpt: `## ${page.title}\n${page.text}`,
  };
  return <>
    <div className="dv-kicker">검토 초안</div>
    <div className="dv-paper-head">
      <h2>{page.title}</h2>
      <ChatTrigger target={pageTarget} counts={counts} onOpen={onChat} label="AI 대화" />
    </div>
    {lead && <Reader {...props} body={lead} components={{ table: planningTable }} />}
    {parts.map(part => <section key={part.title}>
      <div className="dv-subhead">
        <h3>{part.title}</h3>
        <ChatTrigger target={subTarget(props.source, page.title, part.title, part.text)} counts={counts} onOpen={onChat} compact />
      </div>
      <Reader {...props} body={part.text} components={{ table: planningTable }} />
    </section>)}
  </>;
}

export function Planning({ source, docs, graph, selected, counts = {}, onChat = () => {} }: Props & { selected: string; graph: OntologyGraph }) {
  const { current, archive } = planningSections(source.body);
  const guide = docs.find(d => d.id === "planning-guide");
  const showGuide = selected === "guide" && !!guide;
  const archived = archive.find(s => String(s.index) === selected);
  const page = current.find(s => s.key === selected || String(s.index) === selected)
    ?? current.find(s => s.key === "manifest") ?? current[0];
  if (!page) return <Documents graph={graph} source={source} docs={docs} selected={Number(selected)} />;
  const next = current[current.indexOf(page) + 1];
  const origin = showGuide ? guide : source;
  return <div className="dv-plan">
    <div className="dv-head">
      <h1>{source.title}</h1>
      {origin.date && <span><IconCalendar size={16} />검토일 <time>{origin.date}</time></span>}
    </div>
    <nav className="dv-tabs" aria-label="제품 기획 문서">
      {current.map(entry => {
        const Symbol = symbols.get(entry.key ?? "") ?? IconFileText;
        return <a key={entry.index} href={pageUrl(entry)}
          aria-current={!archived && !showGuide && page === entry ? "page" : undefined}>
          <Symbol size={17} />{entry.label ?? entry.title}
        </a>;
      })}
      {guide && <a href="#planning-guide" aria-current={showGuide ? "page" : undefined}><IconBook2 size={17} />기획 자료</a>}
      {archive[0] && <a href={pageUrl(archive[0])} aria-current={archived ? "page" : undefined} className="dv-archive">
        <IconArchive size={17} />이전 기획 <small>{archive.length}</small>
      </a>}
    </nav>
    {archived ? <Documents graph={graph} source={source} docs={docs} selected={archived.index} archiveStart={archive[0]!.index} counts={counts} onChat={onChat} />
      : <article className={"dv-paper dv-plan-page" + (!showGuide && page.key === "manifest" ? " dv-manifest" : "")}>
        {showGuide ? <>
          <div className="dv-kicker">공개 자료 조사</div>
          <Reader source={guide} docs={docs} body={guide.body.replace(/^# /, "## ")} components={{ table: planningTable }} />
        </> : page.key === "manifest" ? <Manifest page={page} source={source} docs={docs} counts={counts} onChat={onChat} />
          : page.key === "journey" ? <Journey page={page} source={source} docs={docs} counts={counts} onChat={onChat} />
          : <DraftPage page={page} source={source} docs={docs} counts={counts} onChat={onChat} />}
        <BacklinksBar docId={origin.id} graph={graph} />
        <div className="dv-plan-end">
          <SourceLine source={origin} />
          {!showGuide && next && <a className="dv-link" href={pageUrl(next)}>
            {next.label ?? next.title}<IconArrowRight size={16} />
          </a>}
        </div>
      </article>}
  </div>;
}
