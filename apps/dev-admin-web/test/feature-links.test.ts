import assert from "node:assert/strict";
import test from "node:test";
import { checkFeatures } from "../feature-links.ts";
import { buildOntology } from "../src/dev-admin/ontology.ts";
import type { Domain, Source } from "../src/dev-admin/model.ts";

const row = "| `studio-search` | `/studios` | `GET /studios?q=` | [코드](../../apps/api/src/projects.ts) | [시험](../../apps/api/test/launch.test.ts) |";
const product = [
  "| 기능 | 화면 | API 명세 | 구현 | 시험 |",
  "|---|---|---|---|---|",
  row,
].join("\n");
const source = (id: string, body: string): Source => ({
  id, path: id + ".md", title: id, date: "2026-12-19", body,
});
const inputs = {
  requirements: [
    "## 검증 계획과 남은 질문", "기능 설명", "### 기능별 인수 조건",
    "| 기능 | 시작 조건과 행동 | 통과 기준 | 확인할 원문 |",
    "|---|---|---|---|",
    "| `studio-search` | 이름 검색 | 공개 글만 표시 | [조건](contracts.md#조회-조건) |",
  ].join("\n"),
  contracts: "## 조회 조건\n공개 글만 찾는다.",
  api: "| GET /studios?q= | 스튜디오 이름 검색 |",
  architecture: [
    "## 업무 데이터의 연결",
    "| 출발 | 동작 | 대상 | 구분 | 확인할 내용 | 근거 |",
    "|---|---|---|---|---|---|",
    "| 09 탐색 | 팀 검색 | 02 팀 | 후보 | 팀을 찾는다. | [인수 조건 · studio-search](requirements.md#기능별-인수-조건) |",
  ].join("\n"),
};
const domains: Domain[] = [2, 9].map(id => ({ id, name:String(id), group:0, description:"", concepts:[] }));
function run(changes: Partial<typeof inputs> = {}, guide = product, isFile = (_file:string) => true, extra: Source[] = []) {
  const docs = [...Object.entries({ ...inputs, ...changes }).map(([id, body]) => source(id, body)), ...extra];
  return checkFeatures(docs, buildOntology(docs, domains).links, guide, isFile);
}

test("코드와 시험이 있어도 업무 관계의 후보 상태를 유지한다", () => {
  const [item] = run();
  assert.equal(item?.key, "studio-search");
  assert.match(item!.related[0]!, /후보/);
  assert.deepEqual(item!.rules, []);
  assert.deepEqual(item!.tests, ["apps/api/test/launch.test.ts"]);
});

test("확정한 각 관계의 정책 절과 현재 결정을 찾고 같은 근거는 한 번만 표시한다", () => {
  const confirmed = inputs.architecture.replace("후보", "확정");
  const rules = "[조건](policies.md#검색-조건) · [결정](DEC-0001.md) · ";
  const first = confirmed.replace("[인수 조건", rules + "[인수 조건");
  const second = "\n" + first.split("\n").at(-1)!.replace("팀 검색", "목록 조회");
  const docs = [source("policies", "## 검색 조건\n공개 글만 찾는다."),
    { ...source("DEC-0001", "공개한 팀만"), status: "accepted" }];
  const check = (architecture: string) => run({
    architecture, requirements:inputs.requirements.replaceAll("\n", "\r\n"),
  }, product, undefined, docs);
  const [item] = check(first + second);
  assert.deepEqual(item?.rules, ["policies.md#검색-조건", "DEC-0001"]);
  assert.equal(item?.related.length, 2);
  assert.throws(() => check(first + second.replace(rules, "")), /studio-search.*정책 절.*목록 조회/);
  assert.throws(() => check(confirmed.replace("[인수 조건", "[잘못된 절](policies.md#누락) · [인수 조건")), /정책 절/);
});

test("검토 중이거나 대체된 결정만으로는 관계를 확정할 수 없다", () => {
  const architecture = inputs.architecture.replace("후보", "확정")
    .replace("[인수 조건", "[결정](DEC-0001.md) · [인수 조건");
  const decision = source("DEC-0001", "공개 글만");
  for (const status of ["proposed", "superseded"]) {
    assert.throws(() => run({ architecture }, product, undefined, [{ ...decision, status }]), /유효한 결정 누락/);
  }
  assert.deepEqual(run({ architecture }, product, undefined, [{ ...decision, status:"accepted" }])[0]?.rules, ["DEC-0001"]);
});

test("API 명세, 계약 절, 업무 관계가 빠지면 해당 기능을 알려 준다", () => {
  assert.throws(() => run({ api:"" }), /studio-search.*API 명세 누락/);
  assert.throws(() => run({ contracts:"" }), /studio-search.*계약 절 누락/);
  assert.throws(() => run({ architecture:"" }), /studio-search.*업무 관계 누락/);
});

test("기능 이름 중복, 한쪽에만 남은 기능, 시험 파일 누락을 검출한다", () => {
  assert.throws(() => run({}, product + "\n" + row), /중복된 기능 이름/);
  assert.throws(() => run({}, product + "\n" + row.replace("studio-search", "new-search")), /new-search.*인수 조건 누락/);
  assert.throws(() => run({}, product.replace("studio-search", "old-search")), /old-search.*인수 조건 누락/);
  assert.throws(() => run({}, product, file => !file.includes("/test/")), /제품 파일 누락.*launch.test.ts/);
  assert.throws(() => run({}, product.replace("test/launch.test.ts","src/projects.ts")), /구분 오류/);
});
