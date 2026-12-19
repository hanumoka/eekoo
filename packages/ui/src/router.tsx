import { useEffect, useRef, useState } from "react";
/**
 * Minimal client-side routes for the game community screens (zm-docs DEC-0279).
 * Client routes share index.html. The admin web has its own document at /admin/.
 * The virtual-OS desktop stays at `/desktop` until it is removed.
 */
export const previewPages = ["home", "logs", "studios", "recruit", "board", "saved", "design", "projects"] as const;
export type PreviewPage = (typeof previewPages)[number];
export type DiscoveryMode = "list" | "games" | "public-projects" | "studios" | "recruit";
export type Route =
  | { name: "preview"; page: PreviewPage }
  | { name: "home" }
  | { name: DiscoveryMode }
  | { name: "game"; id: string }
  | { name: "play"; id: string }
  | { name: "projects" }
  | { name: "activity" }
  | { name: "news"; id?: string }
  | { name: "task"; id: string; taskId: string }
  | { name: "new-project" }
  | { name: "project"; id: string }
  | { name: "application"; id: string; applicationId: string }
  | { name: "proposal"; id: string; proposalId: string }
  | { name: "collaborators"; id: string }
  | { name: "publication"; id: string; section: "intro" | "recruit" }
  | { name: "my-games" }
  | { name: "new-game" }
  | { name: "new-version"; id: string }
  | { name: "login"; next: string }
  | { name: "account" }
  | { name: "profile" }
  | { name: "rights" }
  | { name: "my-portfolio" }
  | { name: "member" | "portfolio"; id: string }
  | { name: "operator" }
  | { name: "desktop" }
  | { name: "not-found" };
const ROUTE_EVENT = "zm-route";
/** Path segment ids are opaque to the client; the server decides whether a game exists. */
const segmentPattern = /^[A-Za-z0-9-]{1,64}$/;
/** Accepts only same-site paths, so `next` cannot send the browser to another origin. */
export function safeNext(value: string | null | undefined): string {
  if (!value || !value.startsWith("/") || value.startsWith("//") || value.includes("\\")) return "/";
  return value;
}
export function parseRoute(pathname: string, search = ""): Route {
  const parts = pathname.split("/").filter(Boolean);
  const id = parts[1] ?? "";
  if (parts.length === 0) {
    const params = new URLSearchParams(search);
    // Links shared before discovery moved to /explore.
    return { name: ["q", "section", "roleId"].some(k => params.has(k)) ? "list" : "home" };
  }
  if (parts.length === 1) {
    switch (parts[0]) {
      case "explore": return { name: "list" };
      case "games": return { name: "games" };
      case "projects": return { name: "public-projects" };
      case "studios": return { name: "studios" };
      case "recruit": return { name: "recruit" };
    }
  }
  if (parts[0] === "preview" && parts.length <= 2) {
    const page = previewPages.find(key => key === (id || "home"));
    if (page) return { name: "preview", page };
  }
  if (parts[0] === "desktop" && parts.length === 1) return { name: "desktop" };
  if (parts[0] === "login" && parts.length === 1)
    return { name: "login", next: safeNext(new URLSearchParams(search).get("next")) };
  if (parts[0] === "rights" && parts.length===1) return {name:"rights"};
  if (parts[0] === "account" && parts.length === 1) return { name: "account" };
  if (parts[0] === "my" && id === "activity" && parts.length === 2) return { name: "activity" };
  if (parts[0] === "my" && id === "portfolio" && parts.length === 2) return { name: "my-portfolio" };
  if (parts.length === 2 && segmentPattern.test(id)) {
    if (parts[0] === "members") return { name: "member", id };
    if (parts[0] === "portfolio") return { name: "portfolio", id };
  }
  if (parts[0] === "my" && id === "news") {
    if (parts.length === 2) return { name: "news" };
    if (parts.length === 3 && parts[2] && segmentPattern.test(parts[2])) return { name: "news", id: parts[2] };
  }
  if (parts[0] === "my" && id === "projects") {
    if (parts.length === 2) return { name: "projects" };
    if (parts.length === 3 && parts[2] === "new") return { name: "new-project" };
    if (parts.length === 4 && parts[2] && segmentPattern.test(parts[2]) && parts[3] === "collaborators")
      return { name: "collaborators", id: parts[2] };
    if (parts.length === 5 && parts[2] && segmentPattern.test(parts[2]) && parts[3] === "proposals" &&
        parts[4] && segmentPattern.test(parts[4])) return { name: "proposal", id: parts[2], proposalId: parts[4] };
    if (parts.length === 5 && parts[2] && segmentPattern.test(parts[2]) && parts[3] === "tasks" &&
        parts[4] && segmentPattern.test(parts[4])) return { name: "task", id: parts[2], taskId: parts[4] };
    if (parts.length === 5 && parts[2] && segmentPattern.test(parts[2]) && parts[3] === "applications" &&
        parts[4] && segmentPattern.test(parts[4])) return { name: "application", id: parts[2], applicationId: parts[4] };
    if (parts.length === 3 && parts[2] && segmentPattern.test(parts[2])) return { name: "project", id: parts[2] };
  }
  if (parts[0] === "projects" && segmentPattern.test(id) && parts.length === 3 &&
      (parts[2] === "intro" || parts[2] === "recruit")) return { name: "publication", id, section: parts[2] };
  if (parts[0] === "profile" && parts.length === 1) return { name: "profile" };
  if ((parts[0] === "operator" || parts[0] === "admin") && parts.length === 1) return { name: "operator" };
  if (parts[0] === "games" && segmentPattern.test(id)) {
    if (parts.length === 2) return { name: "game", id };
    if (parts.length === 3 && parts[2] === "play") return { name: "play", id };
  }
  if (parts[0] === "my" && parts[1] === "games") {
    if (parts.length === 2) return { name: "my-games" };
    if (parts.length === 3 && parts[2] === "new") return { name: "new-game" };
    const gameId = parts[2] ?? "";
    if (parts.length === 5 && segmentPattern.test(gameId) && parts[3] === "versions" && parts[4] === "new")
      return { name: "new-version", id: gameId };
  }
  return { name: "not-found" };
}
export const paths = {
  preview: (page: PreviewPage = "home"): string => page === "home" ? "/preview" : "/preview/" + page,
  adminPreview: (page = "overview"): string => "/admin/?preview=" + encodeURIComponent(page),
  home: (): string => "/",
  explore: (): string => "/explore",
  list: (): string => "/games",
  publicProjects: (): string => "/projects",
  studios: (): string => "/studios",
  recruit: (): string => "/recruit",
  game: (id: string): string => `/games/${encodeURIComponent(id)}`,
  play: (id: string): string => `/games/${encodeURIComponent(id)}/play`,
  projects: (): string => "/my/projects",
  activity: (): string => "/my/activity",
  news: (id?: string): string => id ? "/my/news/" + encodeURIComponent(id) : "/my/news",
  task: (id: string, taskId: string): string =>
    `/my/projects/${encodeURIComponent(id)}/tasks/${encodeURIComponent(taskId)}`,
  newProject: (): string => "/my/projects/new",
  project: (id: string): string => `/my/projects/${encodeURIComponent(id)}`,
  collaborators: (id: string): string => `/my/projects/${encodeURIComponent(id)}/collaborators`,
  proposal: (id: string, proposalId: string): string =>
    `/my/projects/${encodeURIComponent(id)}/proposals/${encodeURIComponent(proposalId)}`,
  application: (id: string, applicationId: string): string =>
    `/my/projects/${encodeURIComponent(id)}/applications/${encodeURIComponent(applicationId)}`,
  publication: (id: string, section: "intro" | "recruit"): string => `/projects/${encodeURIComponent(id)}/${section}`,
  myGames: (): string => "/my/games",
  newGame: (): string => "/my/games/new",
  newVersion: (id: string): string => `/my/games/${encodeURIComponent(id)}/versions/new`,
  login: (next: string): string => `/login?${new URLSearchParams({ next: safeNext(next) })}`,
  account: (): string => "/account",
  profile: (): string => "/profile",
  rights: (game?:string):string => game ? "/rights?game="+encodeURIComponent(game) : "/rights",
  myPortfolio: (): string => "/my/portfolio",
  member: (id: string): string => "/members/" + encodeURIComponent(id),
  portfolio: (id: string): string => "/portfolio/" + encodeURIComponent(id),
  output: (project: string, output: string): string =>
    "/projects/" + encodeURIComponent(project) + "/intro?output=" + encodeURIComponent(output),
  admin: (): string => "/admin/",
  adminRights: ():string => "/admin/?section=rights",
  adminRoles: (): string => "/admin/?section=roles",
  operator: (): string => "/operator",
};
export function navigate(path: string, replace = false): void {
  if (path === paths.admin() || path === paths.operator() || path === paths.adminRights() || path === paths.adminRoles()) {
    const target = path === paths.adminRoles() || path === paths.adminRights() ? path : paths.admin();
    if (replace) location.replace(target);
    else location.assign(target);
    return;
  }
  if (replace) history.replaceState(null, "", path);
  else history.pushState(null, "", path);
  window.dispatchEvent(new Event(ROUTE_EVENT));
  if (!replace) window.scrollTo(0, 0);
}
export function currentPath(): string {
  return location.pathname + location.search;
}
/**
 * Current route. `onNavigate` runs synchronously when the route changes, before any state that
 * the navigating code sets afterwards, so a notice set right after `navigate()` survives it.
 */
export function useRoute(onNavigate?: (next: Route) => void): Route {
  const read = (): Route => parseRoute(location.pathname, location.search);
  const [route, setRoute] = useState<Route>(read);
  const callback = useRef(onNavigate);
  callback.current = onNavigate;
  useEffect(() => {
    const update = (): void => {
      const next = read();
      callback.current?.(next);
      setRoute(next);
    };
    window.addEventListener("popstate", update);
    window.addEventListener(ROUTE_EVENT, update);
    return (): void => {
      window.removeEventListener("popstate", update);
      window.removeEventListener(ROUTE_EVENT, update);
    };
  }, []);
  return route;
}
/** Where to return after an OAuth login that leaves the page (DEC-0231: login, then back). */
const RETURN_KEY = "zm-login-return";
export function rememberReturn(next: string): void {
  try { sessionStorage.setItem(RETURN_KEY, safeNext(next)); } catch { /* Storage may be blocked; the user lands on the list. */ }
}
export function takeReturn(): string | null {
  try {
    const value = sessionStorage.getItem(RETURN_KEY);
    sessionStorage.removeItem(RETURN_KEY);
    return value ? safeNext(value) : null;
  } catch { return null; }
}
export function Link({ to, children, className, ariaCurrent, "aria-label": label }: {
  to: string;
  children: React.ReactNode;
  className?: string;
  ariaCurrent?: boolean;
  "aria-label"?: string;
}): React.JSX.Element {
  return <a href={to} className={className} aria-label={label} aria-current={ariaCurrent ? "page" : undefined} onClick={event => {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    navigate(to);
  }}>{children}</a>;
}
