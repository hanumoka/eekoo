import { useEffect, useRef, type ReactNode } from "react";
import { IconSearch } from "@tabler/icons-react";
import type { UserView } from "@zm/platform-contracts";
import { Link, currentPath, navigate, paths, type Route } from "@zm/ui/router";
import "@zm/design-system/community.css";
function HomeSearch() {
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    function focus(event: KeyboardEvent) {
      if (event.key !== "/" || event.altKey || event.ctrlKey || event.metaKey || event.defaultPrevented ||
        (event.target instanceof HTMLElement && event.target.closest("input, textarea, select, [contenteditable]"))) return;
      event.preventDefault();
      input.current?.focus();
    }
    window.addEventListener("keydown", focus);
    return () => window.removeEventListener("keydown", focus);
  }, []);
  return <form className="home-search" role="search" onSubmit={e => {
    e.preventDefault();
    const q = input.current?.value.trim();
    navigate(paths.explore() + (q ? "?" + new URLSearchParams({ q }) : ""));
  }}>
    <button type="submit" aria-label="검색"><IconSearch size={18} stroke={1.65} aria-hidden="true" /></button>
    <input ref={input} type="search" aria-label="프로젝트와 게임 검색" aria-keyshortcuts="/"
      maxLength={100} placeholder="프로젝트 · 게임 검색" />
    <kbd aria-hidden="true">/</kbd>
  </form>;
}

/** Public discovery and personal workspaces share navigation and authentication. */
export function CommunityLayout({
  route,
  user,
  ready,
  busy,
  onLogout,
  notifications,
  children,
}: {
  route: Route;
  user: UserView | null;
  ready: boolean;
  busy: boolean;
  onLogout: () => void;
  notifications: ReactNode;
  children: ReactNode;
}): React.JSX.Element {
  const discovery = ["home", "list", "games", "public-projects", "studios", "recruit"].includes(route.name);
  const browsing = discovery || route.name === "rights" || route.name === "game" || route.name === "publication";
  const projects = route.name === "projects" || route.name === "new-project" || route.name === "project"
    || route.name === "application" || route.name === "collaborators" || route.name === "proposal";
  const activity = route.name === "activity" || route.name === "task";
  const news = route.name === "news";
  const games = route.name === "my-games" || route.name === "new-game" || route.name === "new-version";
  const portfolio = route.name === "my-portfolio" || route.name === "portfolio" || route.name === "member";
  const studying=typeof document!=="undefined" && document.documentElement.dataset.studyAccount;
  return (
    <div className={projects || activity || news || portfolio || route.name === "publication" ? "community is-profile is-projects"
      : games ? "community is-profile is-games"
      : browsing ? "community is-profile is-browsing" : route.name === "profile" || studying ? "community is-profile" : "community"}>
      <a className="skip-link" href="#community-main">본문으로 건너뛰기</a>
      <header className="community-header site-header">
        <Link to={paths.home()} className="community-logo" ariaCurrent={route.name === "home"}>
          <img src={import.meta.env.BASE_URL + "showcase/mark.png"} alt="" />Eekoo</Link>
        <nav aria-label="영역">
          <Link to={paths.list()} ariaCurrent={route.name === "games" || route.name === "game"}>게임</Link>
          <Link to={paths.publicProjects()} ariaCurrent={route.name === "public-projects" ||
            (route.name === "publication" && route.section === "intro")}>프로젝트</Link>
          <Link to={paths.studios()} ariaCurrent={route.name === "studios"}>스튜디오</Link>
          <Link to={paths.recruit()} ariaCurrent={route.name === "recruit" ||
            (route.name === "publication" && route.section === "recruit")}>팀원 모집</Link>
          <Link to={paths.explore()} ariaCurrent={route.name === "list"}>탐색</Link>
        </nav>
        {route.name === "home" && <HomeSearch />}
        <div className="community-account">
          {busy && <span role="status" className="muted">처리 중…</span>}
          {!ready ? null : user ? (
            <>
              <Link to={paths.activity()} ariaCurrent={activity}>내 활동</Link>
              <Link to={paths.news()} ariaCurrent={news}>구독 소식</Link>
              <Link to={paths.projects()} ariaCurrent={projects}>내 프로젝트</Link>
              <Link to={paths.myGames()} ariaCurrent={route.name === "my-games"}>내 게임</Link>
              {user.operator && <a href={paths.admin()}>운영</a>}
              <Link to={paths.profile()} ariaCurrent={route.name === "profile" || route.name === "my-portfolio"}>내 프로필</Link>
              <Link to={paths.account()} ariaCurrent={route.name === "account"}>내 계정</Link>
              <button type="button" className="small" disabled={busy} onClick={onLogout}>로그아웃</button>
            </>
          ) : (
            route.name !== "login" && <Link to={paths.login(currentPath())} className="button small primary">로그인</Link>
          )}
        </div>
      </header>
      <main id="community-main" className="community-main" tabIndex={-1}>
        {notifications}
        {children}
        {!studying && (discovery || route.name==="game") && <footer className="rights-footer">
          <Link to={paths.rights(route.name==="game"?route.id:undefined)}>게임 배포 권한 이의 제기</Link>
          {route.name === "home" && import.meta.env.DEV && <Link to={paths.preview()}>디자인 시안 보기</Link>}
        </footer>}
      </main>
    </div>
  );
}
