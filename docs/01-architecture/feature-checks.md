# 기능별 구현과 시험

소유자와 개발·시험 담당자가 기능 하나를 바꿀 때 어떤 코드와 시험을 확인할지 찾는 표다. 2026-12-19에 검토했다. 스튜디오, 프로젝트, 팀원 모집, 탐색에서 먼저 적용한다.

[문서 안내](../README.md) · [로컬 실행 방법](platform-trial.md) · [API 명세](platform-api-trial.md) · [사용자 시험](first-release-study.md)

## 무엇을 확인할까?

기능 이름은 허브 `docs/projects/eekoo/requirements.md`의 ‘기능별 인수 조건’에서 가져온다. 같은 이름으로 `architecture.md`의 업무 관계와 근거를 찾는다. ‘후보’인 항목은 구현이 있어도 검토 대상이다. 이 표는 구현 위치를 가리킨다. 실제 통과 여부는 시험한 제품 버전과 함께 허브의 날짜별 기록에 남긴다.

| 기능 | 화면 | API 명세 | 구현 | 시험 |
|---|---|---|---|---|
| `studio-search` | `/studios` | `GET /studios?q=` | [목록](../../apps/client-web/src/GameList.tsx) · [공개 범위](../../apps/api/src/projects.ts) | [동명 팀과 비공개 전환](../../apps/api/test/launch.test.ts) · [해산 전후의 목록](../../apps/client-web/e2e/studio-transfer.mjs) |
| `project-intro` | `/projects/:id/intro` | `GET /projects/:id/:section` | [공개 글](../../apps/client-web/src/ProjectPages.tsx) · [현재 공개 상태](../../apps/api/src/projects.ts) | [소개 전후와 지원 내용](../../apps/client-web/e2e/projects.mjs) |
| `recruit-role` | `/my/projects/:id` · `/recruit` | `PUT /me/projects/:id/:section` · `GET /recruitment-roles` · `GET /projects?section=recruit&roleId=` | [선택 상한](../../apps/client-web/src/ProjectPages.tsx) · [역할 선택](../../apps/client-web/src/GameList.tsx) · [역할 목록](../../apps/api/src/recruitment-roles.ts) · [모집 글 조회](../../apps/api/src/projects.ts) | [초기 목록과 선택 개수](../../apps/api/test/withdrawal.test.ts) · [역할 없는 글과 역할 변경](../../apps/client-web/e2e/recruitment-roles.mjs) |
| `explore-purpose` | `/` · `/explore` | `GET /projects?section=intro&q=` · `GET /projects?section=recruit&roleId=` · `GET /games?q=` | [홈 검색](../../apps/client-web/src/CommunityLayout.tsx) · [목적 변경](../../apps/client-web/src/GameList.tsx) · [소개와 모집](../../apps/api/src/projects.ts) · [게임](../../apps/api/src/apps.ts) | [같은 검색어로 목적 변경](../../apps/client-web/e2e/community.mjs) |
| `recruit-write` | `/my/projects/:id` | `GET /me/projects/:id` · `PUT /me/projects/:id/:section` | [글 편집](../../apps/client-web/src/ProjectPages.tsx) · [관리 화면](../../apps/client-web/src/Projects.tsx) · [저장 권한](../../apps/api/src/projects.ts) | [작성과 관리자 교체](../../apps/api/test/launch.test.ts) |
| `project-crosslink` | `/projects/:id/intro` · `/projects/:id/recruit` | `GET /projects/:id/:section` | [두 글의 링크](../../apps/client-web/src/ProjectPages.tsx) · [공개 글 조회](../../apps/api/src/projects.ts) | [소개와 모집 글 이동](../../apps/client-web/e2e/projects.mjs) · [이전 주소와 공개 상태](../../apps/api/test/launch.test.ts) |
| `recruit-apply` | `/projects/:id/recruit` · `/my/activity` | `GET /me/projects/:id/access/:section` · `POST /me/projects/:id/applications` · `GET /me/projects/activity` | [지원 화면](../../apps/client-web/src/ProjectPages.tsx) · [내 활동](../../apps/client-web/src/ProjectTasks.tsx) · [지원 접수](../../apps/api/src/projects.ts) | [로그인과 지원](../../apps/client-web/e2e/projects.mjs) · [지원과 참여 구분](../../apps/api/test/withdrawal.test.ts) |
| `application-replies` | `/my/activity` · `/my/projects/:id/applications/:applicationId` | `GET /me/projects/activity` · `GET /me/projects/:id/applications/:applicationId` · `POST /me/projects/:id/applications/:applicationId/replies` | [내 활동](../../apps/client-web/src/ProjectTasks.tsx) · [대화 화면](../../apps/client-web/src/ApplicationConversation.tsx) · [지원별 대화](../../apps/api/src/application-discussions.ts) | [비공개 답장과 재방문](../../apps/client-web/e2e/projects.mjs) · [관리자 승계](../../apps/api/test/launch.test.ts) · [지원별 접근](../../apps/api/test/withdrawal.test.ts) |
| `personal-join` | `/my/projects/:id/applications/:applicationId` · `/my/projects/:id` | `POST /me/projects/:id/join-requests` · `POST /me/projects/:id/join-requests/:requestId/:action` · `GET /me/projects/:id` | [참여 신청](../../apps/client-web/src/Participation.tsx) · [승인](../../apps/api/src/project-approval.ts) | [개인 프로젝트 작업](../../apps/client-web/e2e/personal-join.mjs) · [합류 전후 접근](../../apps/api/test/withdrawal.test.ts) |
| `project-transfer` | `/my/projects/:id` · `/profile` | `POST /me/projects/:id/transfer` · `POST /me/studios/:id/people` · `GET /me/projects/:id` | [전환 요청](../../apps/client-web/src/Projects.tsx) · [팀의 수락](../../apps/client-web/src/StudioPeople.tsx) · [운영 전환](../../apps/api/src/project-transfer.ts) | [기존 작업과 기여](../../apps/client-web/e2e/studio-transfer.mjs) · [전환 후 권한](../../apps/api/test/launch.test.ts) · [개인 원작 유지](../../apps/api/test/withdrawal.test.ts) |
| `project-invite` | `/my/projects/:id` · `/my/activity` | `GET /me/projects/activity` · `PUT /me/projects/:id/admission` · `POST /me/projects/:id/admission` · `POST /me/projects/:id/invitations/:inviteId` | [초대 관리](../../apps/client-web/src/ProjectAdmission.tsx) · [초대 응답](../../apps/api/src/project-admission.ts) · [대기 종료](../../apps/api/src/schema.sql) | [초대와 참여](../../apps/client-web/e2e/project-invitations.mjs) · [방식 변경](../../apps/api/test/launch.test.ts) |
| `studio-closure` | `/profile` · `/studios` · `/projects/:id/intro` | `POST /me/studios/:id/people` · `GET /studios?q=` · `GET /projects/:id/:section` | [해산](../../apps/client-web/src/StudioPeople.tsx) · [활동 종료](../../apps/api/src/studio-people.ts) · [공개 범위](../../apps/api/src/projects.ts) | [활동 종료 안내](../../apps/client-web/e2e/studio-transfer.mjs) · [해산 전후의 공개 범위](../../apps/api/test/launch.test.ts) |
| `intro-order` | `/explore` | `GET /projects?section=intro&q=` | [최초 공개와 정렬](../../apps/api/src/projects.ts) · [기존 이력](../../apps/api/src/schema.sql) | [초안과 재공개](../../apps/api/test/launch.test.ts) |
| `reenrollment` | `/account` · `/login` | `POST /me/withdrawal` · `POST /auth/email/complete` · `GET /auth/:provider/start` | [탈퇴 안내](../../apps/client-web/src/Account.tsx) · [등록](../../apps/api/src/platform.ts) · [제한 판정](../../apps/api/src/reenrollment.ts) · [로그인](../../apps/api/src/auth.ts) · [이메일](../../apps/api/src/email-auth.ts) · [만료 처리](../../apps/api/src/worker.ts) | [연결 수단과 만료](../../apps/api/test/withdrawal.test.ts) · [이메일 소유 확인](../../apps/api/test/email-auth.test.ts) |
| `game-network` | `/my/games/new` · `/admin/` | `POST /developer/apps/:id/version-uploads` · `POST /app-sessions` · `PUT /operator/apps/:id/availability` | [제작자 안내](../../apps/client-web/src/GameUpload.tsx) · [실행 설정](../../apps/api/src/assets.ts) · [운영 중지](../../apps/api/src/platform.ts) | [브라우저별 통신 확인](../../apps/client-web/e2e/realtime-block.mjs) · [게임 중지](../../apps/client-web/e2e/operator-stop.mjs) |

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

3. 두 브랜치 이름을 확인한다. 현재 두 표에서는 기능 15개를 검사하고 `community.mjs`를 사용하는 `explore-purpose` 하나를 표시한다. 원문을 찾지 못하거나 [문서 관리 결정](http://localhost:4300/dev-admin/#history/DEC-0393)이 열리지 않으면 허브 폴더와 브랜치를 확인한다. 실행 중인 [개발 문서 화면](dev-admin.md)에도 경로 변경을 적용하려면 같은 셸에서 다시 시작한다.

## 변경할 때

1. [두 작업 브랜치](#두-작업-브랜치를-함께-확인하려면)를 준비한다. `ZM_DOCS_ROOT`를 지정하지 않으면 제품 저장소 옆의 `zm-docs`에서 원문을 읽는다.
2. 허브에서 인수 조건과 계약을 확인하고 업무 관계표의 근거 칸에 ‘인수 조건 · 기능 이름’을 링크한다. 같은 기능에 관계가 여러 개면 각각 연결한다. 확정한 관계마다 해당 정책 절이나 유효한 결정도 같은 칸에서 연결한다. 제품 표에서 기능마다 한 행을 쓴다. 화면과 API는 위처럼 코드 형식으로 적고 구현과 시험은 이 문서에서 출발하는 상대 링크로 적는다. API는 공통 접두어 `/v1`을 빼고 명세의 메서드와 경로를 그대로 쓴다.
3. 제품 루트에서 `pnpm --filter @zm/dev-admin-web docs:check`를 실행한다. 마지막에 `recruit-write` 같은 이름이나 화면 경로, API, 구현·시험 파일명, 정책·계약 절 주소, 결정 번호를 붙이면 일치하는 기능을 표시한다. 검색할 때도 표 전체를 검사한다.
4. 검사에서 원문이 없다고 나오면 먼저 두 작업 폴더를 확인한다. 누락된 정책이나 결정, 계약 절, 업무 관계, API 명세나 파일을 고친 뒤 다시 실행한다. 성공하면 해당 기능의 조건, 관계와 상태, 정책과 결정, 확인할 화면·API·파일이 표시된다.
5. 검사기는 문장 의미나 코드 동작을 판정하지 않는다. 아래 시험을 실행하고 실제 결과를 인수 조건과 대조한다. 예를 들어 역할을 고르지 않은 모집 글이 설명 검색에서 사라지면 역할 조건과 검색 조건을 따로 점검한다.

## 시험 파일에서 정책을 찾으려면

1. `pnpm --filter @zm/dev-admin-web docs:check launch.test.ts`로 이 시험과 연결된 기능을 찾는다. 관리자 교체를 확인하려면 `recruit-write`의 통과 기준과 정책 절을 연다.
2. 반대로 `pnpm --filter @zm/dev-admin-web docs:check DEC-0395`로 같은 기능과 시험이 표시되는지 확인한다. `DEC-0394`는 팀을 검색하는 `studio-search`로 이어진다.
3. 연결이 보이지 않으면 허브 설계의 해당 관계에 근거와 기능 이름이 함께 있는지 확인한다. 후보나 미결 상태는 시험이 통과해도 자동으로 바뀌지 않는다.

## 관련 시험을 실행하려면

[로컬 시험 환경](platform-trial.md)을 준비하고 PostgreSQL 컨테이너가 동작하는지 확인한다. 제품 루트에서 관련 명령을 한 번에 하나씩 실행한다. 각 웹 시험은 독립된 시험 환경을 사용한다.

| 확인할 일 | 실행 명령 |
|---|---|
| 스튜디오 검색, 모집 권한, 프로젝트 공개와 참여 | `pnpm --filter @zm/api exec node --import tsx --test test/launch.test.ts test/withdrawal.test.ts` |
| 이메일 재가입 | `pnpm --filter @zm/api exec node --import tsx --test test/email-auth.test.ts` |
| 게임 통신 안내와 차단 범위 | `node scripts/platform-web-check.mjs realtime-block` |
| 위반 게임 중지 | `node scripts/platform-web-check.mjs operator-stop` |
| 외부 회원에게 보내는 초대와 응답 | `node scripts/platform-web-check.mjs invitations` |
| 개인 프로젝트 운영을 팀에 맡긴 뒤 해산 | `node scripts/platform-web-check.mjs personal` |
| 프로젝트 소개와 모집 글 | `node scripts/platform-web-check.mjs projects` |
| 역할별 모집 검색 | `node scripts/platform-web-check.mjs roles` |
| 홈과 목적별 검색 | `node scripts/platform-web-check.mjs community` |

성공하면 통과한 시나리오와 시험 환경 정리 결과를 확인한다. 실패하면 실패 단계, 입력과 예상 결과, 실제 결과를 기록한다. 시험 환경이 남았다면 해당 시험이 만든 자원부터 확인한다. 로컬 검토 데이터를 초기화하지 않는다.
