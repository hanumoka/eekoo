// This test runs against a disposable database. Keep the anonymous visitor in a separate context.
import assert from 'node:assert/strict';
import { chromium } from 'playwright';

const origin = process.env.ZM_WEB_URL;
assert.equal(origin, 'http://localhost:14600');
const browser = await chromium.launch({ headless: true, channel: process.env.PLAYWRIGHT_CHANNEL ?? 'msedge' });
const button = (p, name) => p.getByRole('button', { name, exact: true });
const link = (p, name) => p.getByRole('link', { name, exact: true });
const article = (p, name) => p.getByRole('article', { name, exact: true });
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
  if (process.env.ZM_CREDIT_SHOTS) await page.screenshot({ path: process.env.ZM_CREDIT_SHOTS + '/' + name + '.png', fullPage: true });
}
try {
  const maker = await open('alice'), designer = await open('bob'), guest = await open();
  const studio = '달력 제작소 ' + crypto.randomUUID().slice(0, 5);
  const first = '날짜 선택 화면', second = '반복 일정 화면';
  const work = '가능한 날을 고르고 다시 바꾸는 화면을 설계했습니다.';
  const internal = '반복 규칙을 정리했습니다.';
  const secret = '다음 달 내부 검토';
  await designer.getByLabel('활동명', { exact: true }).fill('은하수');
  if (await button(designer, '활동명 저장').isEnabled()) {
    await button(designer, '활동명 저장').click();
    await text(designer, '활동명을 저장했습니다.').waitFor();
  }
  await button(maker, '스튜디오 만들기').click();
  await maker.getByRole('textbox', { name: '스튜디오 이름' }).fill(studio);
  await button(maker, '만들기').click();
  await button(maker, studio + ' 이름 변경').waitFor();
  await maker.goto('/my/projects/new');
  await maker.getByLabel('운영 주체').selectOption({ label: studio });
  await maker.getByLabel('프로젝트 종류').selectOption('web');
  await maker.getByLabel('프로젝트 이름', { exact: true }).fill('우리의 모임');
  await maker.getByLabel('스튜디오 외부 참여 허용').check();
  await maker.getByLabel('외부 참여 방식').selectOption('free');
  await button(maker, '프로젝트 만들기').click();
  await maker.locator('#intro').fill('다 같이 만날 수 있는 날짜를 찾아보세요.');
  await maker.getByLabel('외부 링크', { exact: false }).fill('https://calendar.example.test');
  await maker.getByLabel('소개에 링크 표시').check();
  await maker.getByLabel('프로젝트 소개 공개').check();
  await button(maker, '프로젝트 소개 저장').click();
  const intro = await link(maker, '소개 보기').getAttribute('href');
  const project = new URL(maker.url()).pathname;
  for (const [name, description] of [[first, '모두가 선택한 날짜에 별표가 생깁니다.'], [second, '다음 모임 날짜를 정합니다.']]) {
    await button(maker, '결과물 추가').click();
    await maker.getByLabel('결과물 이름').fill(name);
    await maker.getByLabel('결과물 설명').fill(description);
    if (name === first) await maker.getByLabel('결과물 링크 (선택)').fill('https://calendar.example.test/pick');
    await button(maker, '결과물 저장').click();
    await article(maker, name).waitFor();
  }
  await designer.goto(intro);
  await button(designer, '참여하기').click();
  await link(designer, '내 프로젝트에서 보기').click();
  await button(designer, '작업 맡기기').click();
  await designer.getByLabel('작업 이름').fill(secret);
  await button(designer, '작업 등록').click();
  await button(designer, '완료').click();
  await designer.getByRole('button', { name: '완료', pressed: true, exact: true }).waitFor();
  await designer.goto(project);
  for (const [name, value] of [[first, work], [second, internal]]) {
    const row = article(designer, name);
    assert.equal(await button(row, '결과물 공개').count(), 0);
    await button(row, '내가 한 일 기록').click();
    if (name === first) await row.getByLabel('완료한 작업 연결 (선택)').selectOption({ label: secret });
    await row.getByLabel('내가 한 일', { exact: true }).fill(value);
    await button(row, '기여 저장').click();
    await text(row, value).waitFor();
  }
  await button(designer, '안내 닫기').click();
  await capture(designer, 'project');
  await link(designer, '내 프로필').click();
  await link(designer, '기여와 포트폴리오 관리').click();
  const choose = name => button(article(designer, name), '프로필에 표시');
  assert.equal(await choose(first).isDisabled(), true);
  await maker.reload();
  await button(article(maker, first), '결과물 공개').click();
  await button(article(maker, first), '결과물 숨기기').waitFor();
  await guest.goto(intro);
  await text(guest, first).waitFor();
  assert.doesNotMatch(await guest.locator('main').innerText(), /반복 일정|설계했습니다|내부 검토|은하수/);
  await capture(guest, 'intro');
  await designer.reload();
  assert.equal(await choose(second).isDisabled(), true);
  await choose(first).click();
  await button(designer, '표시 해제').waitFor();
  await button(designer, '외부 공유 켜기').waitFor();
  const profile = await link(designer, '회원에게 보이는 프로필').getAttribute('href');
  await maker.goto(profile);
  await text(maker, work).waitFor();
  await guest.goto(profile);
  await link(guest, '로그인하고 보기').waitFor();
  await button(designer, '외부 공유 켜기').click();
  const shared = await link(designer, '공유 화면 보기').getAttribute('href');
  await button(designer, '안내 닫기').click();
  await capture(designer, 'manage');
  await guest.goto(shared);
  await text(guest, work).waitFor();
  assert.doesNotMatch(await guest.locator('main').innerText(), /반복 일정|내부 검토|규칙을 정리/);
  await capture(guest, 'desktop');
  await guest.setViewportSize({ width: 390, height: 844 });
  await capture(guest, 'mobile');
  await guest.getByRole('link').filter({ hasText: first }).click();
  await text(guest, '링크로 연 결과물').waitFor();
  const outputAddress = guest.url();
  await capture(guest, 'from-profile');
  await guest.goto(shared);
  await text(guest, work).waitFor();
  await maker.goto(outputAddress);
  await button(maker, '제작자에게 의견 보내기').click();
  assert.equal(await maker.getByLabel('의견을 보낼 대상').locator('option:checked').innerText(), first);
  await designer.setViewportSize({ width: 390, height: 844 });
  await capture(designer, 'mobile-manage');
  await designer.setViewportSize({ width: 320, height: 720 });
  await capture(designer, 'small');
  await button(designer, '표시 해제').click();
  await choose(first).waitFor();
  await guest.reload();
  await text(guest, '현재 표시할 기여가 없습니다.').waitFor();
  await choose(first).click();
  await button(designer, '표시 해제').waitFor();
  await guest.reload();
  await text(guest, work).waitFor();
  await maker.goto(project);
  await button(article(maker, first), '결과물 숨기기').click();
  await button(article(maker, first), '결과물 공개').waitFor();
  await guest.reload();
  await text(guest, '현재 표시할 기여가 없습니다.').waitFor();
  await designer.reload();
  await text(designer, '공개 중단으로 숨김 · 표시 선택 유지').waitFor();
  await guest.goto(outputAddress);
  await text(guest, '요청한 결과물은 지금 볼 수 없습니다.').waitFor();
  assert.equal(await text(guest, first).count(), 0);
  await guest.goto(shared);
  await text(guest, '현재 표시할 기여가 없습니다.').waitFor();
  await button(designer, '외부 공유 끄기').click();
  await button(designer, '외부 공유 켜기').waitFor();
  await guest.reload();
  await guest.getByRole('alert').waitFor();
  assert.deepEqual(errors, []);
  process.stdout.write('PASS 결과물별 기여 선택, 회원 프로필과 익명 링크 분리, 표시 해제와 결과물 비공개 및 공유 중단 확인\n');
} finally {
  await browser.close();
}
