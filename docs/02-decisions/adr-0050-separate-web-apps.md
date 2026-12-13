---
number: "0050"
title: 세 웹의 독립 빌드와 공통 API
status: accepted
date: 2026-12-12
author: hanumoka
related: [ADR-0042]
implementation: done
measured_at: 2734842 (2026-12-12)
---

# ADR-0050 — 세 웹의 독립 빌드와 공통 API

대상은 개발·운영 담당자다. 2026-12-12에 검토했다. 분리 전 `main@3cd035c`에서는 한 Vite 프로젝트가 세 화면을 빌드했다. [zm-docs DEC-0306](https://github.com/hanumoka/zm-docs/blob/main/docs/governance/decisions/DEC-0306-zm-os-three-react-apps-and-one-api.md)에 따라 [2734842](https://github.com/hanumoka/eekoo/commit/2734842b15b4b15e9e3892ff7bc5a7ae201525dd)에서 세 앱의 빌드를 분리했다. 통합 주소와 서비스 API는 유지했다.

## 앱과 요청 경로

| 주소 | 로컬 통합 실행 시 연결 대상 | 배포할 때 사용할 파일 |
|---|---|---|
| `/`, `/profile`, `/preview` 등 | 클라이언트 4300 | `apps/client-web/dist` |
| `/admin/` | 운영 Admin 4302 | `apps/admin-web/dist`를 `/admin/`에 연결 |
| `/dev-admin`, `/dev-admin/` | 개발 문서 4303 | `apps/dev-admin-web/dist` 및 로컬 문서 조회 기능 |
| `/v1` | 공통 API 4310 | `apps/api` |

로컬에서 클라이언트의 Vite 서버가 경로별 요청을 각 앱과 API로 전달한다. 운영 Admin은 같은 웹 주소로 접근해야 쿠키와 로그인 복귀 경로가 유지된다. 운영자 권한은 API에서 확인한다. 직접 배포할 때도 정적 파일과 각 앱의 HTML 진입점을 해당 경로에 연결한다. `/admin/`과 `/v1`을 클라이언트의 기본 HTML 처리보다 먼저 적용한다.

Dev Admin은 로컬 문서만 읽는다. 공개 웹 배포에는 개발 문서 앱과 조회 경로를 포함하지 않는다. 정적 파일만으로 문서를 조회할 수 없으며 [로컬 실행 절차](../01-architecture/dev-admin.md)를 따른다.

공통 컴포넌트와 화면 이동은 `@zm/ui`, 스타일·글꼴·이미지는 `@zm/design-system`, 서비스 요청은 `@zm/api-client`, 요청과 응답의 공통 타입은 `@zm/platform-contracts`에서 관리한다. 앱 사이에 소스 파일을 직접 가져오지 않는다.

## 검증과 복구

1. Node.js 24에서 `pnpm install --frozen-lockfile` 후 `pnpm web:build`를 실행한다. 세 앱의 `dist/index.html`과 각 경로 아래의 정적 파일을 확인한다.
2. `pnpm test:web-apps`로 빌드한 세 앱의 경로와 문서 조회 제한을 검사한다. `pnpm web:preview`로 직접 확인할 수도 있다.
3. [로컬 시험 환경](../01-architecture/platform-trial.md)을 준비한 뒤 `pnpm test:web-flows`로 로그인, 운영자 접근과 게임 실행을 검사한다. 별도 작업 폴더에서는 기존 시험 DB 설정 파일 위치를 `ZM_WEB_TEST_CONFIG`로 지정할 수 있다. 시험은 별도 데이터베이스와 파일 경로를 사용한다.
4. HTML 대신 다른 앱이 보이면 요청 경로와 각 앱의 Vite base를 확인한다. 로그인만 실패하면 통합 주소와 API의 WEB_ORIGIN을 확인한다. 앱 하나에서 문제가 생기면 해당 앱의 마지막 검증본과 경로 설정을 함께 복원한다.
