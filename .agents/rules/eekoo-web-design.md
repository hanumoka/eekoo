---
trigger: model_decision
description: Apply whenever designing, modifying, or reviewing Eekoo web UI, CSS, icons, logos, favicons, layouts, or preview screens in apps/client-web, apps/admin-web, apps/dev-admin-web, packages/design-system, or packages/ui.
---

# Eekoo 웹 디자인 규칙 (Antigravity)

이 규칙은 Eekoo의 웹 화면, CSS, 로고, 아이콘, 시안을 만들거나 고칠 때 적용한다.

1. **기준 문서 먼저 읽기**: 작업을 시작하기 전에 저장소 루트의 `DESIGN.md`와 `.agents/skills/eekoo-web-design/SKILL.md`를 읽는다.
2. **아이콘·로고 품질 기준**: 브랜드 마크나 일러스트를 10×10 같은 초저해상도 손코딩 픽셀로 대충 만들지 않는다. 정밀 SVG 벡터 또는 `image-generator` 하위 에이전트로 고해상도 시안을 만든 뒤 실제 크기(16px 파비콘, 31~35px 헤더 로고)에서 선명도를 확인한다.
3. **토큰 우선**: 색·서체·여백·모서리는 `packages/design-system/src/design.css`의 `--z-*` 변수와 `apps/dev-admin-web/src/dev-admin/dev.css` 변수를 따른다. 범용 AI 보라 그라디언트·네온 글로우·이모지 아이콘 대체를 금지한다.
4. **눈으로 보고 끝내기**: 시각 변경 후에는 Playwright로 로컬 실행 화면(데스크톱 `1440×900`, 모바일 `390×844`, 필요 시 헤더/요소 근접 캡처)을 찍고 이미지 파일로 직접 열어 확인한다. 결함이 보이면 고치고 다시 캡처한다.
5. **빌드와 시험**: 마무리 전에 `pnpm web:build`와 `pnpm test:web-apps`를 실행해 통과를 확인한다.
