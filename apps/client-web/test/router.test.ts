import test from "node:test";
import assert from "node:assert/strict";
import { parseRoute, paths, previewPages, safeNext } from "@zm/ui/router";

test("시안의 각 메뉴 주소를 직접 열 수 있고 운영 웹은 별도 문서로 이동한다", () => {
  for (const page of previewPages)
    assert.deepEqual(parseRoute(paths.preview(page)), { name: "preview", page });
  assert.deepEqual(parseRoute("/preview/unknown"), { name: "not-found" });
  assert.deepEqual(parseRoute("/preview/logs/more"), { name: "not-found" });
  assert.equal(paths.adminPreview("members"), "/admin/?preview=members");
  assert.equal(paths.admin(), "/admin/");
});

test("실제 홈과 공개 목록, 기존 검색 주소, 개인 작업 공간을 구분한다", () => {
  assert.deepEqual(parseRoute(paths.home()), { name: "home" });
  assert.deepEqual(parseRoute("/", "?section=recruit&roleId=123"), { name: "list" });
  assert.deepEqual(parseRoute("/", "?q=game"), { name: "list" });
  assert.deepEqual(parseRoute("/", "?from=login"), { name: "home" });
  assert.deepEqual(parseRoute(paths.explore()), { name: "list" });
  assert.deepEqual(parseRoute(paths.list()), { name: "games" });
  assert.deepEqual(parseRoute(paths.publicProjects()), { name: "public-projects" });
  assert.deepEqual(parseRoute(paths.studios()), { name: "studios" });
  assert.deepEqual(parseRoute(paths.recruit()), { name: "recruit" });
  assert.deepEqual(parseRoute("/desktop"), { name: "desktop" });
  const id = "6f1c2a8e-0d6b-4c55-9f0e-1b2c3d4e5f60";
  assert.deepEqual(parseRoute(paths.game(id)), { name: "game", id });
  assert.deepEqual(parseRoute(paths.play(id)), { name: "play", id });
  assert.deepEqual(parseRoute(paths.myGames()), { name: "my-games" });
  assert.deepEqual(parseRoute(paths.newGame()), { name: "new-game" });
  assert.deepEqual(parseRoute(paths.newVersion(id)), { name: "new-version", id });
  assert.deepEqual(parseRoute("/account"), { name: "account" });
  assert.deepEqual(parseRoute(paths.projects()), { name: "projects" });
  assert.deepEqual(parseRoute(paths.activity()), { name: "activity" });
  assert.deepEqual(parseRoute(paths.collaborators(id)), { name: "collaborators", id });
  assert.deepEqual(parseRoute(paths.proposal(id, "p1")), { name: "proposal", id, proposalId: "p1" });
  assert.equal(parseRoute("/my/projects/team/proposals").name, "not-found");
  assert.equal(parseRoute("/my/projects/team/proposals/p1/extra").name, "not-found");
  assert.deepEqual(parseRoute(paths.myPortfolio()), { name: "my-portfolio" });
  assert.deepEqual(parseRoute(paths.member(id)), { name: "member", id });
  assert.deepEqual(parseRoute(paths.portfolio(id)), { name: "portfolio", id });
  assert.equal(parseRoute("/portfolio").name, "not-found");
  assert.equal(parseRoute("/members/first/more").name, "not-found");
  assert.deepEqual(parseRoute(paths.news()), { name: "news" });
  assert.deepEqual(parseRoute(paths.news("first")), { name: "news", id: "first" });
  assert.notEqual(parseRoute("/my/news/first/more").name, "news");
  assert.deepEqual(parseRoute(paths.task("team-a", "task-1")), { name: "task", id: "team-a", taskId: "task-1" });
  assert.deepEqual(parseRoute("/my/projects/team-a/tasks"), { name: "not-found" });
  assert.deepEqual(parseRoute("/my/projects/team-a/tasks/task-1/edit"), { name: "not-found" });
  assert.deepEqual(parseRoute(paths.newProject()), { name: "new-project" });
  assert.deepEqual(parseRoute(paths.project("first")), { name: "project", id: "first" });
  for (const section of ["intro", "recruit"] as const)
    assert.deepEqual(parseRoute(paths.publication("first", section)), { name: "publication", id: "first", section });
  assert.deepEqual(parseRoute("/projects/first/private"), { name: "not-found" });
  assert.deepEqual(parseRoute(paths.profile()), { name: "profile" });
  assert.deepEqual(parseRoute("/admin"), { name: "operator" });
  assert.deepEqual(parseRoute(paths.operator()), { name: "operator" });
  for (const unknown of ["/store", "/studios/other", "/games/a/b/c", "/my/games/x", "/games/%2e%2e", "/operator/x"])
    assert.deepEqual(parseRoute(unknown), { name: "not-found" }, unknown);
});

test("로그인 뒤 돌아갈 주소는 같은 사이트 경로만 받는다", () => {
  const next = paths.game("abc");
  const login = new URL(paths.login(next), "http://localhost");
  assert.deepEqual(parseRoute(login.pathname, login.search), { name: "login", next });
  for (const outside of ["https://evil.example/", "//evil.example/", "/\\evil.example", "", null])
    assert.equal(safeNext(outside), "/");
  assert.deepEqual(parseRoute("/login", "?next=//evil.example"), { name: "login", next: "/" });
});
