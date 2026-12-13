import { useEffect, useMemo, useRef, useState } from "react";
import {
  IconArrowUpRight, IconBook2, IconChevronRight, IconCode, IconCommand, IconFileDescription,
  IconFileDiff, IconFileText, IconGitBranch, IconHierarchy3, IconHistory, IconLayoutDashboard, IconListDetails, IconMenu2,
  IconMessageCircle, IconRefresh, IconRoute, IconSearch, IconSettings2, IconSitemap, IconVectorTriangle, IconX,
} from "@tabler/icons-react";
import { archiveStart, domains, endpoints, keyFromHash, match, sections, slug, type Library, type Source } from "./model";
import { DomainMap } from "./DomainMap";
import { ApiBrowser, Documents, Decisions } from "./Documents";
import { Planning } from "./Planning";
import { Scenarios, SystemView } from "./Diagrams";
import { ChatDrawer, type ChatSummary, type ChatTarget } from "./ChatDrawer";
import { GitPanel } from "./GitPanel";
import { OntologyMap } from "./OntologyMap";
import { relationContext } from "./RelationExplorer";
import { buildOntology } from "./ontology";
import "./dev.css";

const navigation = [
  { id: "requirements", title: "제품 기획", icon: IconFileText, section: "서비스" },
  { id: "index", title: "문서 안내", icon: IconBook2 },
  { id: "cases", title: "유스케이스", icon: IconRoute },
  { id: "domains", title: "도메인 지도", icon: IconVectorTriangle, section: "도메인" },
  { id: "policies", title: "운영 정책", icon: IconSettings2 },
  { id: "ontology", title: "관계 탐색", icon: IconHierarchy3 },
  { id: "system", title: "아키텍처", icon: IconSitemap, section: "설계" },
  { id: "contracts", title: "계약 초안", icon: IconListDetails },
  { id: "api", title: "API 명세", icon: IconCode },
  { id: "history", title: "결정 기록", icon: IconHistory, section: "기록" },
];
function useLibrary() {
  const [data, setData] = useState<Library>();
  const [error, setError] = useState(false);
  const [checked, setChecked] = useState<Date>();
  const [revision, refresh] = useState(0);
  const [busy, setBusy] = useState(false);
  const etag = useRef("");
  useEffect(() => {
    let active = true;
    let pending = false;
    const controller = new AbortController();
    async function read() {
      if (pending) return;
      pending = true;
      setBusy(true);
      try {
        const response = await fetch("/dev-admin/library.json", {
          signal: controller.signal, cache: "no-store",
          headers: { "X-ZM-View": "dev-admin", ...(etag.current ? { "If-None-Match": etag.current } : {}) },
        });
        if (response.status !== 304) {
          if (!response.ok) throw new Error();
          const next: Library = await response.json();
          if (!Array.isArray(next.docs)) throw new Error();
          if (!active) return;
          etag.current = response.headers.get("etag") ?? "";
          setData(next);
        }
        if (active) { setChecked(new Date()); setError(false); }
      } catch {
        if (active) setError(true);
      } finally {
        pending = false;
        if (active) setBusy(false);
      }
    }
    const check = () => { if (!document.hidden) void read(); };
    void read();
    const timer = window.setInterval(check, 30000);
    document.addEventListener("visibilitychange", check);
    return () => {
      active = false;
      controller.abort();
      clearInterval(timer);
      document.removeEventListener("visibilitychange", check);
    };
  }, [revision]);
  return { data, checked, busy, error, reload: () => refresh(prev => prev + 1) };
}

function Lookup({ docs, graph, close, onPick }: { graph: ReturnType<typeof buildOntology>; docs: Source[]; close: () => void; onPick: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [term, setTerm] = useState("");
  useEffect(() => {
    const el = ref.current!;
    el.showModal();
    el.querySelector("input")?.focus();
    return () => el.close();
  }, []);
  const pages = docs.flatMap(doc => {
    if (doc.id === "api") return endpoints(doc.body).map((e, i) => ({
      type: "API", title: e.method + " /v1" + e.path, text: e.details.join(" "), href: "#api/" + i,
    }));
    if (doc.id.startsWith("DEC-")) return [{ type: doc.id, title: doc.title, text: doc.body, href: "#history/" + doc.id }];
    const boundary=archiveStart(doc);
    return sections(doc.body).map((s, i) => ({
      type: (i>=boundary?"이전 기획 · ":"")+doc.title, title: s.title, text: s.text, href: "#" + doc.id + "/" + i,
    }));
  });
  const results = [
    ...[...graph.concepts.values()].map(c=>({ title:c.title, text:c.domain.name,type:"업무 관계",href:"#ontology/business/"+encodeURIComponent(c.id) })),
    ...domains(docs.find(d => d.id === "architecture")?.body ?? "").map(d => ({
      title: d.name, text: d.description + " " + d.concepts.join(" "), type: "도메인", href: "#domains/" + d.id,
    })),
    ...navigation.map(n => ({ title: n.title, text: "", type: "메뉴", href: "#" + n.id })),
    ...pages,
  ].filter(r => match(r.type + " " + r.title + " " + r.text, term));
  results.sort((a, b) => Number(match(b.type + b.title, term)) - Number(match(a.type + a.title, term)));
  return <dialog ref={ref} className="dv-popup" onCancel={close} aria-label="전체 문서 검색"
    onClick={e => { if (e.target === ref.current) close(); }}>
    <div>
      <div className="dv-popup-input"><IconSearch /><input type="search" aria-label="전체 검색어"
        value={term} placeholder="도메인, 정책, 결정 번호, API 검색" onChange={e => setTerm(e.target.value)}
        onKeyDown={e => { if (e.key === "Enter" && results[0]) { location.hash = results[0].href; onPick(); } }} />
        <button onClick={close} aria-label="검색 닫기"><IconX /></button></div>
      <div className="dv-found"><small>{term ? "검색 결과 " + results.length + "개" : "바로 가기"}</small>
        {results.map(r => <a key={r.href} href={r.href} onClick={onPick}><small>{r.type}</small>{r.title}</a>)}
        {!results.length && <p className="dv-empty">일치하는 문서가 없습니다.</p>}
      </div>
    </div>
  </dialog>;
}

export default function DevAdmin() {
  const { data, checked, error, busy, reload } = useLibrary();
  const [route, setRoute] = useState(location.hash);
  const [search, setSearch] = useState(false);
  const [drawer, setDrawer] = useState(false);
  const [lookupKey, setLookupKey] = useState(0);
  const [chatTarget, setChatTarget] = useState<ChatTarget | null>(null);
  const [gitOpen, setGitOpen] = useState(false);
  const [chatCounts, setChatCounts] = useState<ChatSummary>({});
  const [dirtyFiles, setDirtyFiles] = useState<string[]>([]);
  const [chatRev, bumpChat] = useState(0);
  useEffect(() => {
    let alive = true;
    fetch("/dev-admin/chat/threads", { headers: { "X-ZM-View": "dev-admin" }, cache: "no-store" })
      .then(res => res.ok ? res.json() as Promise<{ threads?: ChatSummary; dirtyFiles?: string[] }> : null)
      .then(info => {
        if (!alive || !info) return;
        if (info.threads) setChatCounts(info.threads);
      })
      .catch(() => {});
    fetch("/dev-admin/git/status", { headers: { "X-ZM-View": "dev-admin" }, cache: "no-store" })
      .then(res => res.ok ? res.json() as Promise<{ repos?: { id: string; files: { path: string }[] }[] }> : null)
      .then(info => {
        if (!alive || !info?.repos) return;
        const all = info.repos.flatMap(r => r.files.map(f => `${r.id}/${f.path}`));
        setDirtyFiles(all);
      })
      .catch(() => {});
    return () => { alive = false; };
  }, [chatRev, checked]);
  const [key = "", selected = ""] = route.slice(1).split("/");
  const menu = key.startsWith("update-") ? "index" : key === "architecture" ? "system" : key === "planning-guide" ? "requirements" : key;
  const item = navigation.find(n => n.id === menu) ?? navigation[0]!;
  const title = key === "architecture" ? "아키텍처 원문" : item.title;
  const planningRoute = item.id === "requirements" ? route : "";
  const relationRoute = key === "ontology" ? route : "";
  const docs = data?.docs ?? [];
  const loaded = !!data;
  const doc = (id: string) => docs.find(d => d.id === id);
  const map = useMemo(() => domains(doc("architecture")?.body ?? ""), [docs]);
  const ontology = useMemo(() => buildOntology(docs, map), [docs, map]);
  useEffect(() => {
    const changed = () => { setRoute(location.hash); setDrawer(false); setSearch(false); };
    const shortcut = (e: KeyboardEvent) => {
      if (e.key === "Escape") setDrawer(false);
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault(); setSearch(true); setDrawer(false);
      }
    };
    window.addEventListener("hashchange", changed);
    window.addEventListener("keydown", shortcut);
    return () => {
      window.removeEventListener("hashchange", changed);
      window.removeEventListener("keydown", shortcut);
    };
  }, []);
  useEffect(() => {
    document.title = title + " · Eekoo 개발 문서";
    window.scrollTo(0, 0);
  }, [title, planningRoute, relationRoute]);
  useEffect(() => {
    if (!loaded || !selected) return;
    const list = document.querySelector(".dv-index-list");
    const current = list?.querySelector<HTMLElement>("[aria-current]");
    if (list && current && (current.offsetTop < list.scrollTop || current.offsetTop + current.clientHeight > list.scrollTop + list.clientHeight)) {
      list.scrollTop = Math.max(0, current.offsetTop - 70);
    }
    if (window.matchMedia("(max-width: 910px)").matches && key !== "cases" &&
      (!planningRoute || list)) {
      document.querySelector(".dv-inspect, .dv-paper")?.scrollIntoView({ block: "start" });
    }
    const fragment = route.split("/")[2];
    if (fragment && !relationRoute) {
      const anchor = slug(keyFromHash(fragment));
      const headings = document.querySelectorAll<HTMLElement>(".dv-paper :is(h2,h3,h4,h5,h6)");
      const heading = Array.from(headings).find(h => slug(h.textContent ?? "") === anchor);
      heading?.scrollIntoView({ block: "start" });
    }
  }, [route, selected, key, loaded, lookupKey, planningRoute, relationRoute]);

  function content() {
    if (!data) return <div className="dv-empty">{error ? "로컬 개발 서버에서 /dev-admin을 열어 주세요." : "문서를 읽고 있습니다…"}</div>;
    const chatProps = { counts: chatCounts, onChat: setChatTarget };
    if (key === "ontology") return <OntologyMap route={route} graph={ontology} docs={docs} artifacts={data.artifacts} {...chatProps} />;
    if (key === "system" && data.views) return <SystemView services={data.views.services} />;
    if (key === "cases" && data.views) return <Scenarios key={selected} selected={Number(selected)} docs={docs} cases={data.views.cases} />;
    if (key === "history") return <Decisions key={lookupKey} docs={docs} selected={selected} graph={ontology} {...chatProps} />;
    if (key === "api" && doc("api")) return <ApiBrowser key={lookupKey} source={doc("api")!} selected={Number(selected)} />;
    if (item.id === "requirements" && doc("requirements")) {
      return <Planning key={lookupKey} graph={ontology} source={doc("requirements")!} docs={docs} selected={key === "planning-guide" ? "guide" : selected} {...chatProps} />;
    }
    const source = doc(key);
    if (source) return <Documents key={key + lookupKey} source={source} selected={selected ? Number(selected) : key.startsWith("update-") ? 0 : 1} docs={docs} graph={ontology} {...chatProps} />;
    if (item.id === "domains" && map.length && data.views) return <DomainMap graph={ontology} items={map} selected={Number(selected)} views={data.views} {...chatProps} />;
    return <div className="dv-empty">이 화면의 원본을 찾지 못했습니다. 문서 경로와 표의 제목을 확인해 주세요.</div>;
  }
  return <div className={"dv" + (chatTarget ? " has-chat" : "")}>
    <a href="#dv-content" className="skip-link" onClick={e => { e.preventDefault(); document.getElementById("dv-content")?.focus(); }}>본문으로 건너뛰기</a>
    {drawer && <button className="dv-shade" aria-label="메뉴 닫기" onClick={() => setDrawer(false)} />}
    <aside className={"dv-side" + (drawer ? " is-open" : "")}>
      <a href="#requirements" className="dv-logo" onClick={() => setDrawer(false)}><img src={import.meta.env.BASE_URL + "showcase/mark.png"} alt="" />Eekoo <span>DEV</span></a>
      <nav aria-label="개발 문서">
        {navigation.map(n => <div key={n.id}>
          {n.section && <small>{n.section}</small>}
          <a href={"#" + n.id} onClick={() => setDrawer(false)} aria-current={item.id === n.id ? "page" : undefined}>
            <n.icon size={19} />{n.title}
            {n.id === "domains" && <span>{map.length || "–"}</span>}
            {n.id === "ontology" && ontology.lint.length > 0 && <span>{ontology.lint.length}</span>}
          </a>
        </div>)}
      </nav>
      <div className="dv-bottom">
        <a href="/preview"><IconLayoutDashboard size={18} />클라이언트 시안<IconArrowUpRight size={16} /></a>
        <a href="/admin/"><IconCommand size={18} />운영 Admin<IconArrowUpRight size={16} /></a>
        <div><IconGitBranch size={16} />eekoo <span>로컬</span></div>
      </div>
    </aside>
    <div className="dv-work">
      <header className="dv-top">
        <button className="dv-hamburger" aria-label="문서 메뉴 열기" aria-expanded={drawer} onClick={() => setDrawer(true)}><IconMenu2 /></button>
        <div className="dv-crumb"><IconBook2 size={18} />개발 문서 <IconChevronRight size={15} /><b>{title}</b></div>
        <button className="dv-search" onClick={() => setSearch(true)} aria-label="전체 문서 검색">
          <IconSearch size={17} /><span>문서 검색</span><kbd>Ctrl K</kbd>
        </button>
        <button
          type="button"
          className={dirtyFiles.length > 0 ? "dv-dirty-badge" : "dv-git-top-btn"}
          onClick={() => setGitOpen(true)}
          aria-label={dirtyFiles.length ? `Git 변경 ${dirtyFiles.length}건 확인` : "Git 변경 확인"}
          title={dirtyFiles.length > 0 ? dirtyFiles.join("\n") : "zm-docs · eekoo Git 변경 확인 및 커밋"}
        >
          <IconFileDiff size={15} />
          <span>{dirtyFiles.length > 0 ? `Git 변경 ${dirtyFiles.length}건` : "Git"}</span>
        </button>
        <button type="button" className="dv-chat-btn is-primary" aria-label="현재 화면 AI 대화" onClick={() => setChatTarget((relationRoute ? relationContext(ontology, docs, route)?.chat : undefined) ?? chatTarget ?? {
          key: "page:" + item.id, title, docPath: item.id === "domains" ? "docs/projects/eekoo/architecture.md" : doc(item.id)?.path ?? "",
          sectionTitle: title, excerpt: "",
        })} title="현재 화면 대화 열기">
          <IconMessageCircle size={16} /><span>AI 대화</span>
        </button>
        <span className={"dv-sync" + (error || data?.missing.length ? " issue" : "")}
          title="열려 있는 동안 30초마다 원본 변경을 확인합니다.">
          <i />{error ? "연결 끊김" : data?.missing.length ? "일부 누락" : checked ? "동기화 " + checked.toTimeString().slice(0,5) : "확인 중"}
        </span>
        <button aria-label="문서 새로고침" title="원본 다시 읽기" disabled={busy} onClick={reload} className="dv-refresh"><IconRefresh size={18} /></button>
      </header>
      <main id="dv-content" tabIndex={-1}>
        {error && <p role="alert" className="dv-warning">원본을 읽지 못했습니다. {data && "마지막으로 읽은 내용을 표시합니다."}</p>}
        {data && data.missing.length > 0 && <details className="dv-warning"><summary>원본 {data.missing.length}개를 읽지 못했습니다. 경로와 형식을 확인해 주세요.</summary>
          <p>zm-docs 위치가 다르면 ZM_DOCS_ROOT를 지정하고 다시 시작하세요. 다이어그램 파일은 JSON 형식도 확인하세요.</p>
          {data.missing.map(path => <div key={path}>{path}</div>)}</details>}
        {content()}
        <footer className="dv-footer"><IconFileDescription size={16} />zm-docs · eekoo<span>{docs.length}개 문서</span><span>읽기 전용</span></footer>
      </main>
    </div>
    {search && <Lookup graph={ontology} docs={docs} close={() => setSearch(false)} onPick={() => { setLookupKey(v => v+1); setSearch(false); }} />}
    {gitOpen && <GitPanel onClose={() => setGitOpen(false)} onCommitted={() => { reload(); bumpChat(v => v + 1); }} />}
    {chatTarget && <ChatDrawer
      target={chatTarget}
      docs={docs}
      totalThreads={Object.keys(chatCounts).length}
      onClose={() => setChatTarget(null)}
      onApplied={() => { reload(); bumpChat(v => v + 1); }}
      onSummaryChange={() => bumpChat(v => v + 1)}
    />}
  </div>;
}
