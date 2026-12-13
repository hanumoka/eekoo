import { useEffect, useState } from "react";
import { IconActivity, IconBookmark, IconChevronRight, IconPlayerPlayFilled, IconSearch } from "@tabler/icons-react";
import type { UserView } from "@zm/platform-contracts";
import { Link, paths, type PreviewPage } from "@zm/ui/router";
import { featured, menu, openings, recent, titles, works, type Detail, type Open, type Work } from "@zm/ui/preview/catalog";
import { Avatar, Brand, Cover, More, Save, Segments } from "@zm/ui/preview/Kit";
import { Browse, Details, Guide } from "./Screens";
import "./preview.css";

const links = Object.entries(menu) as [PreviewPage, string][];
const saveKey = "zm-preview-saved";

function Home({ open, saved, toggle }: { open: Open; saved: boolean; toggle: () => void }) {
  const [filter, setFilter] = useState("전체");
  return <div className="z-columns">
    <div className="z-stack">
      <section>
        <div className="z-heading"><h1>이번 주의 게임</h1></div>
        <article className="z-feature">
          <button className="z-art" onClick={() => open({ type: "game", work: featured })}>
            <Cover work={featured} />
            <span className="z-genre">{featured.genre}</span>
            <span className="z-overlay"><strong>{featured.title}</strong>
              <span>불이 꺼진 항구에서, 마지막으로 남은 전파를 찾는다.</span></span>
          </button>
          <div className="z-feature-tools z-line">
            <button className="z-person" onClick={() => open({ type: "studio", work: featured })}>
              <Avatar work={featured} /><span>{featured.studio}<small className="z-code">build {featured.version}</small></span>
            </button>
            <div className="z-tools">
              <Save saved={saved} toggle={toggle} work={featured} />
              <button className="z-primary" onClick={() => open({ type: "game", work: featured })}>
                <IconPlayerPlayFilled size={16} />체험판 플레이
              </button>
            </div>
          </div>
        </article>
      </section>
      <section>
        <div className="z-heading"><h2>새로 올라온 게임</h2>
          <Segments label="게임 분류" choices={["전체", "체험판", "정식판"]} selected={filter} select={setFilter} />
        </div>
        <div className="z-tiles">
          {recent.filter(work => filter === "전체" || filter === work.edition).map(work =>
            <button className="z-tile" key={work.key} onClick={() => open({ type: "game", work })}>
              <span><Cover work={work} /></span>
              <strong>{work.title}</strong><small>{work.genre} · {work.edition}</small>
            </button>)}
        </div>
      </section>
    </div>
    <aside className="z-stack">
      <section>
        <div className="z-heading"><h2><IconActivity size={25} />개발 일지</h2><More page="logs" /></div>
        <div className="z-rows">
          {works.slice(0, 3).map(work =>
            <button className="z-post" key={work.key} onClick={() => open({ type: "log", work })}>
              <Avatar work={work} />
              <span>
                <span className="z-line"><small>{work.studio}</small><small className="z-code">{work.log.date}</small></span>
                <strong>{work.log.title}</strong><small>{work.title} · {work.log.tag}</small>
              </span>
            </button>)}
        </div>
      </section>
      <section>
        <div className="z-heading"><h2>동료를 찾는 스튜디오</h2><More page="recruit" /></div>
        <div className="z-rows">
          {openings.map(work =>
            <button className="z-job" key={work.key} onClick={() => open({ type: "job", work })}>
              <Avatar work={work} /><span>{work.studio}<small>{work.title}</small></span>
              <span className="z-role">{work.job?.role} 모집<IconChevronRight size={16} /></span>
            </button>)}
        </div>
      </section>
    </aside>
  </div>;
}

export default function Preview({ page, user }: { page: PreviewPage; user: UserView | null }) {
  const [detail, open] = useState<Detail | null>(null);
  const [saved, setSaved] = useState(() => {
    try { return (localStorage.getItem(saveKey) ?? "").split(",").filter(Boolean); }
    catch { return []; }
  });
  function toggle(work: Work) {
    const next = saved.includes(work.key) ? saved.filter(key => key !== work.key) : [...saved, work.key];
    setSaved(next);
    try { localStorage.setItem(saveKey, next.join(",")); } catch { /* Session-only when storage is unavailable. */ }
  }
  useEffect(() => {
    const previous = document.title;
    document.title = titles[page] + " · Eekoo";
    open(null);
    return () => { document.title = previous; };
  }, [page]);
  useEffect(() => {
    const shortcut = (e: KeyboardEvent) => {
      if (e.key === "/" && !detail && !e.metaKey && !e.altKey && !e.ctrlKey) {
        e.preventDefault();
        open({ type: "search" });
      }
    };
    window.addEventListener("keydown", shortcut);
    return () => window.removeEventListener("keydown", shortcut);
  }, [detail]);
  return <div className="zm">
    <a className="skip-link" href="#preview-main">본문으로 건너뛰기</a>
    <header className="z-header"><div className="z-wrap z-bar">
      <Brand />
      <nav aria-label="커뮤니티 메뉴">{links.map(([id, name]) =>
        <Link key={id} ariaCurrent={page === id} to={paths.preview(id)}>{name}</Link>)}</nav>
      <div className="z-tools">
        <button className="z-find" onClick={() => open({ type: "search" })} aria-label="게임과 스튜디오 검색">
          <IconSearch size={18} /><span>게임 · 스튜디오 검색</span><kbd>/</kbd>
        </button>
        <Link className="z-icon" to={paths.preview("saved")} ariaCurrent={page === "saved"}>
          <IconBookmark size={21} /><span className="sr-only">보관함</span>{saved.length > 0 && <i />}
        </Link>
        {user ? <Link className="z-outline" to={paths.profile()}>내 프로필</Link>
          : <Link className="z-outline" to={paths.login(paths.preview(page))}>로그인</Link>}
      </div>
    </div></header>
    <main className="z-wrap z-main" id="preview-main" tabIndex={-1}>
      {page === "home" ? <Home open={open} saved={saved.includes(featured.key)} toggle={() => toggle(featured)} />
        : page === "design" ? <Guide open={open} />
        : <Browse key={page} page={page} open={open} saved={saved} />}
    </main>
    <footer className="z-wrap z-footer">
      <span>Eekoo</span><small>화면 시안 · 예시 데이터</small>
      <Link to={paths.preview("design")}>디자인 시스템</Link>
      <a href={paths.adminPreview()}>Admin 시안</a>
      {["localhost", "127.0.0.1", "[::1]"].includes(location.hostname) && <a href="/dev-admin">개발 문서</a>}
      <Link to={paths.list()}>실제 게임 목록</Link>
    </footer>
    {detail && <Details detail={detail} key={detail.type} open={open} close={() => open(null)} saved={saved} toggle={toggle} />}
  </div>;
}
