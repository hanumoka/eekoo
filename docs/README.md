# Eekoo 개발 문서

소유자와 개발·시험 담당자가 현재 기준과 구현 근거를 찾을 때 쓴다. 2026-12-19에 검토했다.

## 현재 문서를 찾는 순서

1. 제품의 목적과 현재 범위는 허브 `zm-docs`의 `docs/projects/eekoo/index.md`에서 시작한다. [개발 문서 화면](01-architecture/dev-admin.md)을 실행했다면 [문서 안내](http://localhost:4300/dev-admin/#index)와 [기능별 문서 관리 결정](http://localhost:4300/dev-admin/#history/DEC-0392)을 연다. 이 결정은 문서 작업 브랜치 `eekoo-launch`에 있다.
2. 사용자가 할 일은 허브의 `requirements.md`에서 찾는다. 권한은 `policies.md`, 영역 간 관계는 `architecture.md`, 전달할 정보는 `contracts.md`에서 확인한다. 제품 방향을 결정한 이유는 허브의 `docs/governance/decisions/`에 있다.
3. [기능별 구현과 시험](01-architecture/feature-checks.md)에서 선택한 기능의 화면과 시험을 찾는다. [화면 기준](../DESIGN.md), [API 명세](01-architecture/platform-api-trial.md), [구현 결정](02-decisions/index.md)을 함께 본다.
4. [로컬 실행 방법](01-architecture/platform-trial.md)으로 동작을 재현한다. [사용자 시험](01-architecture/first-release-study.md)과 [관찰 기록지](01-architecture/study-record.md)는 실제 이용을 관찰할 때 쓴다. 확인한 제품 버전과 결과는 허브의 `docs/projects/eekoo/updates/`에 남긴다.

## 이전 문서 목록을 읽을 때

아래는 `zm-os` 시절부터 사용한 분류다. 과거의 제안과 실행 기록을 확인할 때 사용한다. 구현 결정은 각 문서의 상태와 이후 결정을 함께 본다.

### 예전 세션 안내
- [10-session/quick-ref.md](10-session/quick-ref.md) — 1페이지 컨텍스트 (수치/링크/현재 상태)
- [10-session/current-phase.md](10-session/current-phase.md) — 현재 Phase 상세

## 01-architecture/ — 기능 아키텍처
- [01-desktop-window-manager.md](01-architecture/01-desktop-window-manager.md) — 가상 데스크탑 + 윈도우 매니저
- [02-app-sandboxing.md](01-architecture/02-app-sandboxing.md) — iframe 샌드박싱 + Comlink IPC
- [03-app-store.md](01-architecture/03-app-store.md) — 앱 스토어
- [04-app-manifest.md](01-architecture/04-app-manifest.md) — 앱 패키지 매니페스트 명세
- [05-feature-map.md](01-architecture/05-feature-map.md) — UI / 스토리지 / 샌드박싱 연결도

## 02-decisions/ — ADR (Architecture Decision Records)
- [index.md](02-decisions/index.md) — ADR 인덱스
- [adr-0001](02-decisions/adr-0001-initial-stack.md) — 초기 스택
- [adr-0002](02-decisions/adr-0002-window-manager.md) — 윈도우 매니저 (react-rnd)
- [adr-0003](02-decisions/adr-0003-ipc-surface.md) — IPC 어댑터 표면
- [adr-0004](02-decisions/adr-0004-csp-permissions-policy.md) — CSP/Permissions-Policy
- [adr-0005](02-decisions/adr-0005-window-state-management.md) — 윈도우 상태 관리
- [adr-0006](02-decisions/adr-0006-desktop-app-catalog.md) — 데스크탑 앱 카탈로그
- [adr-0007](02-decisions/adr-0007-client-storage-indexeddb.md) — 클라이언트 스토리지 (IndexedDB)
- [adr-0008](02-decisions/adr-0008-user-zip-upload.md) — 사용자 ZIP 업로드

## 03-policy/ — 정책
- [01-policy-registry.md](03-policy/01-policy-registry.md) — 정책 SSOT (ARCH/TECH/PROD/CONST)
- [_digest.md](03-policy/_digest.md) — 정책 요약 (세션 로드용)

## 04-planning/ — 프로젝트 계획
- [01-prd.md](04-planning/01-prd.md) — 요구사항 / 기능 인벤토리 / Change Log
- [02-roadmap.md](04-planning/02-roadmap.md) — 타임라인 / 마일스톤

## 05-analysis/ — 외부 리서치 + 기술 분석
- [01-browser-os-landscape.md](05-analysis/01-browser-os-landscape.md) — Puter/daedalOS/OS.js 비교
- [02-sandboxing-untrusted-js.md](05-analysis/02-sandboxing-untrusted-js.md) — iframe/ShadowRealm/QuickJS-WASM
- [03-multitenant-stack-options.md](05-analysis/03-multitenant-stack-options.md) — Supabase/Cloudflare/Puter

## 06-security/ — 보안 감사
- [01-phase-1-audit-2026-05-24.md](06-security/01-phase-1-audit-2026-05-24.md) — Phase 1 전체 감사 리포트
- [02-phase-3-stabilization-audit-2026-05-25.md](06-security/02-phase-3-stabilization-audit-2026-05-25.md) — Phase 3 안정화 감사 (14 페네스트)

## 07-testing/ — 테스트 전략/결과
- [01-engine-compatibility-matrix.md](07-testing/01-engine-compatibility-matrix.md) — 게임 엔진 호환성 매트릭스 (Phaser/Pixi/Three.js)

## 11-archive/ — 월별 작업 로그
- [2026-05.md](11-archive/2026-05.md) — 2026년 5월
- [2026-08.md](11-archive/2026-08.md) — 2026년 8월 (아키텍처 검토 반영)

## 13-troubleshooting/ — 트러블슈팅
- [index.md](13-troubleshooting/index.md) — TS 인덱스 테이블
- [entries.md](13-troubleshooting/entries.md) — 상세 엔트리

---

## 예전 문서 위치 기록

당시 사용하던 파일의 위치다. 현재 제품의 기준은 [위 안내](#현재-문서를-찾는-순서)를 따른다.

| 카테고리 | SSOT 위치 |
|---------|-----------|
| 정책 결정 | `docs/03-policy/01-policy-registry.md` |
| 정책 요약 | `docs/03-policy/_digest.md` |
| 반복 실수 | `.claude/rules/known-mistakes.md` |
| 트러블슈팅 | `docs/13-troubleshooting/entries.md` |
| 기술 함정 | `.claude/memory/tech-gotchas.md` |
| 보안 규칙 | `.claude/rules/security.md` |
| 요구사항 | `docs/04-planning/01-prd.md` |
| 로드맵 | `docs/04-planning/02-roadmap.md` |
| 아키텍처 결정 | `docs/02-decisions/adr-*.md` |
| 진행상황 | `docs/10-session/current-phase.md` |
| 이벤트 기록 | `events/YYYY-MM.jsonl` |
