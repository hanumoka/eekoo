# 기능별 구현과 시험

소유자와 개발·시험 담당자가 기능 하나를 바꿀 때 어떤 코드와 시험을 확인할지 찾는 표다. 2026-12-19에 검토했다. 스튜디오, 프로젝트, 팀원 모집, 탐색에서 먼저 적용한다.

[문서 안내](../README.md) · [로컬 실행 방법](platform-trial.md) · [API 명세](platform-api-trial.md) · [사용자 시험](first-release-study.md)

## 무엇을 확인할까?

기능 이름은 허브 `docs/projects/eekoo/requirements.md`의 ‘기능별 인수 조건’에서 가져온다. 같은 이름으로 `architecture.md`의 업무 관계와 근거를 찾는다. ‘후보’인 항목은 구현이 있어도 검토 대상이다. 이 표는 구현 위치를 가리킨다. 실제 통과 여부는 시험한 제품 버전과 함께 허브의 날짜별 기록에 남긴다.

| 기능 | 화면 | API 명세 | 구현 | 시험 |
|---|---|---|---|---|
| `studio-search` | `/studios` | `GET /studios?q=` | [목록](../../apps/client-web/src/GameList.tsx) · [공개 범위](../../apps/api/src/projects.ts) | [동명 팀과 비공개 전환](../../apps/api/test/launch.test.ts) · [해산 전후의 목록](../../apps/client-web/e2e/studio-transfer.mjs) |
| `project-intro` | `/projects/:id/intro` | `GET /projects/:id/:section` | [공개 글](../../apps/client-web/src/ProjectPages.tsx) · [현재 공개 상태](../../apps/api/src/projects.ts) | [소개 전후와 지원 내용](../../apps/client-web/e2e/projects.mjs) |
| `recruit-role` | `/recruit` | `GET /recruitment-roles` · `GET /projects?section=recruit&roleId=` | [역할 선택](../../apps/client-web/src/GameList.tsx) · [역할 목록](../../apps/api/src/recruitment-roles.ts) · [모집 글 조회](../../apps/api/src/projects.ts) | [역할 없는 글과 역할 변경](../../apps/client-web/e2e/recruitment-roles.mjs) |
| `explore-purpose` | `/` · `/explore` | `GET /projects?section=intro&q=` · `GET /projects?section=recruit&roleId=` · `GET /games?q=` | [홈 검색](../../apps/client-web/src/CommunityLayout.tsx) · [목적 변경](../../apps/client-web/src/GameList.tsx) · [소개와 모집](../../apps/api/src/projects.ts) · [게임](../../apps/api/src/apps.ts) | [같은 검색어로 목적 변경](../../apps/client-web/e2e/community.mjs) |

## 두 작업 브랜치를 함께 확인하려면

첫 적용본은 제품 `feat/ek-launch`와 문서 허브 `eekoo-launch`를 함께 사용한다. 공개 제품 저장소에는 허브의 원문이 들어 있지 않다. 허브를 읽을 수 있는 사람은 아래 순서로 확인한다.

1. Node.js 24와 pnpm을 준비하고 제품 루트에서 `pnpm install --frozen-lockfile`을 실행한다.
2. PowerShell에서 아래 명령을 실행한다. 제품 폴더 옆에 허브 작업 폴더 `zm-docs`가 있는 예다. 다른 위치에 있다면 첫 줄의 경로를 허브 작업 폴더로 바꾼다.

   ```powershell
   $env:ZM_DOCS_ROOT = (Resolve-Path -LiteralPath '../zm-docs' -ErrorAction Stop).Path
   git branch --show-current
   git -C $env:ZM_DOCS_ROOT branch --show-current
   pnpm --filter @zm/dev-admin-web docs:check community.mjs
   ```

3. 두 브랜치 이름을 확인한다. 첫 적용본에서는 기능 네 개를 검사하고 `community.mjs`를 사용하는 `explore-purpose` 하나를 표시한다. 원문을 찾지 못하거나 [문서 관리 결정](http://localhost:4300/dev-admin/#history/DEC-0393)이 열리지 않으면 허브 폴더와 브랜치를 확인한다. 실행 중인 [개발 문서 화면](dev-admin.md)에도 경로 변경을 적용하려면 같은 셸에서 다시 시작한다.

## 변경할 때

1. [두 작업 브랜치](#두-작업-브랜치를-함께-확인하려면)를 준비한다. `ZM_DOCS_ROOT`를 지정하지 않으면 제품 저장소 옆의 `zm-docs`에서 원문을 읽는다.
2. 허브에서 인수 조건과 계약을 확인하고 업무 관계표의 근거 칸에 ‘인수 조건 · 기능 이름’을 링크한다. 같은 기능에 관계가 여러 개면 각각 연결한다. 제품 표에서 기능마다 한 행을 쓴다. 화면과 API는 위처럼 코드 형식으로 적고 구현과 시험은 이 문서에서 출발하는 상대 링크로 적는다. API는 공통 접두어 `/v1`을 빼고 명세의 메서드와 경로를 그대로 쓴다.
3. 제품 루트에서 `pnpm --filter @zm/dev-admin-web docs:check`를 실행한다. `docs:check studio-search`처럼 마지막에 이름을 주면 해당 기능을, `docs:check projects.ts`처럼 파일명을 주면 관련된 기능을 찾는다. 검색할 때도 표 전체를 검사한다.
4. 검사에서 원문이 없다고 나오면 먼저 두 작업 폴더를 확인한다. 누락된 계약 절, 업무 관계, API 명세나 파일을 고친 뒤 다시 실행한다. 성공하면 해당 기능의 조건, 관계와 상태, 확인할 화면·API·파일이 표시된다.
5. 검사기는 문장 의미나 코드 동작을 판정하지 않는다. 아래 시험을 실행하고 실제 결과를 인수 조건과 대조한다. 예를 들어 역할을 고르지 않은 모집 글이 설명 검색에서 사라지면 역할 조건과 검색 조건을 따로 점검한다.

## 관련 시험을 실행하려면

[로컬 시험 환경](platform-trial.md)을 준비하고 PostgreSQL 컨테이너가 동작하는지 확인한다. 제품 루트에서 관련 명령을 한 번에 하나씩 실행한다. 각 웹 시험은 독립된 시험 환경을 사용한다.

| 확인할 일 | 실행 명령 |
|---|---|
| 스튜디오 검색과 공개 여부 | `pnpm --filter @zm/api exec node --import tsx --test test/launch.test.ts` |
| 개인 프로젝트 운영을 팀에 맡긴 뒤 해산 | `node scripts/platform-web-check.mjs personal` |
| 프로젝트 소개와 모집 글 | `node scripts/platform-web-check.mjs projects` |
| 역할별 모집 검색 | `node scripts/platform-web-check.mjs roles` |
| 홈과 목적별 검색 | `node scripts/platform-web-check.mjs community` |

성공하면 통과한 시나리오와 시험 환경 정리 결과를 확인한다. 실패하면 실패 단계, 입력과 예상 결과, 실제 결과를 기록한다. 시험 환경이 남았다면 해당 시험이 만든 자원부터 확인한다. 로컬 검토 데이터를 초기화하지 않는다.
