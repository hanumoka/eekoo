import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "node:http";
import { library, serveLibrary } from "../dev-library.ts";
import { buildCliInvocation, createChatMiddleware, parseCliJson, parseStreamLine, threadFile } from "../dev-chat.ts";
import { createGitMiddleware } from "../dev-git.ts";
import { extractInlineSkill, loadCapabilities, parseFrontmatter } from "../dev-chat-capabilities.ts";
import { domains, endpoints, planningSections, sections, sectionIndex, subsections } from "../src/dev-admin/model.ts";
import { affected, buildOntology, resolveLink } from "../src/dev-admin/ontology.ts";
import { parseWireframe } from "../src/dev-admin/RichBlocks.tsx";

test("도메인 이름과 분류는 설계 표에서 가져오고 이후 절의 표를 섞지 않는다", () => {
  const rows = domains([
    "## 도메인 후보", "| 도메인 후보 | 설명 | 개념 |",
    "| 1. 프로필 | 자신을 소개한다. | 이름, 분야 |",
    "| 도메인 후보 | 설명 | 개념 |", "| 7. 게임 | 공개한다. | 작품 |",
    "## 순서", "| 3. 새 표 | 다른 값 | 별개 |",
  ].join("\n"));
  assert.deepEqual(rows.map(r => [r.id, r.group]), [[1,0],[7,1]]);
  assert.deepEqual(rows[0]?.concepts, ["이름", "분야"]);
  assert.equal(sections("# 문서\n설명\n## 정책\n기준\n### 세부\n문장")[1]?.title, "정책");
});

test("제품 기획은 매니페스트와 이용 여정을 찾고 이전 자료를 제목 기준으로 분리한다", () => {
  const body = [
    "# Eekoo 요구사항", "", "## 서비스 매니페스트", "목적", "### 대상", "제작자",
    "## 스튜디오를 중심으로 한 재기획", "예시", "### 여정", "1. 준비", "2. 공개",
    "## 추가할 주제", "설명", "## 게임 커뮤니티의 확정 범위", "예전 요구", "## 비목표", "예전 범위",
  ].join("\n");
  const { current, archive } = planningSections(body);
  assert.deepEqual(current.map(s => s.key), ["manifest", "journey", undefined]);
  assert.deepEqual(subsections(current[0]!.text), { lead: "목적", parts: [{ title: "대상", text: "제작자" }] });
  assert.equal(subsections(current[1]!.text).parts[0]?.text, "1. 준비\n2. 공개");
  assert.deepEqual(archive.map(s => s.index), [3,4]);
  assert.equal(planningSections("## 첫 협업 요구사항\n예시").archive.length, 0);
  assert.equal(sectionIndex(body, encodeURIComponent("스튜디오를-중심으로-한-재기획")), 1);
  assert.equal(sectionIndex(body, encodeURIComponent("여정")), 1);
  assert.equal(sectionIndex(body, "추가할-주제"), 2);
  assert.equal(sectionIndex(body, "%E0%A4%A"), -1);
});

test("API 표에서 같은 경로의 설명과 행을 보존하고 복수 메서드와 구분 문자를 처리한다", () => {
  const items = endpoints([
    "| GET /me | 첫 설명 |", "| GET /me | 두 번째 설명 |", "| PUT 또는 DELETE /me/apps/:id | 변경 |",
    "| POST /images?kind=cover\\|screen | type: 'A'|'B' |", "| (신고) | 지원하지 않음 |",
  ].join("\n"));
  assert.equal(items.length, 4);
  assert.deepEqual(items[0]?.lines, [1, 2]);
  assert.deepEqual(items[0]?.details, ["첫 설명", "두 번째 설명"]);
  assert.equal(items[2]?.method, "DELETE");
  assert.equal(items[3]?.path, "/images?kind=cover|screen");
  assert.deepEqual(items[3]?.details, ["type: 'A'|'B'"]);
});

test("쉼표로 나열한 API는 메서드마다 원문 행과 설명을 연결한다", () => {
  const items = endpoints([
    "| GET, POST /me/studios/:id/people | 구성원 관리 |",
    "| PUT,POST /me/projects/:id/admission | 참여 설정 |",
    "| POST /me/projects/:id/admission | 초대 |",
  ].join("\r\n"));
  assert.deepEqual(items.map(item => item.method), ["GET", "POST", "PUT", "POST"]);
  assert.deepEqual(items.map(item => item.group), ["스튜디오", "스튜디오", "프로젝트", "프로젝트"]);
  assert.deepEqual(items[1]?.lines, [1]);
  assert.deepEqual(items[3]?.lines, [2, 3]);
  assert.deepEqual(items[3]?.details, ["참여 설정", "초대"]);
});

test("공개 검색과 회원의 지원 요청을 구분하고 역할 관리 API는 운영에 둔다", () => {
  const items = endpoints([
    "/studios?q=", "/projects?section=intro&q=", "/projects?section=recruit&roleId=",
    "/me/projects/:id/applications/:applicationId", "/recruitment-roles", "/operator/recruitment-roles", "/me/profile",
  ].map(path => "| GET " + path + " | 조회 |").join("\n"));
  assert.deepEqual(items.map(item => item.group),
    ["스튜디오", "프로젝트", "팀원 모집", "팀원 모집", "팀원 모집", "운영", "회원·인증"]);
});

test("문서 저장 후 변경은 다음 조회에 반영하고 관련 없는 파일은 반환하지 않는다", async t => {
  const root = await mkdtemp(join(tmpdir(), "zm-local-doc-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const dir = join(root, "docs", "projects", "eekoo");
  const dec = join(root, "docs", "governance", "decisions");
  await mkdir(dir, { recursive: true });
  await mkdir(dec, { recursive: true });
  await writeFile(join(dir,"notes.md"), "다른 기록");
  await writeFile(join(dec,"DEC-0001-zm-os-other.md"), "---\nprojects: [PRJ-000]\n---\n다른 프로젝트");
  await writeFile(join(dec,"DEC-0002-zm-os-test.md"), "---\nprojects: [PRJ-003]\ntitle: 과거 결정\n---\n과거 본문");
  await writeFile(join(dec,"DEC-0003-eekoo-test.md"), "---\nprojects: [PRJ-003]\ntitle: 새 결정\n---\n결정 본문");
  await writeFile(join(dir,"policies.md"), "# 정책\n처음");
  const before = await library(root, root);
  assert.deepEqual(before.docs.map(d => d.id), ["policies","DEC-0003","DEC-0002"]);
  assert.ok(before.missing.some(f => f.endsWith("architecture.md")));
  await writeFile(join(dir,"policies.md"), "# 정책\n두 번째");
  const after = await library(root, root);
  assert.equal(after.docs[0]?.body, "# 정책\n두 번째");
  assert.equal(after.docs[1]?.title, "새 결정");
  assert.equal(after.docs[2]?.title, "과거 결정");
  const research = join(root, "docs", "research");
  await mkdir(research);
  await writeFile(join(research,"unrelated.md"), "다른 자료");
  await writeFile(join(research,"2026-12-12-zm-os-product-planning.md"), "# 기획 자료\n공개 사례");
  const added = await library(root, root);
  assert.deepEqual(added.docs.map(d => d.id), ["policies","planning-guide","DEC-0003","DEC-0002"]);
});

test("문서 조회는 로컬 동일 출처의 읽기 요청만 허용한다", async t => {
  const server = createServer((req,res) => serveLibrary(req,res,() => res.writeHead(404).end()));
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  t.after(() => { server.close(); });
  const addr = server.address();
  assert.ok(addr && typeof addr !== "string");
  const url = "http://127.0.0.1:" + addr.port + "/dev-admin/library.json";
  const headers = { "X-ZM-View": "dev-admin" };
  assert.equal((await fetch(url)).status, 403);
  assert.equal((await fetch(url, { headers, method: "POST" })).status, 403);
  assert.equal((await fetch(url, { headers: { ...headers, Origin: "https://example.com" } })).status, 403);
  const res = await fetch(url, { headers });
  assert.equal(res.status, 200);
  assert.ok(res.headers.get("cache-control")?.includes("no-store"));
  const payload = await res.json();
  assert.ok(payload.docs.some((d: {id: string}) => d.id === "api"));
  assert.ok(payload.views.cases.length >= 3);
  assert.equal(payload.views.services.length, 6);
  assert.equal(payload.views.services[5].path, "apps/dev-admin-web/src/main.tsx");
  const etag = res.headers.get("etag");
  assert.ok(etag);
  assert.equal((await fetch(url, { headers: { ...headers, "If-None-Match": etag } })).status, 304);
});

test("단락별 로컬 채팅 API는 동일 출처 헤더를 검사하고 agy·claude JSON 응답을 해석한다", async t => {
  const dir = await mkdtemp(join(tmpdir(), "eekoo-chat-test-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const mw = createChatMiddleware(dir, dir, dir);
  const server = createServer((req, res) => mw(req, res, () => res.writeHead(404).end()));
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  t.after(() => { server.close(); });
  const addr = server.address();
  assert.ok(addr && typeof addr !== "string");
  const base = "http://127.0.0.1:" + addr.port + "/dev-admin/chat";
  const headers = { "X-ZM-View": "dev-admin" };

  assert.equal((await fetch(base + "/threads")).status, 403);
  assert.equal((await fetch(base + "/threads", { headers: { ...headers, Origin: "https://example.com" } })).status, 403);
  const listRes = await fetch(base + "/threads", { headers });
  assert.equal(listRes.status, 200);
  const listData = await listRes.json();
  assert.deepEqual(listData.threads, {});

  assert.deepEqual(
    parseCliJson("agy", 'warning line\n{"conversation_id":"c-1","status":"SUCCESS","response":"안녕"}\n'),
    { text: "안녕", sessionId: "c-1", isError: false },
  );
  assert.deepEqual(
    parseCliJson("claude", '{"session_id":"s-1","is_error":false,"result":"응답"}\n'),
    { text: "응답", sessionId: "s-1", isError: false },
  );
  assert.deepEqual(
    parseCliJson("codex", [
      '{"type":"thread.started","thread_id":"t-1"}',
      '{"type":"item.completed","item":{"id":"i0","type":"error","message":"deprecated warning"}}',
      '{"type":"item.completed","item":{"id":"i1","type":"agent_message","text":"코덱스 응답","phase":"final_answer"}}',
    ].join("\n")),
    { text: "코덱스 응답", sessionId: "t-1", isError: false },
  );

  await writeFile(threadFile(dir, "k1"), JSON.stringify({ key: "k1", title: "T1", docPath: "", sessions: {}, messages: [{ id: "m1" }], updatedAt: "2026-12-13T00:00:00Z" }));
  await writeFile(threadFile(dir, "k2"), JSON.stringify({ key: "k2", title: "T2", docPath: "", sessions: {}, messages: [{ id: "m2" }], updatedAt: "2026-12-13T00:00:00Z" }));
  assert.equal((await fetch(base + "/thread?key=k1", { method: "DELETE", headers })).status, 200);
  const afterOne = await (await fetch(base + "/threads", { headers })).json();
  assert.deepEqual(Object.keys(afterOne.threads), ["k2"]);
  const clearAllRes = await fetch(base + "/threads", { method: "DELETE", headers });
  assert.equal(clearAllRes.status, 200);
  assert.equal((await clearAllRes.json()).deleted, 1);
  const afterAll = await (await fetch(base + "/threads", { headers })).json();
  assert.deepEqual(afterAll.threads, {});
});

test("채팅 기능 목록은 zm-docs·eekoo·에이전트별 스킬과 CLI 옵션을 해석한다", async t => {
  const root = await mkdtemp(join(tmpdir(), "eekoo-caps-test-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const hub = join(root, "hub");
  const repo = join(root, "repo");
  const home = join(root, "home");

  await mkdir(join(hub, ".agents", "skills", "zm-specify"), { recursive: true });
  await writeFile(join(hub, ".agents", "skills", "zm-specify", "SKILL.md"), "---\nname: zm-specify\ndescription: Clarify requirements\ndisable-model-invocation: true\n---\nbody\n");
  await mkdir(join(repo, ".agents", "skills", "eekoo-web-design"), { recursive: true });
  await writeFile(join(repo, ".agents", "skills", "eekoo-web-design", "SKILL.md"), "---\nname: eekoo-web-design\ndescription: >-\n  Eekoo UI design\n  skill\n---\nbody\n");
  await mkdir(join(home, ".codex", "skills", "figma-use"), { recursive: true });
  await writeFile(join(home, ".codex", "skills", "figma-use", "SKILL.md"), "---\nname: figma-use\ndescription: Codex figma skill\n---\nbody\n");
  await mkdir(join(hub, ".claude", "agents"), { recursive: true });
  await writeFile(join(hub, ".claude", "agents", "governance-reviewer.md"), "---\nname: governance-reviewer\ndescription: 거버넌스 검토\n---\nbody\n");
  await mkdir(join(home, ".codex"), { recursive: true });
  await writeFile(join(home, ".codex", "config.toml"), 'model = "gpt-6.3-astra"\nmodel_reasoning_effort = "persistent"\n');

  const fm = parseFrontmatter("---\nname: sample\ndescription: >-\n  line one\n  line two\n---\n");
  assert.equal(fm.description, "line one line two");

  const caps = await loadCapabilities(hub, repo, home);
  assert.equal(caps.skills.length, 3);
  assert.equal(caps.skills[0]?.recommended, true);
  assert.equal(caps.agents[0]?.name, "governance-reviewer");
  assert.equal(caps.engines.codex.defaultModel, "gpt-6.3-astra");
  assert.equal(caps.engines.codex.defaultEffort, "persistent");

  const parsedCodex = extractInlineSkill("/figma-use 다이어그램 점검", "codex", caps.skills);
  assert.equal(parsedCodex.skill?.name, "figma-use");
  assert.equal(parsedCodex.cleanPrompt, "다이어그램 점검");
  const parsedClaude = extractInlineSkill("/figma-use 다이어그램 점검", "claude", caps.skills);
  assert.equal(parsedClaude.skill, undefined);

  const agy = buildCliInvocation("agy", "ask", "hi", repo, "cid-1", { model: "gemini-4-neon-xhigh", effort: "high", agent: "governance-reviewer" });
  assert.ok(agy.args.includes("--model") && agy.args.includes("gemini-4-neon-xhigh"));
  assert.ok(agy.args.includes("--effort") && agy.args.includes("high"));
  assert.ok(agy.args.includes("--agent") && agy.args.includes("governance-reviewer"));

  const claude = buildCliInvocation("claude", "apply", "hi", repo, undefined, { model: "sonnet", effort: "medium", agent: "developer-mentor" });
  assert.ok(claude.args.includes("--model") && claude.args.includes("sonnet"));
  assert.ok(claude.args.includes("--effort") && claude.args.includes("medium"));
  assert.ok(claude.args.includes("--agent") && claude.args.includes("developer-mentor"));
  assert.ok(claude.args.some(a => a.includes("Skill") && a.includes("python")));

  const codex = buildCliInvocation("codex", "ask", "hi", repo, "tid-1", { model: "gpt-6.3-astra", effort: "high" });
  assert.ok(codex.args.includes("resume"));
  assert.ok(codex.args.includes("-m") && codex.args.includes("gpt-6.3-astra"));
  assert.ok(codex.args.includes("model_reasoning_effort=high"));

  assert.equal(parseStreamLine("agy", '{"event":"step_update","step_update":{"step_type":"agent_response","text_delta":"안녕"}}')?.delta, "안녕");
  assert.equal(parseStreamLine("claude", '{"type":"stream_event","event":{"type":"content_block_delta","delta":{"type":"text_delta","text":"반가워"}}}')?.delta, "반가워");
  assert.equal(parseStreamLine("codex", '{"type":"item.started","item":{"type":"reasoning"}}')?.status, "추론 중…");
});

test("로컬 Git 미들웨어는 경로 이탈을 차단하고 diff와 상태 조회를 제공한다", async t => {
  const dir = await mkdtemp(join(tmpdir(), "eekoo-git-test-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const mw = createGitMiddleware(dir, dir);
  const server = createServer((req, res) => mw(req, res, () => res.writeHead(404).end()));
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  t.after(() => { server.close(); });
  const addr = server.address();
  assert.ok(addr && typeof addr !== "string");
  const base = "http://127.0.0.1:" + addr.port + "/dev-admin/git";
  const headers = { "X-ZM-View": "dev-admin" };

  assert.equal((await fetch(base + "/status")).status, 403);
  const stRes = await fetch(base + "/status", { headers });
  assert.equal(stRes.status, 200);
  const st = await stRes.json();
  assert.equal(st.repos.length, 2);
  assert.equal((await fetch(base + "/diff?repo=zm-docs&path=../secret.txt", { headers })).status, 400);
});

test("온톨로지 분석기는 문서 인용·역링크·정합성 점검과 와이어프레임 문법을 해석한다", () => {
  const sampleDocs = [
    { id: "requirements", path: "docs/projects/eekoo/requirements.md", title: "제품 기획", date: "2026-12-13", body: "# 기획\n## 매니페스트\nDEC-0001과 DEC-0002를 따른다. [정책](policies.md#없는절)" },
    { id: "policies", path: "docs/projects/eekoo/policies.md", title: "운영 정책", date: "2026-12-13", body: "# 정책\n## 계정\n규칙" },
    { id: "DEC-0001", path: "docs/governance/decisions/DEC-0001.md", title: "확정 결정", date: "2026-12-12", status: "accepted", body: "본문" },
    { id: "DEC-0002", path: "docs/governance/decisions/DEC-0002.md", title: "옛 결정", date: "2026-12-10", status: "superseded", body: "본문" },
    { id: "DEC-0003", path: "docs/governance/decisions/DEC-0003.md", title: "미인용 결정", date: "2026-12-13", status: "accepted", body: "본문" },
  ];
  const g = buildOntology(sampleDocs, []);
  assert.ok((g.outgoing.get("DEC-0001") ?? []).some(r => r.to === "requirements"));
  assert.ok((g.incoming.get("requirements") ?? []).some(r => r.from === "DEC-0001"));
  assert.ok(g.lint.some(l => l.kind === "uncited-decision" && l.sourceId === "DEC-0003"));
  assert.ok(g.lint.some(l => l.kind === "superseded-citation" && l.targetId === "DEC-0002"));
  assert.ok(g.lint.some(l => l.kind === "broken-anchor" && l.sourceId === "requirements"));

  const wf = parseWireframe("title: 시험 화면\nnav: 홈 | 스튜디오\ncard: 카드1 | 설명1\ncard: 카드2 | 설명2\nactions: [저장*] [취소]");
  assert.equal(wf.title, "시험 화면");
  assert.equal(wf.blocks.length, 3);
  assert.equal(wf.blocks[1]?.kind, "cards");
});

test("결정의 대체는 앞머리만 읽고 양쪽에 적은 대체 관계는 한 번만 표시한다", async t => {
  const root = await mkdtemp(join(tmpdir(), "eekoo-decisions-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const dir = join(root, "docs", "governance", "decisions");
  await mkdir(dir, { recursive: true });
  const save = (id: string, fields: string, body: string) =>
    writeFile(join(dir, id + "-sample.md"), "---\nprojects:\n  - PRJ-003\n" + fields + "\n---\n# 결정\n" + body);
  await save("DEC-0001", "status: superseded\nsuperseded_by: DEC-0002", "이전 결정");
  await save("DEC-0002", "status: accepted\nsupersedes:\n  - DEC-0001", "DEC-0001의 후속 결정");
  await save("DEC-0003", "status: accepted\nsupersedes: null", "DEC-0002를 대체하지 않는다.");
  const { docs } = await library(root, root);
  assert.equal(docs.length, 3);
  assert.deepEqual(docs[1]?.supersedes, ["DEC-0001"]);
  assert.deepEqual(docs[2]?.supersededBy, ["DEC-0002"]);
  const graph = buildOntology(docs);
  assert.deepEqual(graph.relations.filter(r => r.kind === "대체").map(r => [r.from, r.to]), [["DEC-0001","DEC-0002"]]);
  assert.equal(graph.incoming.get("DEC-0003")?.[0]?.kind, "인용");
});

test("문서 안내에 적힌 결정과 과거 기록을 구분하고 같은 인용을 역방향으로 추가하지 않는다", () => {
  const doc = (id: string, body: string, status?: string) => ({ id, path: id + ".md", title: id, date: "", body, status });
  const g = buildOntology([
    doc("index", "# 안내\n## 현재\n[방향](DEC-0001.md)과 DEC-0001\n## 재기획 이전의 진행 기록\nDEC-0002"),
    doc("update-2026-12-13", "# 기록\n당시의 DEC-0001"),
    doc("DEC-0001", "# 방향\n설명", "accepted"),
    doc("DEC-0002", "# 과거\n설명", "superseded"),
  ]);
  assert.deepEqual(g.lint, []);
  assert.equal(g.incoming.get("index")?.length, 2);
  assert.equal(g.outgoing.has("index"), false);
  assert.deepEqual(affected(g,"DEC-0001").documents.map(d => d.to), ["index"]);
  assert.deepEqual(affected(g,"DEC-0002").documents, []);
});

test("업무 관계는 실제 도메인과 근거 절을 요구하고 미결 질문과 변경 후보를 유지한다", () => {
  const map = domains("## 도메인 후보\n| 도메인 후보 | 설명 | 개념 |\n| 1. 사람 | 사람 | 회원 |\n| 2. 팀 | 팀 | 스튜디오 |");
  const row = "| 01 회원 | 가입 | 02 스튜디오 | 미결 | 누가 승인할까? | [가입 규칙](policies.md#가입-승인) |";
  const design = {
    id: "architecture", path: "architecture.md", title: "설계", date: "",
    body: ["# 설계","## 업무 데이터의 연결",row,row,row.replace("02 ","99 "),row.replace("#가입-승인","#없는-절")].join("\n"),
  };
  const rules = { id: "policies", path: "policies.md", title: "정책", date: "", body: "# 정책\n## 팀\n### 가입 승인\n미정" };
  const g = buildOntology([design,rules], map);
  assert.equal(g.concepts.size, 2);
  assert.equal(g.links.length, 1);
  assert.equal(g.links[0]?.state, "미결");
  assert.equal(g.links[0]?.evidence[0]?.href, "#policies/0/" + encodeURIComponent("가입-승인"));
  assert.equal(resolveLink(design, "policies.md#팀", [rules])?.href, "#policies/0");
  assert.equal(affected(g, "policies").links[0]?.note, "누가 승인할까?");
  assert.ok(g.lint.some(l => l.message.includes("중복")));
  assert.ok(g.lint.some(l => l.message.includes("도메인 번호")));
  assert.ok(g.lint.some(l => l.kind === "broken-anchor"));
  assert.ok(g.lint.some(l => l.message.includes("유효한 근거")));
});
