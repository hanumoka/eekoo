---
name: eekoo-web-design
description: >-
  Design, refine, and visually verify Eekoo web screens, CSS, brand marks, icons,
  and previews across apps/client-web, apps/admin-web, apps/dev-admin-web,
  packages/design-system, and packages/ui. Use for any Eekoo frontend visual or UI task.
---

# Eekoo 웹 디자인·시각 검수 워크플로

Eekoo의 세 웹 앱(`client-web`, `admin-web`, `dev-admin-web`)과 공통 디자인 시스템(`packages/design-system`, `packages/ui`)에서 화면·아이콘·브랜드 마크를 설계·수정·검수할 때 따른다.

## 1. 작업 전 확인

1. 루트 `DESIGN.md`에서 ‘심야 수신국’ 색 토큰, 서체(`Pretendard Variable`), 앱별 밀도, 금지 목록을 확인한다.
2. 대상 앱의 실제 CSS(`packages/design-system/src/design.css`, `apps/dev-admin-web/src/dev-admin/dev.css` 등)를 열어 기존 토큰과 클래스를 확인한다.
3. 실제 한국어 콘텐츠와 경계 사례(긴 제목, 빈 상태, 좁은 모바일 폭)를 기준으로 설계한다.

## 2. 제작 원칙

### 화면과 레이아웃
- 새 화면이나 큰 개편이면 장식만 바꾼 안이 아니라 **정보 위계·읽는 순서·밀도**가 다른 2개 이상의 방향을 비교한다.
- 토큰에 없는 임의 색·그림자·그라디언트를 넣지 않는다.
- 한국어 제목과 본문에 `word-break: keep-all`, 키보드 `:focus-visible`, 4.5:1 이상 대비를 지킨다.

### 브랜드 마크·아이콘·일러스트
- UI 아이콘은 `@tabler/icons-react`(`stroke-width: 1.65`)를 사용한다.
- 브랜드 마크(`packages/design-system/public/showcase/mark.png`)나 커스텀 그래픽은 초저해상도 비트맵으로 손코딩하지 않는다.
  1. `image-generator` 하위 에이전트 또는 정밀 SVG 벡터로 고해상도(최소 128×128 이상) 시안을 만든다.
  2. 어두운 헤더(`#1b1c22`, `#191a21`)와 작은 브라우저 탭 파비콘(16px) 둘 다에서 윤곽과 비율이 무너지지 않는지 확인한다.
  3. 고해상도 래스터 마크를 쓸 때는 해당 로고 `<img>`에 `image-rendering: pixelated`가 걸려 계단 현상이 생기지 않도록 CSS를 함께 점검한다.

## 3. 실제 브라우저 시각 검수 (필수)

시각 변경 후에는 코드만 읽고 완료를 선언하지 않는다.

1. 로컬 서버(`http://localhost:4300`)가 실행 중인지 확인한다.
2. Playwright(Node.js)로 변경된 페이지를 데스크톱(`1440×900`)과 모바일(`390×844`)에서 캡처한다. 로고·아이콘 변경이면 헤더 근접 캡처도 함께 찍는다.
3. 캡처한 PNG 파일을 직접 열어 아래 항목을 점검한다.
   - 브랜드 마크·아이콘이 옆의 `Eekoo` 글자와 크기·시각 무게·정렬이 맞는가
   - 한국어 제목·단추가 어색하게 줄바꿈되거나 잘리지 않는가
   - `390px` 폭에서 가로 스크롤이나 겹침이 없는가
   - 대비·포커스·여백에 어색한 곳이 없는가
4. 문제가 보이면 수정한 뒤 같은 폭으로 다시 캡처해 해소됐는지 확인한다. 임시 스크린샷은 저장소에 커밋하지 않는다.

## 4. 완료 확인

1. `pnpm web:build`
2. `pnpm test:web-apps`
3. 변경한 앱의 단위 테스트(`pnpm --filter @zm/dev-admin-web test`, `pnpm --filter @zm/client-web test`)
4. 소유자에게 보고할 때 바꾼 내용, 실제 브라우저 확인 결과, 남은 선택지를 함께 적는다.
