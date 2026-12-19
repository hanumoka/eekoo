import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { hubRoot, library } from "./dev-library.ts";
import { checkFeatures, guide } from "./feature-links.ts";
import { domains } from "./src/dev-admin/model.ts";
import { buildOntology } from "./src/dev-admin/ontology.ts";

try {
  const repo = fileURLToPath(new URL("../../", import.meta.url));
  const { docs, missing } = await library(hubRoot(repo), repo);
  if (missing.length) throw new Error("원문을 찾지 못했습니다. ZM_DOCS_ROOT를 확인하세요. " + missing.join(", "));
  const design = docs.find(d => d.id === "architecture");
  if (!design) throw new Error("설계 문서가 없습니다.");
  const graph = buildOntology(docs, domains(design.body));
  const errors = graph.lint.filter(issue => issue.kind === "relation");
  if (errors.length) throw new Error(errors.map(issue => issue.message).join("\n"));
  const features = checkFeatures(docs, graph.links, readFileSync(join(repo, guide), "utf8"),
    path => statSync(join(repo, path), { throwIfNoEntry: false })?.isFile() === true);
  const term = process.argv.slice(2).join(" ").trim();
  const selected = features.filter(f => [f.key, f.contract, ...f.rules, ...f.code, ...f.tests, ...f.routes, ...f.screens]
    .some(s => s?.includes(term)));
  if (!selected.length) throw new Error("일치하는 기능이나 파일이 없습니다. " + term);
  for (const f of selected) {
    process.stdout.write([
      "", f.key + " " + f.action?.replaceAll("**", ""),
      "  통과 기준 " + f.expected,
      "  계약 " + f.contract,
      "  업무 관계 " + f.related.join(" / "),
      "  정책과 결정 " + (f.rules.join(", ") || "연결한 근거 없음"),
      "  화면 " + f.screens.join(", "),
      "  API " + f.routes.join(", "),
      "  구현 " + f.code.join(", "),
      "  시험 " + f.tests.join(", "), "",
    ].join("\n"));
  }
  process.stdout.write(`\n기능 ${features.length}개 연결 확인 · ${selected.length}개 표시. 동작 시험은 별도로 실행하세요.\n`);
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
