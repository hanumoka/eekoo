# AGENTS.md — Eekoo 작업 규칙

이 규칙은 Antigravity, Codex, Claude Code 등 모든 AI 도구와 사람에 동일하게 적용한다.

## 1. 정본과 문서 경계

- 제품 요구사항·운영 정책·상위 설계·계약·결정 기록의 정본은 같은 상위 폴더의 `zm-docs` 저장소(`docs/projects/eekoo/`, `docs/governance/decisions/`)다.
- 이 저장소(`eekoo`)에는 구현 코드, 구현 결정 ADR(`docs/02-decisions/`), 로컬 실행·API 문서(`docs/01-architecture/`), 그리고 웹 디자인 기준(`DESIGN.md`)을 둔다.

## 2. 웹 디자인과 UI 작업 규칙

- UI, CSS, 레이아웃, 브랜드 마크, 아이콘, 시안 화면을 만들거나 고칠 때는 반드시 [DESIGN.md](DESIGN.md)와 [eekoo-web-design 스킬](.agents/skills/eekoo-web-design/SKILL.md)을 먼저 읽고 따른다.
- 색·서체·간격은 `packages/design-system/src/design.css`와 `apps/dev-admin-web/src/dev-admin/dev.css`의 토큰을 우선 사용한다.
- 로고·아이콘·시각 자산을 수정하거나 새 화면을 구현한 뒤에는 코드만 보고 끝내지 않고, 실제 로컬 서버에서 브라우저 캡처로 렌더링 품질을 직접 확인한다.

## 3. 검증 명령

- 세 웹 독립 빌드: `pnpm web:build`
- 세 웹 경로·문서 로더 검증: `pnpm test:web-apps`
- Dev Admin 단위 테스트: `pnpm --filter @zm/dev-admin-web test`
- Client Web 단위 테스트: `pnpm --filter @zm/client-web test`
- 전체 타입 검사: `pnpm type-check`
