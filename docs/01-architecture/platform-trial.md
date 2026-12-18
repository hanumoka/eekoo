# 독립 앱 플랫폼 로컬 시험

## 회원 프로필과 Admin 웹을 함께 확인하기

로컬 실행에는 Node.js 24, pnpm과 Docker가 필요하다. 아래 [실행](#실행) 절의 1~3단계로 서버를 시작한다. 커뮤니티 웹과 Admin 웹은 각각 React 19·TypeScript·Vite 7로 빌드하며, 같은 NestJS 11·Express 5 API와 PostgreSQL 17을 사용한다.

1. 일반 창에서 `http://localhost:4300/profile`을 열고 ‘로그인하고 프로필 열기’를 누른다. 모의 Google 로그인에서 일반 회원 `alice@test.com`을 선택한 뒤 활동명을 저장한다.
2. 시크릿 창에서 `http://localhost:4300/admin/`을 열고 ‘이메일로 로그인’에서 `admin@test.com`과 개발용 비밀번호를 입력한다. ‘회원 조회와 이용 정지’에서 회원의 계정 이메일 또는 방금 저장한 활동명을 찾는다. `pnpm platform:setup`과 `pnpm platform:dev`는 로컬 시험 모드에서 이 운영자를 준비한다. 이미 설정한 비밀번호는 유지한다.
3. 일반 창에서 활동명을 바꾼 뒤 시크릿 창에서 새 활동명으로 검색한다. 같은 회원 ID에 새 이름이 나오면 두 화면이 같은 회원을 읽은 것이다. 일반 창에서 Admin 주소를 열면 운영자 전용 안내가 나온다.
4. 일반 창의 ‘내 프로필 → 내 스튜디오’에서 ‘스튜디오 만들기’를 누른다. 이름을 입력하고 ‘만들기’를 누르면 해당 팀에 ‘관리자’와 ‘1명’이 보인다. 두 번째 팀도 만든 뒤 첫 팀의 이름만 바꾸고 새로고침한다. 두 팀의 이름과 내 활동명이 각각 유지되는지 확인한다.
5. 일반 창에서 Admin 웹을 다시 연다. 스튜디오를 만든 후에도 회원 조회는 거부된다. 시크릿 창에서 클라이언트 웹의 ‘내 프로필’을 열면 방금 만든 두 팀이 운영자의 목록에 나타나지 않는다.
6. 일반 창의 ‘내 계정 → 계정 탈퇴’에서 마지막 구성원인 팀의 활동 종료 안내를 확인한다. 확인을 마치면 탈퇴하지 않고 프로필로 돌아간다.

스튜디오를 만들 때 프로젝트나 게임은 생기지 않는다. 이 시험판에서 팀을 관리하는 기능은 이름 변경까지다. 동료 초대와 관리자 승계 화면은 아직 없다. `node scripts/platform-web-check.mjs studios`는 별도 DB에 다른 팀의 일반 구성원인 경우도 마련해 권한과 탈퇴 안내를 검사한다.

두 창에 같은 계정이 보이면 일반 창과 시크릿 창을 구분해 각각 다시 로그인한다. 화면이나 요청이 실패하면 `http://localhost:4300/v1/health`에서 서버 응답과 `testAuth` 값을 확인한다. 요청과 응답 형식은 [로컬 시험 API 계약](platform-api-trial.md)에 있다.

2026-11-06 추가: 기본앱 제공과 개인 웹 작업공간의 범위는 [ADR-0048](../02-decisions/0048-default-apps-and-web-workspace.md)을 따른다.

## 기본앱과 카테고리 확인

전제: 로컬 플랫폼과 DB가 실행 중이고 지정할 앱이 정상 검수·공개되어 있어야 한다. 실제 메모장을 새 앱으로 재등록하지 않는다.

1. 운영 관리 → 앱 운영에서 기존 메모장의 앱 ID를 확인한다. ‘앱 구분’을 기본앱으로 바꾸고 사유를 입력한다.
2. 기존 계정과 별도 계정에서 내 앱을 연다. 별도 추가 없이 기본앱이 보이며 최초 실행에는 동의가 필요한지 확인한다.
3. Store·내 앱에서 기본앱/개발자 앱과 생산성/학습/도구/게임을 함께 선택한다.
4. 내 앱 상세에서 기본앱을 숨긴다. 같은 계정의 다른 브라우저에도 숨김이 반영되고 다른 계정에는 남아 있어야 한다.
5. Store 상세의 ‘내 앱에 표시’로 복원한 뒤 기존 메모를 확인한다. 앱 ID·데이터·동의는 그대로여야 한다.

완료 확인: 운영 이력, 두 계정의 목록, 기존 서버 메모 보존을 확인한다. 실패 시 앱을 삭제·재등록하거나 DB를 초기화하지 말고 앱 ID·제공 구분·공개/중지 상태·계정별 숨김을 확인한다. revision 충돌은 새로고침 후 현재 상태를 읽고 재시도한다. 독립 검증은 `node scripts/platform-web-check.mjs cloud-notes`로 실행한다.

바탕화면 배치·배경은 [작업공간 동기화](workspace.md)로 계정별 서버에 저장한다. 서버 메모·내 앱·기본앱 숨김도 서버 DB에 저장한다. 창 배치는 사용자가 명시적으로 저장·복원하며 앱 내부 미저장 내용의 복구와 구분한다.

## 기존 로컬 시험 안내

2026-11-06 추가: [Freedoom 게임 예제](../../examples/freedoom/README.md)로 일반 개발자 등록·검수·공개·사용자 플레이를 확인한다. 앱 격리를 유지하는 Wasm 실행 결정은 [ADR-0047](../02-decisions/0047-wasm-freedoom-store-example.md)을 따른다. 독립 게임 시험은 `node scripts/platform-web-check.mjs freedoom`이며 전체 웹 시험에도 포함된다.

2026-11-05 추가: 메모 앱 1.1.0의 서버 저장·기존 로컬 메모 이전·여러 브라우저 확인은 [개인 저장 사용법](personal-storage.md)을 따른다. 플랫폼 PostgreSQL에 개인 데이터를 저장하며 별도 Google Drive 계정은 필요하지 않다.

대상: 소유자와 구현 담당자. 마지막 검토: 2026-11-03. 제품 정책은 zm-docs가 정본이며 구현 선택은 [ADR-0042](../02-decisions/0042-platform-rebuild-local-trial.md)와 [이메일·바탕화면 ADR-0045](../02-decisions/0045-email-password-and-desktop-preferences.md), API는 [시험 계약](platform-api-trial.md)을 따른다.

현재는 [웹 우선 결정](https://github.com/hanumoka/zm-docs/blob/main/docs/governance/decisions/DEC-0148-zm-os-complete-web-before-android.md)에 따라 웹·BE·worker·SDK·CLI를 먼저 완성한다. Android 추가 구현·네이티브 빌드·설치·기기 시험은 웹 완료 후 진행한다. 기존 Android 코드는 보존한다. [웹 완료 검증 목록](web-completion-checklist.md)에서 웹에 필요한 실제 OAuth와 남은 조건을 확인한다.

## 실행

전제: Node.js 24, 저장소 지정 pnpm, 실행 중인 Docker. Git 기본 브랜치의 기존 POC와 새 플랫폼은 별도 프로그램이다.

1. `pnpm install`로 의존성을 설치한다.
2. `pnpm platform:setup`으로 이 작업 전용 PostgreSQL 컨테이너와 비밀 설정을 생성한다. 외부 서비스 계정이나 유료 자원은 만들지 않는다.
3. `pnpm platform:dev`로 API 4310, 자산 서버 4311, 개발 메일함 4312, worker, 웹 4300을 실행한다.
4. `http://localhost:4300`의 바탕화면에서 로그인 아이콘을 누른다. Store·내 앱·개발자·운영 기능도 시스템 앱 창으로 연다. 모의 Google·GitHub 로그인과 실제 인증 버튼은 별개다. 모의 owner는 운영자, alice·bob은 일반 사용자로 시작한다. 개발자 자격은 신청·운영자 승인으로 얻는다.
5. 개발자 공간에서 앱 ID를 생성하고 [CLI](../../packages/cli/README.md)로 번들을 만든다. 업로드→검사 완료→검수 제출→운영자 승인→소유자 공개 순서다. 운영자 승인은 자동 공개가 아니다.
6. Store에서 내 앱 추가·사전 동의·창 실행을 확인한다. 여러 앱을 함께 열고 제목 표시줄로 이동·최소화·최대화하며 오른쪽 아래에서 크기를 조절한다. 작업표시줄은 창 전환·복원을 제공하고 시작 메뉴에서 로그아웃한다. 최소화는 앱을 종료하지 않으며 닫기는 해당 실행만 종료한다. API 앱은 [외부 서버 예제](../../examples/README.md)의 별도 서버도 실행한다.

완료 확인: `/v1/health` 응답, 웹 Store, worker의 검증 상태, 두 종류 앱의 실행을 각각 확인한다. 화면이 보인다는 것만으로 실제 인증·Android 검증이 완료되지 않는다.

실패 대응: Docker 준비 실패는 Docker 상태와 15438 포트를 확인한다. 4300/4310/4311/4312 포트가 이미 사용 중이면 기존 자기 시험 프로세스를 종료한다. 앱 검사 실패는 버전의 오류를 확인한 뒤 CLI에서 수정·검증한다. 임의로 승인 상태나 공개 포인터를 DB에서 고치지 않는다.

종료: 실행 터미널에서 Ctrl+C로 자기 하위 프로세스를 종료한다. DB는 `pnpm platform:stop`으로 멈춘다. 시험 DB를 버릴 때만 `node scripts/platform-trial.mjs reset --confirm-trial-data`를 쓴다. 소유 label이 다른 컨테이너는 삭제하지 않는다. 이 reset은 이 도구의 컨테이너만 지우며 파일 저장 영역·브라우저 저장은 따로 남는다. 새 빈 DB로 시작해도 예전 파일이 공개되지는 않는다.

## 이메일 가입과 바탕화면 확인

전제는 위 서버 실행이다. 이메일 인증 메일은 외부로 발송하지 않는다.

1. 바탕화면의 로그인 아이콘을 두 번 클릭하거나 작업표시줄의 로그인 버튼을 누른다.
2. ‘이메일 회원가입’에서 주소와 만 19세 이상 확인을 입력하고 ‘가입 인증 메일 받기’를 누른다.
3. 화면의 ‘개발용 메일함 열기’ 또는 `http://localhost:4312`에서 받은 항목을 연다. 인증 화면에서 비밀번호와 확인 값을 설정한다. 15~128자이며 한글·공백을 사용할 수 있다.
4. 가입 완료 후 이메일과 비밀번호로 로그인한다. 내 계정에서 비밀번호 재인증·변경을, 로그인 화면의 ‘비밀번호 찾기’에서 재설정을 시험한다. 변경·재설정은 기존 로그인을 종료한다.
5. 바탕화면 아이콘을 끌어 배치하고 서버 저장을 확인한 뒤 새로고침한다. 로그인 사용자의 위치·배경은 계정별 서버에, 방문자는 이 브라우저에 저장된다. 우클릭으로 정렬·배치 초기화·배경 선택을 이용한다. 방향키는 선택, Alt+방향키는 이동, Enter는 실행, Shift+F10은 메뉴다.

완료 확인은 인증 전 로그인 거부, 인증 후 로그인 성공, 새로고침 뒤 배치 유지다. 링크가 만료·사용됐으면 다시 요청하고 메일함을 새로고침한다. 메일함 접속 실패 시 API 실행과 `ZM_TEST_AUTH=1`, 포트 4312를 확인한다. 배치가 저장되지 않으면 화면 안내를 확인하고 브라우저 저장 차단을 해제한다. 실제 이메일 발송·공개 운영·실제 OAuth 시험은 이 절차의 완료 범위가 아니다.

## 구성과 책임

| 구분 | 구현 | 책임 |
|---|---|---|
| 클라이언트 | React + Vite, `apps/client-web` | 게임 탐색, 회원 계정, 작품 관리와 격리된 실행 |
| 운영 Admin | React + Vite, `apps/admin-web` | 같은 세션과 API를 사용해 회원과 작품을 관리 |
| Dev Admin | React + Vite, `apps/dev-admin-web` | [개발 문서](dev-admin.md) 읽기 |
| Android FE | Expo + React Native WebView, `apps/android` | 신뢰 웹 호스트, 외부 브라우저 인증·단회 복귀 연결 |
| BE | TypeScript + NestJS, `apps/api` | 권한·동의·버전·검수·공개·사용자별 실행·탈퇴 |
| 작업 프로세스 | `apps/worker` | ZIP 검사·불변 파일 준비·프로필 및 개인 저장 삭제 작업 |
| 플랫폼 DB | 로컬 PostgreSQL 17 | 관계·유일 제약·감사·작업 상태·세션·앱별 개인 저장 |
| 파일 저장 | `.trial/files` | 비공개 업로드·revision별 준비 자원. HTTP 서버는 승인된 포인터와 실행 자격으로 접근 |
| 개발 도구 | 계약·SDK·호스트 브리지·CLI | 앱 생성·검사·패킹·독립 시험 호스트 |
| 인앱 BE·DB | 개발자 외부 서버 | 앱 업무 데이터. 플랫폼 DB와 공유하지 않음 |

웹 API에는 HttpOnly 세션과 CSRF를 사용한다. 인앱은 플랫폼 쿠키나 제공자 토큰을 받지 않으며 MessagePort의 정해진 SDK만 호출한다. 자산은 다른 origin에서 제공하고 iframe에는 `allow-scripts`만 부여한다. 불신 앱의 JavaScript가 항상 안전하거나 CPU 고갈이 완전히 방지된다는 보장은 없다.

현재 DB 변경은 PostgreSQL advisory transaction lock으로 직렬화한다. 로컬 상태 경쟁을 우선 검증하기 위한 선택이며 운영 처리량에 대한 검증은 없다. 높은 부하에 사용할 때는 모듈 분리·행별 잠금·부하 측정이 후속이다. API가 버전 업로드를 검사하며 worker가 다시 지문을 확인하고 준비한다. worker의 revision별 디렉터리와 DB 포인터를 분리해 이전 lease의 결과가 공개 자원을 덮어쓰지 못하게 한다.

## 검증과 범위

`pnpm --filter @zm/api test`는 별도 이름의 PostgreSQL DB와 HTTP 서버를 만들고 시험 후 제거한다. 실행 중인 화면용 DB를 초기화하지 않는다. SDK·호스트 브리지·CLI 시험은 각 패키지의 `test`를 사용한다. 전체 검사는 `pnpm type-check`, `pnpm lint`, `pnpm test`, `pnpm build`다. CLI 브라우저 재현은 `node packages/cli/e2e/dev-host.mjs`다.

단위/통합·브라우저 시험의 측정 결과는 [2026-11 작업 기록](../11-archive/2026-11.md)에 있다. 웹 완료에는 실제 Google·GitHub 계정 로그인을 포함한 웹 인수 근거가 필요하다. Android 설치·실행은 후속 단계의 별도 증거이며 웹 완료 조건으로 쓰지 않는다. 지금 웹 완료 판정은 내리지 않는다.

검수자는 제출된 불변 버전을 비공개로 실행하고 원본 ZIP을 인증된 다운로드 경로로 확인할 수 있다. 검수용 실행에 동의해야 하며 앱별 사용자 식별자와 호스트 로컬 저장을 일반 실행과 분리한다. 외부 서버에는 `isPreview`도 전달한다. 검수용 사용자 데이터가 외부 서버에 쓰인다면 탈퇴 시 그 별도 식별자에 대한 삭제 요청도 생성한다. 검수 통과는 광고·공개 사용자 콘텐츠 등 제외 기능이 없다는 운영자의 내용 확인까지 포함해야 한다. 자동 ZIP 검사는 그 판단을 대신하지 않는다.

## 웹 단계에서 남은 확인

- 실제 OAuth 작업은 소유자 요청으로 일시 보류했다. 재개 후 앱 설정·콜백·계정 연결·재인증을 확인한다. 제공자 화면의 계정 선택이 강한 재인증을 보장하는지도 확인해야 한다.
- 웹의 전체 수락 시나리오에 대한 최종 완료 판정과 재현 근거. 로컬 모의 제공자 시험과 실제 계정 로그인 시험을 합치지 않는다.
- 시험 DB 복원은 아래 독립 fixture 근거를 확인한다. 운영 백업·복원은 별도 단계다.

다음 항목은 웹 완료 이후다.

- Android SDK·기기 설치, 로그인 복귀·WebView 쿠키·격리·연결 단절 실측. 현재 계정에 결합한 단회 인증 시작·교환과 WebView 탐색 패치는 보존하며 전용 추가 구현·시험은 재개하지 않는다.
- 운영 공급자·보관 기간·백업/복원·성능 목표·기기별 삭제 확인. 현재 시험 수치는 운영 기본값이 아니다.

탈퇴 상태의 `platformStatus=completed`는 시험 DB의 로그인 식별자·내 앱·동의·프로필·공통 개인 서버 저장 내용을 정리한 상태다. 감사·탈퇴·외부 삭제 연결용 내부 식별자는 남는다. 다른 기기, 브라우저의 물리 저장, 외부 DB, 운영 백업까지 삭제 완료했다는 뜻이 아니다. 외부 삭제는 `developer_reported_completed`로 개발자의 보고임을 구분한다.

## 실제 인증 설정

등록 값·로컬 파일 적용·실제 시험 시나리오는 [실제 웹 로그인 설정](web-oauth-local.md)을 따른다. 2026-11-02 로컬 점검에서 키를 찾지 못했고 제공자 콘솔의 기존 등록 여부는 확인하지 않았다.

API 환경에 `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET`을 비공개로 설정한다. 실제 값은 문서·코드·로그에 넣지 않는다. 콜백은 각각 `http://localhost:4300/v1/auth/google/callback`, `http://localhost:4300/v1/auth/github/callback`이다. 제공자에 등록한 URL과 정확히 같아야 한다. 설정이 없으면 실제 로그인은 503을 반환한다.

초기 운영자는 실제 인증을 마친 기존 계정을 로컬 배포 담당자가 지정한다. `pnpm --filter @zm/api admin list`로 계정 ID·상태·연결 제공자를 확인하고 `admin grant <계정 UUID>`로 부여하거나 `admin revoke <계정 UUID>`로 회수한다. 마지막 활성 운영자 회수와 비활성 계정 부여는 거부한다. 이 명령은 로컬 DB 관리 자격이 있는 실행자만 쓸 수 있고 작업을 감사 이력에 남긴다. 공개 가입 API에 운영자 역할 입력을 열지 않으며 모의 owner를 실제 제공자 계정으로 바꾸지 않는다.

Android 시험 환경은 [Android 안내](../../apps/android/README.md)를 따른다. WebView 라이브러리의 프레임 정보 전달 및 탐색 검사 무응답 차단을 최소 패치로 고정했다. 패치의 Java 컴파일·실제 탐색은 Android SDK와 기기가 있어야 검증할 수 있다. 기기에서 localhost를 사용할 때 웹·자산·외부 API 포트를 각각 연결해야 한다.

참고한 공식 문서: [NestJS 시작](https://docs.nestjs.com/first-steps), [Google 웹 서버 OAuth](https://developers.google.com/identity/protocols/oauth2/web-server), [GitHub OAuth](https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/authorizing-oauth-apps), [Expo WebView](https://docs.expo.dev/versions/latest/sdk/webview/).

## 독립 웹 흐름 시험

전제: `pnpm install`과 `pnpm platform:setup`, 클라이언트 14600·Admin 14602·API 14610·자산 14611·개발 메일함 14612 포트가 비어 있어야 한다. 기본 브라우저는 Windows의 Edge이며 Linux에서는 `pnpm --filter @zm/client-web exec playwright install --with-deps chromium` 후 `PLAYWRIGHT_CHANNEL=chromium`을 환경변수로 지정한다.

1. `pnpm test:web-flows`를 실행한다. 부분 확인은 `node scripts/platform-web-check.mjs` 뒤에 `studios`, `external-deletion`, `moderation`, `runner-lifecycle`, `desktop`, `desktop-icons`, `email-auth` 중 하나를 지정한다.
2. 도구는 trial 컨테이너의 소유 label을 확인하고 무작위 `zmwebui_` DB·임시 파일·자기 서버를 만든다. 기존 `zmtrial`·`.trial/files`를 초기화하지 않는다. 외부 삭제 8개·검수 표본 5개·실행 화면 2개 확인을 같은 전용 환경에서 실행한다. 마지막 시험은 실제 FE와 합성 HTTP 응답으로 초기 실행 40회와 후속 문서 이동을 확인한다.
3. `apps/client-web/e2e-out/`의 실행별 `result.json`과 스크린샷을 확인한다. 조회 자격은 스크린샷에서 가리고 원문 오류 로그를 출력하지 않는다. CI는 결과 JSON만 보관한다.

완료 확인: 명령 exit 0, 각 실행 결과의 `completed:true`, 브라우저 오류 0, 자기 자원 정리 안내를 확인한다. 브라우저 표본은 모의 소셜 로그인·로컬 이메일 인증 또는 합성 응답을 사용하며 실제 OAuth·운영 앱 검수·실제 외부 삭제를 대신하지 않는다.

실패 대응: 실패 코드와 마지막 통과 단계·가려진 로컬 스크린샷으로 확인한다. 비밀이 포함될 수 있는 Playwright 원문 오류·trace는 공개 로그에 추가하지 않는다. 실행기는 성공·실패 시 자기가 만든 DB·파일·서버만 정리하며 정리 실패도 비정상 종료한다. 브라우저 시작 실패의 정리도 시험했다. 프로세스 강제 종료나 OS 장애 뒤 정리 완료까지 보장하는 것은 아니다.

## 별도 시험 데이터의 복구 확인

전제: `platform:setup`의 소유 label을 가진 PostgreSQL 컨테이너가 실행 중이고 로컬 설정·의존성이 준비되어 있어야 한다.

1. `pnpm platform:recovery`를 실행한다. 도구는 무작위 전용 DB와 임시 파일 영역에 두 앱 버전 fixture를 만들고 쓰는 프로세스를 멈춘다. 기존 화면용 `zmtrial`과 `.trial/files`는 백업·삭제 대상으로 사용하지 않는다.
2. DB dump와 파일 SHA256 목록을 함께 만들고 새 DB·폴더에 복원한다. 손상·누락, 기존 대상 덮어쓰기, 복원 실패의 정리와 새 대상 재시도를 시험한다.
3. 복원 DB에서 HTTP 실행·원본 ZIP·준비 HTML을 확인한다. 승인된 이전 버전 공개 시 신규 실행과 기존 실행의 버전이 각각 올바른지 확인한다.

완료 확인: 명령 exit 0과 `.trial/recovery-report.json`의 `ok:true`. 보고서는 성공 및 자기 시험 자원 정리 후 기록한다. 기본 단위 시험은 `pnpm test:recovery`, 실제 통합은 `ZM_RECOVERY_INTEGRATION=1` 환경변수로 같은 명령을 실행한다. CI에도 실제 통합을 연결했다.

실패 대응: 도구가 만든 DB·폴더만 정리한다. 실행 시작 시 과거 성공 보고서를 제거하므로 실패를 이전 성공으로 해석하지 않는다. 실패 원인을 확인한 뒤 새 무작위 대상으로 재실행하며, 일반 사용 DB를 수동 초기화하지 않는다. 이는 정지한 시험 fixture의 복원 검증이며 운영 중 백업의 일관성·RPO/RTO·키 복구·스키마 downgrade·외부 앱 DB 복구를 보장하지 않는다.
