// Each participant has a separate browser context in the disposable project database.
import assert from 'node:assert/strict';
import { chromium } from 'playwright';

const origin = process.env.ZM_WEB_URL;
assert.equal(origin, 'http://localhost:14600');
const browser = await chromium.launch({ headless: true, channel: process.env.PLAYWRIGHT_CHANNEL ?? 'msedge' });
const button = (p, name) => p.getByRole('button', { name, exact: true });
const link = (p, name) => p.getByRole('link', { name, exact: true });
const text = (p, value) => p.getByText(value, { exact: true });
const errors = [];
async function open(subject) {
  const p = await browser.newPage({ baseURL: origin, viewport: { width: 1440, height: 900 } });
  p.setDefaultTimeout(16000);
  p.on('pageerror', e => errors.push(e.message));
  if (subject) {
    await p.goto('/login?next=/profile');
    await p.getByRole('combobox', { name: '시험 사용자', exact: true }).selectOption(subject);
    await p.getByRole('combobox', { name: '모의 로그인 제공자', exact: true }).selectOption('google');
    await p.getByRole('checkbox').check();
    await button(p, '모의 로그인').click();
    await p.waitForURL(u => u.pathname === '/profile');
  }
  return p;
}
async function capture(page, name) {
  await page.evaluate(() => document.fonts.ready);
  await page.evaluate(() => window.scrollTo(0, 0));
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), page.viewportSize().width);
  if (process.env.ZM_OFFER_SHOTS) await page.screenshot({ path: process.env.ZM_OFFER_SHOTS + '/' + name + '.png', fullPage: true });
}
try {
  const team = await open('alice'), composer = await open('bob'), guest = await open();
  const studio = '작은별 공방 ' + crypto.randomUUID().slice(0, 5);
  const project = '별을 잇는 둘';
  const work = '퍼즐 게임 배경 음악 · 피아노와 현악기 작곡';
  const proposal = '두 플레이어가 별을 연결하면 함께 완성되는 피아노 선율을 만들어 주실 수 있나요?';
  const reply = '좋아요. 먼저 열여섯 마디를 만들어 볼게요.';
  const optIn = composer.getByRole('checkbox', { name: '새 협업 제안 받기' });
  const save = button(composer, '제안 설정 저장');
  assert.equal(await optIn.isChecked(), false);
  await composer.getByLabel('활동명', { exact: true }).fill('새벽별');
  if (await button(composer, '활동명 저장').isEnabled()) {
    await button(composer, '활동명 저장').click();
    await text(composer, '활동명을 저장했습니다.').waitFor();
  }
  await composer.getByLabel('맡고 싶은 일 (선택)').fill(work);
  await save.click();
  await text(composer, '새 협업 제안을 받지 않습니다.').waitFor();
  await button(team, '스튜디오 만들기').click();
  await team.getByRole('textbox', { name: '스튜디오 이름' }).fill(studio);
  await button(team, '만들기').click();
  await button(team, studio + ' 이름 변경').waitFor();
  await team.goto('/my/projects/new');
  await team.getByLabel('운영 주체').selectOption({ label: studio });
  await team.getByLabel('프로젝트 이름', { exact: true }).fill(project);
  await team.getByLabel('스튜디오 외부 참여 허용').check();
  await button(team, '프로젝트 만들기').click();
  const find = link(team, '동료 찾아 제안하기');
  await find.waitFor();
  const projectPath = new URL(team.url()).pathname;
  const detail = projectPath.replace('/my/', '/v1/me/');
  await find.click();
  const search = team.getByRole('search');
  await search.getByLabel('활동명 또는 맡고 싶은 일').fill('피아노');
  await button(search, '검색').click();
  await text(team, '지금 제안할 수 있는 사람이 없습니다.').waitFor();
  await optIn.check();
  await save.click();
  await text(composer, '새 협업 제안을 받습니다.').waitFor();
  await capture(composer, 'settings');
  await button(search, '검색').click();
  await text(team, work).waitFor();
  await button(team, '협업 제안').click();
  await team.getByLabel('함께할 일', { exact: true }).fill(proposal);
  await capture(team, 'desktop');
  await team.setViewportSize({ width: 390, height: 844 });
  await capture(team, 'mobile');
  await team.setViewportSize({ width: 320, height: 760 });
  await capture(team, 'small');
  await button(team, '제안 보내기').click();
  // The textarea can still match the proposal text while the POST is in flight.
  await team.waitForURL(url => url.pathname.startsWith(projectPath + '/proposals/'));
  await text(team.locator('.pr-origin'), proposal).waitFor();
  const thread = new URL(team.url()).pathname;
  assert.match(thread, /\/proposals\//);
  assert.equal((await guest.request.get(thread.replace('/my/', '/v1/me/'))).status(), 401);
  await team.setViewportSize({ width: 1440, height: 900 });
  await link(team, '보낸 제안').click();
  await team.locator('a[href="' + thread + '"]').click();
  await text(team, proposal).waitFor();
  await optIn.uncheck();
  await save.click();
  await text(composer, '새 협업 제안을 받지 않습니다.').waitFor();
  await composer.setViewportSize({ width: 390, height: 844 });
  await link(composer, '내 활동에서 받은 제안 보기').click();
  const item = composer.locator('a[href="' + thread + '"]');
  await item.waitFor();
  assert.ok((await item.innerText()).includes(proposal));
  await capture(composer, 'activity');
  await item.click();
  await button(composer, '참여 신청').waitFor();
  await composer.getByRole('textbox', { name: '답장', exact: true }).fill(reply);
  await button(composer, '답장 보내기').click();
  await text(composer.getByRole('list', { name: '주고받은 답장' }), reply).waitFor();
  assert.equal((await composer.request.get(detail)).status(), 404);
  await capture(composer, 'thread');
  await button(team, '새로고침').click();
  await text(team.getByRole('list', { name: '주고받은 답장' }), reply).waitFor();
  assert.equal(await button(team, '참여 승인').count(), 0);
  await button(composer, '참여 신청').click();
  await text(composer, '참여 승인 대기 중').waitFor();
  assert.equal((await composer.request.get(detail)).status(), 404);
  await button(team, '새로고침').click();
  await button(team, '참여 승인').waitFor();
  await capture(team, 'approval');
  await button(team, '참여 승인').click();
  await button(team, '승인 확정').click();
  await text(team, '제안을 받은 사람이 프로젝트에 참여 중입니다.').waitFor();
  await button(composer, '새로고침').click();
  await link(composer, '내 프로젝트 열기').click();
  await composer.getByText('외부 참여자 · 참여 중').waitFor();
  const view = await (await composer.request.get(detail)).json();
  assert.ok(view.participant && !view.member && !view.canManage && !view.proposals);
  assert.deepEqual(errors, []);
  process.stdout.write('PASS 제안 수신 선택, 팀의 동료 찾기, 내 활동과 답장, 신청과 승인 후에만 외부 참여\n');
} finally {
  await browser.close();
}
