# 로컬 시험 API 계약

회원과 운영자의 계정 이메일은 앞뒤 공백을 제거하고 소문자로 저장한다. `GET /me`의 `emailAddress`와 Admin 회원 조회의 `emailAddress`가 이 값을 제공한다. Google 신규 가입에는 UserInfo의 `email_verified`가 참인 주소를 사용한다. GitHub는 인증한 주소 중 대표 주소를 우선한다. 기존 회원은 연결한 제공자의 사용자 식별자로 찾으며 주소가 같은 다른 회원을 자동으로 연결하지 않는다. [Google OpenID Connect](https://developers.google.com/identity/openid-connect/openid-connect) · [GitHub 이메일 API](https://docs.github.com/en/rest/users/emails#list-email-addresses-for-the-authenticated-user)

2026-12-03 추가: 게임 올리기 규칙을 zm-docs [DEC-0180](https://github.com/hanumoka/zm-docs/blob/main/docs/governance/decisions/DEC-0180-zm-os-members-submit-games-without-creator-approval.md)·DEC-0263·DEC-0264·DEC-0265에 맞췄다. 게임 등록·버전 제출·공개에 개발자 승인이 필요하지 않다. 버전은 두 단계로 올린다. 크기 한도 오류는 413 `BUNDLE_LIMIT_EXCEEDED`이며 응답에 넘은 한도 `limit`(`zipBytes`·`expandedBytes`·`fileBytes`·`files`·`pathLength`)과 알 수 있으면 문제 파일 `file`을 함께 준다. 한도 값은 API 시작 때 `ZM_GAME_MAX_ZIP_BYTES`·`ZM_GAME_MAX_EXPANDED_BYTES`·`ZM_GAME_MAX_FILE_BYTES`·`ZM_GAME_MAX_FILES`·`ZM_GAME_MAX_PATH_LENGTH`로 바꿀 수 있고, 없으면 500 MB·500 MB·200 MB·1,000개·240자다.

2026-11-05 추가: 개인 데이터의 SDK·HTTP 요청/응답·오류는 [개인 저장 계약](personal-storage.md#sdk와-http)을 따른다.

웹·SDK·BE 구현 담당자가 보는 로컬 시험 계약이다. 프로젝트 소유자가 관리한다. 2026-12-19에 프로젝트 검색과 게임 연결, 구독 소식, 결과물과 기여 표시, 협업 제안을 검토했다. 기본 계약은 ADR-0042에 있다.

API는 `/v1`, JSON을 반환한다. 오류는 `{code,message}`와 HTTP 400/401/403/404/409/413/429. 웹 same-origin 프록시를 통해 HttpOnly 쿠키를 사용하고 인증된 변경 요청은 `X-CSRF-Token`을 보낸다. GET `/me` 응답의 csrf를 사용한다. 이메일 인증의 모든 POST는 설정한 웹 Origin도 요구한다. 비밀번호·증명 규칙은 [ADR-0045](../02-decisions/0045-email-password-and-desktop-preferences.md)를 따른다. 직접 API 요청도 같은 권한 검사를 받는다. 배열 조회는 배열 자체를 반환한다.

| API | 입력 → 출력 |
|---|---|
| GET /health | `{ok:true, mode:'local-test'}` |
| POST /test/login | `{subject:'owner'|'alice'|'bob',provider:'google'|'github',ageConfirmed:true}` → UserView. loopback 시험 전용 |
| GET /auth/:provider/start | OAuth로 이동. 실제 설정이 없으면 503 |
| GET /me | `UserView`. 클라이언트의 `/profile`은 `profileName`을 읽는다. 아직 활동명을 저장하지 않은 회원은 `null`이다. |
| PUT /me/profile | `{profileName}` → `{profileName}`. 로그인한 회원 본인의 커뮤니티 활동명을 저장한다. 앞뒤 공백을 지우고 유니코드 코드 포인트 1~40개를 허용한다. 회원끼리 이름이 겹칠 수 있다. 게임에 표시하는 제작자 이름은 별도로 관리한다. |
| GET /me/studios | → `{userId, studios, contact?, invitations?}`. 로그인한 회원이 소속된 활동 중인 팀을 최근에 만든 순서로 돌려준다. 각 `StudioView`에는 `id`, `name`, `role`(`admin` 또는 `member`), `memberCount`, `revision`이 있다. |
| POST /me/studios/contact | `{enabled}`로 본인의 일회용 초대 번호를 만들거나 지운다. |
| GET, POST /me/studios/:id/people | 구성원이 명단을 조회한다. 관리자는 `action`으로 초대·취소(`invite`, `cancel`), 후임 지명·취소(`nominate`, `revoke`), 이름과 수정 번호를 확인한 해산(`end`)을 요청한다. 지명받은 구성원은 `succeed`와 `accept`로 답한다. 수락 즉시 권한이 넘어간다. `leave`는 본인의 구성원 번호가 필요하다. |
| POST /me/studios/:id/reply | 초대받은 회원만 `{id, accept}`로 팀 가입 여부를 정한다. |
| POST /me/studios | `{name, requestId}` → `StudioView`. 서버가 세션의 회원을 첫 관리자로 등록하면서 스튜디오를 만든다. 이름은 앞뒤 공백을 지우고 유니코드 코드 포인트 1~40개를 허용한다. 같은 회원이 같은 UUID와 이름으로 재시도하면 현재 소속과 권한을 다시 확인해 같은 팀을 돌려준다. 같은 UUID에 다른 이름을 보내면 409 `IDEMPOTENCY_CONFLICT`. |
| PUT /me/studios/:id | `{name, revision}` → `StudioView`. 해당 팀의 현재 관리자만 이름을 바꾼다. 일반 구성원은 403 `STUDIO_ADMIN_REQUIRED`, 소속되지 않았거나 활동을 종료한 팀은 404 `STUDIO_NOT_FOUND`, 수정 번호가 다르면 409 `REVISION_CONFLICT`. 서비스 운영 권한과 팀별 관리 권한은 별개다. |
| GET /me/projects | → `{userId, projects, sentApplications, joinRequests}`. 개인 운영, 소속 팀, 실제 참여 중 하나라도 해당하는 프로젝트를 한 번씩 돌려준다. `member`는 스튜디오 소속, `participant`는 프로젝트 참여, `canManage`는 관리 권한이다. `sentApplications`에는 본인이 보낸 지원을, `joinRequests`에는 본인의 대기 중이거나 거절된 참여 신청을 담는다. 지원하거나 신청한 것만으로 접근 권한을 주지 않는다. |
| POST /me/projects | `{owner, name, kind, requestId}` → `ProjectSummary`. 이름은 공백을 다듬어 1~60자, 종류는 `game`, `web`, `tool`, `other` 중 하나다. `personal`이면 로그인한 회원이 운영하고 참여한다. `studio`이면 현재 관리자만 `studioId`를 지정해 만든다. 같은 회원·UUID·내용으로 재시도하면 같은 프로젝트를 돌려준다. |
| 스튜디오 개설 옵션 | `memberMode` 기본값은 `free`다. `automatic`은 현재 구성원과 새로 가입하는 구성원을 참여자로 등록한다. `external`은 기본 `{allowed:false}`, 허용 시 `{allowed:true,mode}`다. 내외부 모두 `free`, `approval`, `invite`가 가능하다. |
| PUT, POST /me/projects/:id/admission | 관리자가 최신 `revision`으로 참여 조건을 바꾸거나(PUT), 목록에 있는 `id`와 `action`으로 초대·취소·해제·복귀(`invite`, `cancel`, `remove`, `restore`)를 요청한다(POST). |
| POST /me/projects/:id/invitations/:inviteId | 내 활동의 `invitations`에서 받은 초대에 `{accept}`로 답한다. 처리 시 수신자와 현재 참여 조건을 다시 확인한다. |
| POST /me/projects/:id/transfer | 개인 운영자가 `{action:"request",studioId,name}`으로 운영을 요청하거나 `{action:"cancel",id}`로 취소한다. 현재 관리자가 `/me/studios/:id/people`에서 `transfers`를 확인하고 `{action:"transfer",id,accept}`로 한 번만 처리한다. 전환 시 프로젝트와 참여자 번호는 유지하고 소개와 모집 글의 수정 번호를 올린다. |
| GET /me/projects/activity | [내 활동](platform-trial.md#동료에게-작업을-맡기고-내-활동에서-이어가기)에서 참여 프로젝트, 담당 작업, 보낸 지원(`sentApplications`), 받은 제안(`receivedProposals`)을 구분한다. 담당 작업은 최근에 바뀐 순으로 반환한다. 참여가 끝나면 그 프로젝트의 작업은 제외한다. |
| GET, PUT /me/collaboration | [새 협업 제안 받기](platform-trial.md#팀이-먼저-협업을-제안하기)는 처음에 꺼져 있다. 본인이 `{enabled,work,revision}`으로 저장한다. 맡고 싶은 일은 선택 사항이며 100자까지 쓴다. 수정 번호가 오래됐다면 409다. 프로필 기여 선택과 공유 링크에는 영향이 없다. |
| GET /me/projects/:id/candidates | 개인 운영자와 현재 스튜디오 관리자가 `q`로 활동명과 맡고 싶은 일을 검색한다. 제안을 받기로 한 회원의 활동명, 맡고 싶은 일, 회원 프로필 번호와 제안용 번호를 최대 20명씩 준다. 다음 목록은 `before`로 조회한다. 이미 참여하거나 제안을 받은 사람과 관리자는 제외한다. 외부 참여를 닫으면 해당 스튜디오 구성원만 보인다. |
| POST /me/projects/:id/proposals | `{candidateId,message,requestId}`로 1~500자의 제안을 보낸다. 제안용 번호는 수신 설정을 저장할 때마다 바뀐다. 보낼 때 검색 조건을 다시 확인한다. 같은 요청을 재시도하면 원래 번호를 돌려준다. 같은 프로젝트에서 같은 회원에게 새로 제안하면 409다. 관리자는 프로젝트 상세의 `proposals`에서 보낸 내역을 확인한다. |
| GET /me/projects/:id/proposals/:proposalId | 받은 사람과 현재 관리자만 본다. 최근 답장 30개와 현재 참여 상태를 반환한다. 이전 답장은 `before`에 순번을 넣어 조회한다. 수신을 꺼도 기존 대화는 유지한다. 수신자가 탈퇴하거나 개인 프로젝트의 운영자가 탈퇴하면 해당 제안과 답장을 지운다. |
| POST /me/projects/:id/proposals/:proposalId/replies | `{message,requestId}`로 답장한다. 서버는 수신자(`recipient`)와 관리자(`manager`)를 구분한다. 같은 회원의 지원 대화와 섞이지 않는다. 제안이나 답장으로 참여 신청, 승인, 초대, 합류를 처리하지 않는다. |
| POST /me/projects/:id/outputs | 웹 서비스와 개발 도구의 참여자나 관리자가 `{requestId,title,description,url}`로 결과물을 저장한다. 이름 80자, 설명 600자, 링크는 HTTPS 또는 `null`이다. 프로젝트 상세에서 참여자와 관리자만 `outputs`와 내부 기여 기록을 읽는다. |
| PUT /me/projects/:id/outputs/:outputId | 개인 운영자나 스튜디오 관리자가 `{published,revision}`으로 공개 여부를 정한다. 공개하려면 소개도 공개 중이어야 한다. 공개 소개에는 해당 결과물의 번호·이름·설명·링크만 담는다. |
| POST /me/projects/:id/outputs/:outputId/contributions | 현재 참여자가 `{requestId,work,taskId}`로 자신이 한 일을 200자까지 남긴다. `taskId`는 같은 프로젝트에서 본인이 맡아 완료한 작업의 번호 또는 `null`이다. 서버가 기여자를 정한다. |
| GET /me/portfolio | [내 포트폴리오 관리](platform-trial.md#공개한-결과와-내가-한-일을-포트폴리오에-연결하기)에서 회원 프로필 주소에 쓰는 번호, 공유 번호와 수정 번호, 자신의 기여별 선택과 현재 표시 가능 여부를 확인한다. |
| PUT /me/portfolio/contributions/:id | 본인이 `{selected,revision}`으로 선택한다. 소개와 해당 결과물 모두 공개한 경우에만 켜고, 숨길 때는 공개 상태를 요구하지 않는다. 기여 설명을 표시해도 작업 번호나 메모는 보이지 않는다. |
| PUT /me/portfolio/sharing | `{enabled,revision}`으로 외부 공유를 바꾼다. 해제하면 기존 주소를 폐기한다. 오래된 수정 번호로 공유나 기여를 바꾸면 409로 응답한다. |
| GET /members/:memberId, GET /portfolios/:shareId | 첫 주소는 로그인한 회원만, 두 번째 주소는 공유 중일 때만 로그인 없이 연다. 활동명, 선택한 기여와 해당 프로젝트·공개 결과물을 반환한다. 매번 계정과 공개 상태를 확인한다. |
| GET, PUT /me/projects/:id/subscription | 로그인한 회원의 선택을 조회하거나 `{subscribed}`로 바꾼다. 공개 소개가 있으면 결과물이 없어도 구독할 수 있다. 비공개로 바뀐 뒤에도 해제할 수 있다. 같은 값을 여러 번 보내도 선택은 하나만 남는다. |
| GET /me/projects/news | [구독 소식](platform-trial.md#프로젝트를-구독하고-공개-소식-모아-보기)에 표시할 프로젝트와 현재 공개 글을 반환한다. 등록이 늦은 글부터 20개씩 보낸다. 다음 목록은 `?before=<next 값>`으로 읽는다. |
| GET /me/projects/news/:newsId | 본인의 구독, 소개와 글의 공개 여부, 연결된 게임의 공개 조건, 운영자가 중지한 당시의 프로젝트를 목록과 똑같이 확인한다. 볼 수 없으면 제목이나 중지 사유 없이 404로 응답한다. |
| GET, POST /me/projects/:id/news | 개인 운영자와 스튜디오 관리자만 비공개 글을 포함한 관리 목록을 보거나 `{requestId,title,content}`로 공개한다. 제목은 한 줄 80자, 본문은 2,000자까지다. 같은 요청으로 글을 중복 등록하지 않는다. |
| PUT /me/projects/:id/news/:newsId | 관리자가 `{published,revision}`으로 글을 숨기거나 다시 공개한다. 다른 프로젝트의 글을 바꾸거나 예전 화면에서 변경을 덮어쓸 수 없다. 구독자에게 소식이 보이지 않는 기간에도 글을 숨길 수 있다. |
| GET /me/projects/:id | 위 목록에 포함되는 프로젝트의 `ProjectDetail`. 현재 참여자에게만 `work`에 해당 프로젝트의 참여자와 작업을 담는다. 개인 운영자와 현재 팀 관리자에게만 `pages`에 비공개 글까지, `applications`에 지원 번호, 지원자의 현재 활동명, 지원 내용, 답장 수와 마지막 발신자 구분을 제공한다. 개인 게임 프로젝트 운영자에게는 `gameLink`에 현재 연결한 게임 ID와 수정 번호, 선택할 수 있는 공개 게임 목록을 제공한다. |
| POST /me/projects/:id/tasks | 참여자가 `{requestId,title,description?,assigneeId}`로 등록한다. 작업 이름은 1~80자, 설명은 1,000자까지다. 담당자는 같은 프로젝트의 현재 참여 번호로 정한다. 같은 요청을 반복해도 작업을 한 번만 만든다. |
| GET /me/projects/:id/tasks/:taskId | 현재 참여자에게만 설명과 담당자, 진행 상태, 수정 번호와 최근 답장 30개를 준다. `?before=31`은 31번보다 앞선 답장 최대 30개다. 다른 프로젝트의 작업 번호나 참여가 끝난 계정에는 404로 응답한다. |
| PUT /me/projects/:id/tasks/:taskId | 담당자는 `{revision,state}`로 할 일(`todo`), 진행 중(`doing`), 완료(`done`)를 선택한다. 등록자나 담당자는 `{revision,assigneeId}`로 다시 배정한다. 담당자가 떠나면 배정을 해제하고 수정 번호를 올린다. 담당자가 없는 작업은 현재 참여자가 배정할 수 있다. 오래된 수정 번호는 409로 거부한다. |
| POST /me/projects/:id/tasks/:taskId/replies | 참여자가 `{requestId,message}`로 1~500자 답장을 보낸다. 같은 요청은 한 번만 기록한다. 답장은 진행 상태를 바꾸지 않는다. 담당자와 작성자를 표시할 때는 해당 프로젝트에서만 쓰는 참여 번호와 활동명을 사용한다. |
| PUT /me/projects/:id/game | `{gameId,revision}` → `{gameId,revision}`. 개인 게임 프로젝트를 운영하는 본인이 소유한 공개 게임만 한 개 연결한다. 이미 다른 프로젝트에 연결한 게임은 거부한다. `gameId`가 `null`이면 해제한다. 소개 수정 번호와 독립적으로 0부터 시작한다. 이전 번호로 저장하면 409 `REVISION_CONFLICT`를 돌려준다. |
| GET /recruitment-roles | 누구나 현재 사용 중인 공통 역할의 `{id,name}` 목록을 본다. 비어 있는 목록에만 [첫 역할 7개](platform-trial.md#공통-역할로-동료-찾기)를 넣는다. 기존 목록의 이름과 사용 여부는 유지한다. |
| GET·POST /operator/recruitment-roles | Eekoo 운영자만 중지한 역할을 포함해 `{id,name,active,revision}` 목록을 읽거나 `{name}`으로 추가한다. 이름은 1~32자다. 공백과 한글 표기를 정리하고 대소문자를 구별하지 않는다. 중지한 이름도 중복되면 409 `ROLE_EXISTS`로 거부한다. |
| PUT /operator/recruitment-roles/:id | 운영자가 `{name,active,revision}`으로 이름을 바꾸거나 사용을 중지하고 재개한다. 첫 수정 번호는 1이며 이전 번호는 409로 거부한다. 모집 글과의 연결과 주소는 유지한다. |
| PUT /me/projects/:id/:section | 현재 스튜디오 관리자나 해당 개인 프로젝트 운영자가 `intro` 또는 `recruit`에 `{content,published,revision}`을 보낸다. 스튜디오 모집 글은 프로젝트 참여 전에도 현재 관리자만 저장할 수 있다. 관리자가 교체되면 이전 관리자가 팀에 남아 있어도 저장 요청을 403 `PROJECT_MANAGER_REQUIRED`로 거절한다. 글마다 0에서 시작해 수정 번호를 1씩 올린다. 최대 2,000자이며 빈 글은 공개할 수 없다. 이전 수정 번호는 409 `REVISION_CONFLICT`로 거부한다. |
| [소개에 외부 링크 연결](platform-trial.md#공개-소개에서-외부-웹-서비스-열기) | 개인 운영자와 현재 스튜디오 관리자가 소개를 저장할 때 `externalLink: {url, published}`를 함께 보낸다. 생략하면 기존 설정을 유지하고 `null`은 주소를 지운다. 주소는 한 개이며 계정 정보가 없는 HTTPS 주소를 받는다. 정규화한 주소도 2,048자 이내여야 한다. 주소가 잘못됐거나 모집 글에 외부 링크를 설정하면 400으로 글 전체를 거부한다. 주소와 공개 설정은 소개와 같은 수정 번호를 쓴다. |
| 모집 글의 공통 역할 | `GET /me/projects/:id`는 글 관리자에게 현재 선택할 수 있는 역할과 이 글에 남은 중지 역할을 `roleChoices`로, 선택한 ID를 `pages.recruit.roleIds`로 준다. `PUT`으로 모집 글을 저장할 때 `roleIds`를 생략하면 기존 선택을 유지하고 빈 배열은 모두 해제한다. 역할은 글당 최대 3개이며 사용 중지된 선택도 개수에 포함한다. 4개 이상, 중복 또는 소개 글의 역할 입력은 400, 없는 역할이나 중지한 역할을 새로 고르면 409 `ROLE_UNAVAILABLE`로 글 전체를 거부한다. |
| GET /studios?q= | `PublicStudio[]`. 로그인 없이 활동 중인 스튜디오 이름을 검색한다. 이름순으로 최대 200팀을 보여 준다. 같은 이름도 팀별로 나눈다. 현재 공개한 소개 또는 모집 글이 있는 프로젝트만 `id`, `name`, `kind`, `intro`, `recruit`로 반환한다. 두 글 중 하나만 공개했다면 해당 항목만 참이다. 볼 수 있는 글이 없는 팀, 팀 내부 번호와 명단은 응답에서 제외한다. |
| GET /projects?section=intro&q= | `ProjectSearchItem[]`. 로그인 없이 `intro`는 공개 프로젝트의 이름과 소개 글, `recruit`는 공개 모집 글 본문에서 검색한다. 검색어는 앞뒤 공백을 제거하고 앞 100자까지 비교한다. 주소는 검색 대상과 응답에서 빼고, 공개 소개에 표시하는 링크가 있을 때만 `hasExternalLink`가 참이다. 웹 서비스와 도구의 소개는 최초 공개 시각을, 그 밖의 소개와 모집 글은 프로젝트 생성 시각을 기준으로 내림차순 정렬한다. 시각이 같으면 프로젝트 ID순이며 최대 200건을 반환한다. 비공개 전환 뒤 재공개해도 최초 시각을 유지한다. 이전 자료는 저장 이력에서 최초 공개를 찾고 이력이 없는 공개 소개는 프로젝트 생성 시각을 쓴다. 지원 내역과 비공개 글은 검색하지 않는다(DEC-0380·0381·0388). |
| GET /projects?section=recruit&roleId= | 역할 ID 한 개로 공개 모집 글을 찾는다. `q`도 주면 본문까지 일치해야 한다. 선택하지 않은 역할이나 중지한 역할로는 그 글을 찾을 수 없다. 역할 조건이 없으면 역할을 고르지 않은 글도 찾는다. 목록과 모집 글 상세의 `roles`에는 현재 사용 중인 역할만 담는다(DEC-0390). |
| GET /projects/:id/:section | 로그인 없이 현재 공개한 글만 읽는다. `linked`는 같은 프로젝트의 다른 글도 공개 중일 때만 참이다. 검색과 직접 조회 모두 소개와 게임이 현재 공개 중일 때만 `game`에 게임 ID와 현재 이름을 담는다. 소개와 링크가 모두 공개된 경우에만 `externalUrl`에 사이트 주소를 담는다. 공개하지 않은 항목은 `null`이다. 팀 활동이 끝나도 공개 소개에 표시하던 링크는 유지한다. |
| GET /me/projects/:id/access/:section | 공개 글을 읽는 회원 본인의 참여, 관리, 직접 참여 가능 여부와 지원 여부를 확인한다. 본인이 지원했으면 `applicationId`에 지원 번호를 반환하고, 그 외에는 `null`을 반환한다. |
| POST /me/projects/:id/join | 소속 팀의 목록에서는 `{}`, 공개 글에서는 `{via}`로 `intro` 또는 `recruit`를 지정한다. 서버가 글 공개 여부와 소속에 맞는 자유 참여 조건을 다시 확인한다. |
| [승인제 참여 상태](platform-trial.md#승인제로-프로젝트에-합류하기) | 프로젝트 상세와 공개 글의 `access`는 본인, 지원과 제안 대화는 해당 지원자나 제안을 받은 사람의 상태를 `participation`에 담는다. 신청 가능, 대기, 거절, 참여 중은 각각 `available`, `pending`, `declined`, `joined`이며 해당하지 않으면 `null`이다. 대기 중이면 신청 번호를 함께 준다. 개인 운영자나 현재 스튜디오 관리자에게만 프로젝트 상세에서 `pendingRequests` 목록을 준다. |
| POST /me/projects/:id/join-requests | [개인 프로젝트](platform-trial.md#개인-프로젝트에-첫-동료가-합류하기)에서는 해당 프로젝트에 보낸 지원의 `{applicationId}`나 받은 제안의 `{proposalId}`로만 신청한다. 스튜디오 프로젝트에서는 본인에게 승인제가 적용될 때 두 경로 외에 구성원의 `{}`와 공개 글의 `{via}`도 허용한다. 신청하면 `{id,state:"pending"}`을 반환한다. 같은 프로젝트에서 이미 대기 중이면 409다. |
| POST /me/projects/:id/join-requests/:requestId/:action | 본인은 `cancel`, 개인 운영자나 현재 스튜디오 관리자는 `approve` 또는 `decline`에 `{}`를 보낸다. 승인 시 신청자 계정과 참여 조건을 다시 확인한 뒤 한 트랜잭션에서 해당 프로젝트에만 참여자로 등록하고 신청을 마친다. 처리한 번호를 다시 쓰거나 다른 프로젝트에 쓰면 404다. 소속이나 참여 방식이 바뀌면 해당 조건으로 대기하던 신청을 종료한다. |
| 개인 프로젝트의 신청과 참여 | `joinRequests`의 `studioName`은 `null`이다. 공개 글에서는 신청할 수 없다. 운영자가 모집 글을 내려도 기존 대화에서 신청할 수 있다. 승인된 동료는 `participant=true`, `member=false`, `canManage=false`다. 개인 운영자가 탈퇴하면 해당 프로젝트의 모든 참여와 신청이 끝난다. |
| POST /me/projects/:id/feedback | [제작자에게만 의견 보내기](platform-trial.md#제작자에게만-의견-보내기). 로그인한 회원이 `{requestId,revision,gameId,outputId?,message}`를 보내면 `{sent:true}`를 받는다. `revision`은 공개 소개의 수정 번호다. 연결된 게임이면 게임 ID를, 소개의 외부 링크이면 `null`을 쓴다. 결과물을 고르면 `gameId`는 `null`이고 `outputId`에 그 번호를 넣는다. 소개 비공개는 404, 수정 번호 변경·결과물 비공개·팀 활동 종료는 409다. 본문은 1~500자다. 같은 회원의 같은 요청 번호와 내용은 한 번만 저장한다. 다른 내용으로 같은 번호를 쓰면 409다. |
| GET /me/projects/:id/feedback | 현재 개인 운영자나 스튜디오 관리자만 최신 20건을 받는다. `userId`는 조회한 계정이다. `items`에는 의견 번호, 대상 이름이나 외부 호스트명, 본문과 접수 시각만 담는다. `next`가 있으면 `?before=`에 넣어 이전 의견을 읽는다. 프로젝트 상세의 `feedbackCount`도 같은 권한으로 제한한다. 시험판에서 탈퇴하면 본인이 보낸 의견과 본인 개인 프로젝트의 수신 의견을 지운다. |
| POST /me/projects/:id/applications | `{message,revision}` → `{applied:true}`. 현재 공개한 모집 글에 1~500자로 지원한다. 이 시험판에서는 프로젝트마다 회원당 한 번만 지원하며 참여 명단은 바뀌지 않는다. |
| GET /me/projects/:id/applications/:applicationId | [지원 대화](platform-trial.md#지원-내용을-두고-답장하기)의 지원자, 개인 운영자 또는 현재 스튜디오 관리자만 조회한다. 다른 지원자나 일반 참여자, 프로젝트와 일치하지 않는 지원 번호, 활동이 끝난 스튜디오는 404 `APPLICATION_NOT_FOUND`다. 최근 답장 30개를 보낸 순서로 반환한다. `?before=31`은 31번 직전까지 최대 30개다. 관리자 교체 뒤 후임자가 대화를 이어받고 전임자의 관리 권한은 끝난다. 모집을 마쳐도 기존 대화는 읽고 답할 수 있으며 별도 만료일은 없다. |
| POST /me/projects/:id/applications/:applicationId/replies | `{message, requestId}` → `{position}`. 조회 권한을 다시 확인한다. 서버가 지원자(`applicant`)와 모집자(`manager`)를 구분한다. 공백을 다듬은 1~500자와 요청 UUID를 받는다. 같은 지원에 같은 역할과 UUID로 같은 내용을 다시 보내면 원래 순번을 반환한다. 같은 UUID로 내용이나 역할을 바꾸면 409다. 공개 여부와 참여 명단은 바뀌지 않는다. |
| GET /me/workspace?expectedUserId= | 계정별 환경·저장한 창 배치·수정 번호. [상세 계약](workspace.md#http와-데이터) |
| PUT /me/workspace | {expectedUserId,revision,requestId,workspace}. 충돌 409, 같은 마지막 요청 재시도는 같은 결과 |
| POST /logout | `{}` → `{ok:true}` |
| POST /auth/email/signup | `{email,ageConfirmed:true}` → `{message}`. 인증 전 계정 생성 없음 |
| POST /auth/email/login | `{email,password}` → `{ok:true}`와 세션 쿠키 |
| POST /auth/email/reset/request | `{email}` → `{message}`. 주소 존재 여부와 같은 응답 |
| POST /auth/email/complete | `{purpose:'signup'|'link'|'reset',token,password}` → `{ok:true,purpose}`. 자동 로그인 없음 |
| POST /me/email/link | `{email}` → `{message}`. 최근 재인증·동일 세션에서 연결 완료 |
| POST /me/email/reauth | `{password}` → `{ok:true}` |
| POST /me/email/password | `{password,newPassword}` → `{ok:true}`. 모든 기존 세션 철회 |
| GET /store/apps?q=&category=&appType= | AppView[]. appType은 default/developer, 카테고리와 교집합 |
| GET /store/apps/:id | AppView |
| GET /games?q= | 로그인 없이 `PublicGameSummary[]`(`id,name,creatorName,version,publishedAt,coverUrl`). `coverUrl`은 대표 이미지의 같은 origin 경로(없으면 null)다(zm-docs DEC-0268). `creatorName`은 개인 제작자의 현재 이름 또는 스튜디오 이름이다(zm-docs DEC-0280). 현재 공개 버전의 게임 이름과 소개 글을 검색한다. 제작자 이름과 이전 버전은 검색하지 않는다. 최근 공개순으로 최대 200건을 반환한다(zm-docs DEC-0234·DEC-0380). |
| GET /games/:id/images/:imageId | 로그인 없이 그림 원문(`image/png`·`image/jpeg`·`image/webp`, 내용 검사로 정한 형식). 게임이 지금 공개 대상일 때만 준다. 아니면 그림이 있어도 404 `GAME_UNAVAILABLE`(DEC-0254). 응답은 `Cache-Control: no-store`, `nosniff`, `Content-Security-Policy: default-src 'none'; sandbox`, `Cross-Origin-Resource-Policy: same-origin` |
| GET /games/:id | 로그인 없이 `PublicGameView`(요약 + `description,screenshots,controls,updateNotes`). 같은 제작자의 공개 소개가 이 게임에 연결된 경우에만 `projectId`를 준다. `updateNotes`는 공개 중인 버전의 것만 준다(DEC-0268). 없는·공개 전·공개 중단·운영자 중지·종료·삭제·형식이 틀린 ID는 모두 404 `GAME_UNAVAILABLE` 「이용할 수 없는 게임입니다.」만 준다(DEC-0254) |
| GET /me/apps?q=&category=&appType= | AppView[]. 명시적 추가 + 숨기지 않은 기본앱 |
| PUT /operator/apps/:id/app-type | 운영자만 {appType,reason,revision} → {ok:true}. 소유권·데이터 유지 |
| PUT 또는 DELETE /me/apps/:id | `{}` → `{ok:true}`. 기본앱은 다시 표시/숨김, 개발자 앱은 추가/제거. 데이터·동의 유지 |
| GET /apps/:id/consent | `{fingerprint,manifest,accepted:boolean}` |
| GET /me/app-consents | 본인의 `AppConsentView[]`. 내 앱 추가 여부와 무관하며 공개 중단·종료·철회한 앱도 포함 |
| PUT /me/app-consents/:id | `{fingerprint}` → `{ok:true}` |
| DELETE /me/app-consents/:id | 철회·실행 취소 → `{ok:true}` |
| POST /app-sessions | `{appId}` → AppSessionView |
| GET /app-sessions/:id | AppSessionView 또는 403 |
| DELETE /app-sessions/:id | 종료 → `{ok:true}` |
| POST /app-sessions/:id/authorization-codes | `{challenge}` → `{code,expiresAt}` |
| GET /developer/application | 신청 객체 또는 null |
| GET /developer/profile | 현재 `{status:'none'|'approved'|'revoked',reason}`. 과거 신청의 심사 결과와 구분 |
| POST /developer/applications | `{displayName,email,description}` → 신청 객체 |
| GET /operator/developer-applications | 신청 객체[] |
| POST /operator/developer-applications/:id/decisions | `{decision:'approved'|'changes_requested'|'rejected',reason}` |
| POST /operator/developers/:userId/revoke | `{reason}` |
| GET /me | 사용자 객체. `creatorName`(없으면 null)을 포함한다 |
| PUT /me/creator-name | `{creatorName}` → `{creatorName}`. 앞뒤 공백을 지우고 빈 값·40자 초과·제어 문자는 400 `CREATOR_NAME_INVALID`. 그 회원의 모든 게임에 바로 보인다(DEC-0280) |
| GET /developer/apps | 개인 게임과 현재 관리하거나 시험할 수 있는 팀 게임을 반환한다. 시험 전용이면 `previewOnly`를 켜고 중지 사유와 내부 심사 내용은 숨긴다. 삭제한 게임은 제외한다. 운영자 중지 중이면 마지막 중지 사유 `stopReason`을 준다(DEC-0255) |
| POST /developer/apps | `{name, creatorName?, controls?}` → `{id,...}`. `controls`는 조작법(일반 글, 2,000자 이하, DEC-0268). 팀 게임은 `studioProjectId`와 선택 사항인 `originalGameId`로 별도 등록한다. 해당 프로젝트의 현재 관리자나 공개 담당자만 요청할 수 있다. 개인 게임을 등록하며 제작자 이름이 없는 회원은 `creatorName`이 필수다(없으면 400 `CREATOR_NAME_REQUIRED`). 이미 있으면 바꾸지 않는다(DEC-0280) |
| PUT /developer/apps/:id/info | `{name,description,controls?,revision}` → `{ok:true}`. `controls`를 빼면 조작법은 그대로다. 개인 소유자 또는 팀의 관리자와 공개 담당자가 수정한다. 팀 게임 이름은 첫 공개 이후 관리자만 수정한다. 삭제한 게임은 404. 모든 버전의 이름·설명을 바꾸며 파일·권한·동의 지문은 그대로다. 공개 중단·운영자 중지 중에는 공개되지 않는다(DEC-0259) |
| GET /developer/apps/:id/page | → `GamePageItemsView` `{controls,cover,screenshots,screenshotLimit}`. 개인 소유자 또는 팀의 관리자와 공개 담당자만, 공개 상태와 관계없이(삭제 제외). 그림의 `url`은 아래 소유자 경로다 |
| POST /developer/apps/:id/images?kind=cover\|screenshot&rightsConfirmed=true | 그림 원문(`Content-Type: image/png`·`image/jpeg`·`image/webp`) → `GameImageView`. 개인 소유자 또는 팀의 관리자와 공개 담당자만. 파일 앞부분 서명으로 PNG·JPEG·WebP를 판별하고 SVG·GIF·이름만 바꾼 파일은 415 `IMAGE_TYPE_UNSUPPORTED`. 5 MB 초과 413 `IMAGE_TOO_LARGE`, 가로·세로 4,096픽셀 초과 400 `IMAGE_DIMENSIONS_INVALID`, 권리 확인이 없으면 400 `RIGHTS_CONFIRMATION_REQUIRED`(확인한 회원·시각·문구 판을 그림에 기록). 스크린샷이 운영 설정 장수에 이르면 409 `SCREENSHOT_LIMIT_REACHED`(`limit`). 대표 이미지는 하나이며 새로 올리면 이전 것을 바꾼다(DEC-0268) |
| GET /developer/apps/:id/images/:imageId | 개인 소유자 또는 팀의 관리자와 공개 담당자만 그림 원문. 공개 전·공개 중단·운영자 중지 중에도 본다 |
| DELETE /developer/apps/:id/images/:imageId | → `{ok:true}`. 개인 소유자 또는 팀의 관리자와 공개 담당자만. 파일도 같은 트랜잭션에서 지운다 |
| DELETE /developer/apps/:id | `{confirmed:true,revision}` → `{ok:true}`. 개인 소유자 또는 스튜디오 관리자만 삭제한다. 공개를 내리고 실행 세션을 끊으며 모든 버전의 번들 파일 정리(`game_file_cleanups`, worker)를 넣는다. 소개 그림이 있던 게임은 그림 폴더 정리 작업(`kind='images'`)도 넣는다. 이후 그 게임의 모든 요청은 404다(DEC-0258) |
| POST /developer/apps/:id/version-uploads | `{description, name?, category?, permissions?, apiOrigins?, privacyNotice?, updateNotes?, rightsConfirmed:true}`. `updateNotes`는 이 버전의 업데이트 내용(2,000자 이하)이며 버전 객체의 `updateNotes`에 남는다(DEC-0268) → `{uploadId, expiresAt, limits}`. 개인 소유자 또는 팀의 관리자와 공개 담당자만 올린다. 팀 게임의 이름은 파일과 별도로 관리한다. `rightsConfirmed`가 `true`가 아니면 400 `RIGHTS_CONFIRMATION_REQUIRED`. `noPaymentsOrAdsConfirmed:true`(유료 판매·결제·광고 SDK·광고 수익화 없음 자기 확인, DEC-0252)는 검수가 꺼져 있으면 필수(없으면 400 `NO_PAYMENTS_OR_ADS_CONFIRMATION_REQUIRED`)이고 켜져 있으면 선택이다. 보내면 확인한 회원·시각·문구 판을 버전에 기록한다. 업로드 번호는 1시간·1회용 |
| PUT /developer/apps/:id/version-uploads/:uploadId | application/zip 원문(스트리밍) → 버전 객체. 맨 위 `index.html`만 필수이며 `manifest.json`은 읽지 않는다. 버전 번호는 서버가 1, 2, 3… 순서로 붙인다. X-CSRF-Token 필수 |
| POST /developer/apps/:id/versions | 410 `UPLOAD_FLOW_CHANGED`. 위 두 단계를 쓴다 |
| GET /developer/apps/:id/versions | 버전 목록. 팀의 시험 참여자에게는 확인자 계정과 검수 사유를 주지 않는다. |
| GET, POST /developer/apps/:id/versions/:versionId/credits | 관리자와 현재 공개 담당자가 해당 버전 업로드 전 참여 이력을 조회하고 `{period,workedOn,work,retained,newWorkConfirmed:true}`로 내부 명단에 등록한다. 시험판은 한국 시간 날짜로 참여 기간을 대조한다. 탈퇴한 계정은 정해진 작업 분류만 기록한다. |
| PUT /developer/apps/:id/versions/:versionId/credits/:creditId | `{revision,work,retained,newWorkConfirmed:true}`로 맡은 일을 바꾸면 이름 공개에 다시 동의해야 한다. |
| PUT /me/portfolio/games/:creditId | 본인이 `revision`과 함께 `action`을 지정한다. `accept`는 이름과 작업 설명을 함께 확인한다. `hide`는 이름과 맡은 일을 숨기고 프로필 표시도 해제한다. `profile`은 공개한 적 있는 버전에 한해 표시를 선택한다. 방문자는 공개 조건을 충족한 게임의 현재 이름, 작업한 버전, 맡은 일만 본다. |
| PUT /developer/apps/:id/versions/:versionId/notes | `{notes,revision}`으로 해당 버전의 업데이트 내용만 바꾼다. 저장 결과의 `currentVersion`으로 현재 공개 중인 버전도 확인한다. |
| PUT /me/projects/:id/publisher | 관리자가 프로젝트 참여자 번호와 지정 여부 `{id,enabled}`를 보낸다. 소속과 참여 중 하나라도 끝나면 담당자 지정도 끝난다. |
| GET /developer/game-version-review | `{enabled,updatedAt}`. 로그인 회원이 현재 검수 설정을 확인한다 |
| GET /developer/game-screenshot-limit | `{limit,updatedAt}`. 로그인 회원이 스크린샷 최대 장수를 확인한다(처음 값 5, DEC-0268) |
| GET /operator/settings/game-screenshot-limit | `{limit,updatedAt}`. 운영자 전용 |
| PUT /operator/settings/game-screenshot-limit | `{limit:1~20,reason}` → `{limit,updatedAt}`. 운영자 전용, 감사 기록 `setting.game_screenshot_limit`. 이후 올리는 스크린샷부터 적용하며 줄여도 이미 올린 것은 남는다 |
| GET /operator/settings/game-version-review | `{enabled,updatedAt}`. 운영자 전용 |
| PUT /operator/settings/game-version-review | `{enabled:boolean,reason}` → `{enabled,updatedAt}`. 운영자 전용, 감사 기록 `setting.game_version_review`. 바꾼 뒤의 공개 요청부터 적용 |
| POST /developer/versions/:id/submit | 검증 통과한 판 제출 |
| GET /operator/reviews | 검수 판 객체[] |
| POST /operator/versions/:id/decisions | `{decision:'approved'|'changes_requested'|'rejected',reason}` |
| POST /developer/apps/:id/releases | `{versionId,revision}`. 팀 게임은 매번 `distributionConfirmed:true`도 필요하다. 검수 켜짐: 승인 판만(409 `VERSION_NOT_APPROVED`). 검수 꺼짐: 검사 통과·유료 판매·광고 없음 확인이 있는 판을 승인 없이 공개(없으면 409 `NO_PAYMENTS_OR_ADS_CONFIRMATION_REQUIRED`, 운영자가 반려한 판은 409 `VERSION_REJECTED`). 운영자 중지·종료 중이면 409 `PUBLICATION_BLOCKED` |
| PUT /developer/apps/:id/publication | `{published:boolean,revision,versionId?}`. 공개 중단은 하던 판을 두고 새 실행만 막는다(DEC-0257). 팀 게임은 다시 공개할 때마다 `distributionConfirmed:true`가 필요하다. 다시 공개의 `versionId`가 없으면 중단 직전 버전이다(DEC-0259). 운영자 중지 중 다시 공개는 409 `PUBLICATION_BLOCKED`. 다시 공개는 새 공개 요청으로 보고 그때의 검수 설정을 적용한다. 공개되는 순간(`published_at`)을 기록해 목록 순서로 쓴다. 이미 공개 중인 게임의 새 버전 공개는 이 시각을 바꾸지 않는다 |
| PUT /operator/apps/:id/availability | `{status:'allowed'|'stopped',reason,revision}` → `{ok,availability,public}`. 운영자 게임 중지는 한 종류다(zm-docs DEC-0253). 중지하면 모든 버전(소유자 먼저 플레이 포함)의 새 실행 권한을 주지 않고, 발급한 실행 세션·앱 토큰·미사용 코드를 끊으며, 플레이 중인 화면은 다음 확인(5초 주기)에서 안내와 함께 닫힌다. 사유는 필수(빈 값 400). 예전 값 `normal_suspended`·`emergency_suspended`는 400 `STOP_KIND_REMOVED`. 같은 상태로 바꾸면 409 `ALREADY_STOPPED`·`NOT_STOPPED`. 해제는 상태만 되돌리며 `public`이 지금 공개 조건(소유자 공개 중·공개 가능한 버전)을 충족하는지 알려 준다(DEC-0254 5). 감사 기록 `app.availability` |
| POST /rights, /rights/confirm | 비회원도 `{email,work,reason}`에 게임 공유 주소 `url`이나 게임 이름 `game`과 제작자·팀 이름 `creator`를 함께 보낸다. 서버는 비공개 정보를 조회하지 않고 `pending`을 반환한다. 개발용 메일함의 링크로 `token`을 확인하면 같은 건에 한 번만 `confirmed`를 기록한다. |
| GET /operator/rights, POST /operator/rights/:id | 운영자가 이메일 확인을 마친 건을 조회한 뒤 `revision`을 대조한다. `match`로 게임과 버전을 확인한다. `request`와 `ask`는 각각 자료와 설명을 요청한다. `attach`는 운영자가 대조한 답장을 연결한다. `missing`과 `insufficient`는 각각 자료 부족과 중지 근거 부족으로 검토를 마친다. `stop`과 `lift`는 게임의 수정 번호와 사유도 확인한다. |
| GET /developer/apps/:id/rights, POST /developer/apps/:id/rights/:case | 개인 소유자 또는 현재 권한이 있는 스튜디오 관리자·공개 담당자가 전달받은 요청과 안내만 본다. `answer`로 설명을 제출하거나 중지 근거 부족 안내 후 `additional`로 자료를 보낸다. 기한을 넘겨도 운영자가 마치기 전에 도착한 답변은 같은 건에 남긴다. |
| GET /operator/games?q= | 운영자 전용. 회원 게임을 ID(정확히) 또는 이름 일부로 찾는다(최대 50개, 삭제한 게임 제외) → `OperatorGameView[]`(공개 여부·중지 사유·중지/해제 이력 최근 20건) |
| GET /operator/apps | 앱 객체[] |
| GET /operator/users | 사용자 최소 객체[] |
| GET /operator/members?q= | Admin 웹 `/admin/`에서 운영자가 회원을 조회한다. 회원 ID와 이메일 로그인 주소는 정확히 일치해야 하고, 활동명과 제작자 이름은 일부만 입력해도 된다. 탈퇴한 회원은 제외한다. `OperatorMemberView[]`는 회원 ID, 활동명, 제작자 이름, 정지 사유와 최근 정지·해제 이력 20건을 포함한다. |
| PUT /operator/users/:id/availability | `{status:'active'|'suspended',reason}`. 사유 필수, 같은 상태는 409 `ALREADY_SUSPENDED`·`NOT_SUSPENDED`. 정지된 회원은 로그인해도 올리기·내 게임·플레이가 막히고(403 `ACCOUNT_SUSPENDED`) 데이터는 남는다. 그 회원의 게임은 중지되지 않으며 해제해도 따로 한 게임 중지는 풀리지 않는다(zm-docs DEC-0271). 감사 기록 `user.availability` |
| (게임 신고) | 없음. 첫 버전에는 게임 신고를 두지 않는다(zm-docs DEC-0256). 예전 `POST /apps/:id/reports`·`GET /me/reports`·`GET /operator/reports`·`POST /operator/reports/:id/decisions`는 404. 남은 `reports` 행은 보여 주지 않는다 |
| POST /me/withdrawal/prepare | 최근 재인증 → `{receiptId,lookupSecret}`. 링크를 먼저 보관, 탈퇴는 아직 접수하지 않음 |
| GET /me/withdrawal | → `{gamesToDelete, studioGamesToKeep?, personalProjects?, studios?}`. 직접 공개한 팀 게임은 버전 수와 관계없이 한 번만 세어 유지 건수를 알린다. 함께 삭제될 개인 게임 수와 소속 팀별 `{id, name, effect}`를 보여 준다. `leave`는 소속 종료, `end`는 마지막 구성원의 탈퇴로 팀 활동 종료, `transfer`는 관리자 승계 필요를 뜻한다. 개인 프로젝트가 있으면 아직 공개하지 않은 것까지 포함해 `personalProjects`로 수를 알린다. 소속이 없으면 `studios`를 생략한다. 웹은 `expectedUserId`를 쿼리에 넣어 화면을 연 계정과 세션이 다르면 409 `CURRENT_ACCOUNT_CHANGED`를 받는다. 정지된 회원도 확인할 수 있다. |
| POST /me/withdrawal | `{confirmed:true,receiptId,gamesToDelete?,studioGamesToKeep?,personalProjects?,studios?}`와 최근 재인증 → `{status:'withdrawn',deletedGames}`. 확인 화면에서 받은 팀 목록을 순서대로 보낸다. 서버가 다시 확인해 승계가 필요하면 409 `STUDIO_TRANSFER_REQUIRED`, 팀 목록이나 이름·결과가 달라지면 409 `WITHDRAWAL_STUDIOS_CHANGED`, 보낸 게임 수가 다르면 409 `WITHDRAWAL_GAMES_CHANGED`로 거부한다. 개인 프로젝트 수가 다르면 409 `WITHDRAWAL_PROJECTS_CHANGED`로 거부한다. 참여를 종료하고 본인이 보낸 지원과 개인 프로젝트로 받은 지원을 해당 대화와 함께 삭제한다. 개인 프로젝트 글은 모두 비공개로 바꾼다. 계정 탈퇴, 소속과 팀 활동 종료, 모든 개인 게임 삭제를 한 트랜잭션으로 처리한다(DEC-0272·0325·0326). 정지된 회원도 같은 조건으로 탈퇴하고 보관한 링크로 결과를 확인한다. 이용 정지 중이라면 탈퇴 당시 연결한 로그인 수단마다 [재가입 제한](#정지-중-탈퇴한-회원의-로그인-수단)을 기록한다. |
| GET /developer/deletion-requests | 본인 앱의 외부 삭제 요청[] |
| POST /developer/deletion-requests/:id/results | `{status:'processing'|'developer_reported_completed'|'needs_attention',note}` |
| GET /withdrawal-status | `Authorization: Bearer <조회비밀>` → 최소 삭제 상태. `platformStatus`는 계정 정리만 뜻한다. `games`는 `{deleted,fileCleanup:'in_progress'|'completed'|'no_games'}`로 탈퇴가 지운 게임의 파일 정리를 따로 알린다(DEC-0272 6). external 항목은 `{appId,appName,status}` |
| POST /developer/apps/:id/closure-requests | 소유자 종료 신청 |
| POST /operator/apps/:id/closure-confirmations | `{reason}` → 종료확인 |
| POST /developer/apps/:id/credentials | 서버 자격 발급·회전. 응답을 한 번만 표시 |
| POST /app-auth/exchange | 앱 자격 HTTP Basic + `{code,verifier}` → `{token,appUserId,expiresAt}` |
| POST /app-auth/introspect | 앱 자격 HTTP Basic + `{token}` → `{active,appUserId?}` |
| POST /preview-sessions | 개인 소유자 또는 스튜디오 관리자와 해당 프로젝트의 내부 참여자(검수가 켜져 있으면 운영자도)의 `{versionId,confirmed:true}` → `AppSessionView`와 `isPreview:true`. 별도 앱 사용자·로컬 저장 영역 |
| GET /versions/:id/bundle | 소유자·운영자만 원본 ZIP 다운로드 |
| POST /auth/native/prepare | 현재 웹 세션·CSRF와 `{provider,intent:'link' 또는 'reauth',challenge}` → 단회 `startUrl` |
| GET /auth/native/start | 단회 ticket 소비 → 원 계정에 결합된 OAuth 시작 |
| POST /auth/native/exchange | `{code,verifier}` → `{bootstrapTicket}`. 원 세션·로그인 수단 철회 확인 |
| POST /auth/native/bootstrap | 단회 ticket POST → HttpOnly 세션 설정·기존 기기 실행 취소·303 웹 복귀 |

단순 중지 후 기존 실행은 유효하며 새 실행만 막는다. 긴급·동의철회·계정정지는 관련 실행을 취소한다. 현재 사용자의 정지와 앱 소유자의 정지를 혼동하지 않는다. 개발자 승인 취소는 기존 앱의 공개 상태를 바꾸지 않는다. 모든 입력은 서버에서 검증한다. 임의 개발자 서버로의 서버 측 프록시는 제공하지 않는다.

이용 앱 이력에는 앱 ID·이름·철회 시각·실행 가능 여부와 일반적인 불가 사유만 반환한다. 미공개 버전 내용·신청 연락처·다른 사용자의 이력을 반환하지 않는다. 계정 화면에서 목록에 없는 앱의 동의 철회와 현재 기기 로컬 삭제를 계속 제공한다. 개발자 재승인 시 현재 취소 사유를 비우지만 감사 이력과 앱 중지 상태는 유지한다.

탈퇴 조회의 `appName`은 해당 요청의 앱별 사용자 식별자로 실제 실행한 버전 중 생성 시각이 최신인 판의 매니페스트 이름이다. 마지막 실행 시각 기준은 아니며 앱 등록 작업명이나 이용하지 않은 새 초안 이름을 반환하지 않는다. 이름이 없으면 null이고 화면은 appId를 표시한다. 개발자 처리 메모·연락처·appUserId는 이 조회 자격에 제공하지 않는다. 외부 완료 상태는 개발자의 보고이며 플랫폼의 실제 삭제 확인과 구분한다.

## 게임 실행 영역의 연결 제한

2026-12-03 추가(zm-docs DEC-0266, DEC-0274 8단계). 게임 문서는 자산 origin(`ASSET_ORIGIN`)에서 `sandbox="allow-scripts"` iframe으로 열리며, 자산 서버가 문서마다 다음 CSP를 붙인다(`apps/api/src/assets.ts`).

- `connect-src`는 그 실행의 자기 자산 폴더(`<자산 주소>/apps/<실행>/<버전>/<권한>/`)와 게임이 등록한 외부 서버 주소(`http(s)://` origin만)뿐이다. `ws:`·`wss:`·스킴만 적은 출처·`'self'`·`*`는 넣지 않는다.
- `webrtc 'block'`을 붙인다. CSP Level 3 지시어이며 Chrome 158은 인식하지 않는다(콘솔 「Unrecognized Content-Security-Policy directive 'webrtc'」). 지원하는 브라우저에서만 WebRTC를 막는다.

Chrome 158(`node scripts/platform-web-check.mjs realtime-block`)에서 확인한 결과는 아래와 같다. 등록한 주소 `http://127.0.0.1:<시험 포트>`와 `https://realtime.example.test`를 둔 게임 안에서 시도했다.

| 시도 | 결과 |
|---|---|
| 등록한 주소로 `fetch` | 허용(성공) |
| 등록하지 않은 주소로 `fetch` | CSP `connect-src` 위반으로 막힘 |
| `WebSocket` `ws://`·`wss://` 등록한 주소(http·https 등록 모두), 자기 자산 폴더 | CSP `connect-src` 위반으로 막힘. 시험 서버에 업그레이드 요청이 오지 않음. `http(s)` 출처는 `ws(s)`와 맞지 않는다 |
| `EventSource` 등록한 주소 | 허용(메시지 받음). 일반 HTTP GET 스트림이라 CSP로 따로 막을 수 없다 |
| `navigator.sendBeacon` 등록한 주소 | 허용(일회성 POST, 일반 요청) |
| `WebTransport` 등록하지 않은 주소 | CSP `connect-src` 위반으로 막힘 |
| `WebTransport` 등록한 `https://` 주소 | CSP 위반 없음(시험 서버가 없어 연결은 실패). 같은 스킴이라 CSP로 따로 막을 수 없다 |
| WebRTC `RTCPeerConnection`(데이터 채널, STUN) | 만들어지고 STUN 서버로 UDP가 나감. CSP `connect-src` 밖이고 `webrtc 'block'`은 Chrome이 무시한다 |

첫 출시에서 등록된 외부 서버에 일반 요청만 허용한다. 게임 등록 화면에 실시간 통신 금지와 브라우저 차단의 한계를 함께 안내한다. 위반을 확인하면 운영자가 기존 `PUT /operator/apps/:id/availability`로 해당 게임을 중지하고 사유를 기록한다. 시험에서 확인한 차단 범위는 위 표를 따른다.

## 정지 중 탈퇴한 회원의 로그인 수단

1. 탈퇴가 확정되는 트랜잭션에서 회원 상태와 실제 연결된 로그인 수단을 확인한다. 일반 탈퇴에는 제한을 남기지 않는다. 정지 중이면 제공자와 제공자별 식별자를 함께 대조한다. 이메일 로그인은 인증한 주소를 정규화해 사용한다. 소셜 계정의 연락용 이메일만 같아도 차단하는 방식은 쓰지 않는다.
2. `reenrollment_limits`에는 HMAC-SHA-256 결과와 만료 시각만 둔다. 로컬 시험은 고정된 `ZM_ASSET_SECRET`과 재가입 전용 입력 구분값을 사용한다. 이 값을 바꾸면 기존 제한을 대조할 수 없으므로 DB를 복원할 때 같은 시험 설정을 사용한다.
3. 이메일은 소유 확인 뒤, 모의 로그인과 OAuth는 제공자 식별자를 확인한 뒤 제한을 검사한다. 탈퇴 시각부터 90일 동안 같은 수단으로 신규 가입하거나 다른 계정에 연결하면 403 `REENROLLMENT_RESTRICTED`를 반환한다. 기존 회원의 재인증과 탈퇴는 허용한다.
4. 2,160시간이 지나면 제한이 즉시 끝난다. 작업 프로세스는 매 처리 주기에 만료 행을 삭제한다. 작업 프로세스가 멈춘 동안에도 만료 시각으로 판정한다. 만료 행이 남아 있으면 프로세스가 같은 시험 DB에 연결되어 있는지 확인한다.
