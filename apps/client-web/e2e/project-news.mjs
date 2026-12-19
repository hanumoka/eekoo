// Run only in the disposable platform-web-check database.
import assert from 'node:assert/strict';
import { chromium } from 'playwright';

const origin = process.env.ZM_WEB_URL;
assert.equal(origin, 'http://localhost:14600');
const browser = await chromium.launch({ headless: true, channel: process.env.PLAYWRIGHT_CHANNEL ?? 'msedge' });
const button = (page, name) => page.getByRole('button', { name, exact: true });
const link = (page, name) => page.getByRole('link', { name, exact: true });
const matches = (page, text) => page.getByRole('link').filter({ hasText: text });
const errors = [];
async function signIn(page, subject) {
  await page.getByRole('combobox', { name: '시험 사용자', exact: true }).selectOption(subject);
  await page.getByRole('combobox', { name: '모의 로그인 제공자', exact: true }).selectOption('google');
  await page.getByRole('checkbox').check();
  await button(page, '모의 로그인').click();
}
async function view(page, name) {
  await page.evaluate(() => document.fonts.ready);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), page.viewportSize().width);
  if (process.env.ZM_NEWS_SHOTS) await page.screenshot({ path: process.env.ZM_NEWS_SHOTS + '/' + name + '.png', fullPage: true });
}
try {
  const maker = await browser.newPage({ baseURL: origin, viewport: { width: 1440, height: 900 } });
  const reader = await browser.newPage({ baseURL: origin, viewport: { width: 390, height: 844 } });
  for (const page of [maker, reader]) {
    page.setDefaultTimeout(15000);
    page.on('pageerror', e => errors.push(e.message));
  }
  const team = '주말 제작소 ' + crypto.randomUUID().slice(0, 5);
  await maker.goto('/login?next=/profile');
  await signIn(maker, 'alice');
  await button(maker, '스튜디오 만들기').click();
  await maker.getByRole('textbox', { name: '스튜디오 이름' }).fill(team);
  await button(maker, '만들기').click();
  await button(maker, team + ' 이름 변경').waitFor();
  async function project(kind, name, intro) {
    await maker.goto('/my/projects/new');
    if (kind !== 'game') await maker.getByLabel('운영 주체').selectOption({ label: team });
    await maker.getByLabel('프로젝트 종류').selectOption(kind);
    await maker.getByLabel('프로젝트 이름', { exact: true }).fill(name);
    await button(maker, '프로젝트 만들기').click();
    await maker.locator('#intro').fill(intro);
    await maker.getByLabel('프로젝트 소개 공개').check();
    await button(maker, '프로젝트 소개 저장').click();
    await maker.getByText('프로젝트 소개를 저장했습니다.', { exact: true }).waitFor();
    const href = await link(maker, '소개 보기').getAttribute('href');
    await button(maker, '프로젝트 소식').click();
    return href;
  }
  async function publish(title, content) {
    await maker.getByLabel('소식 제목').fill(title);
    await maker.getByLabel('소식 내용').fill(content);
    await button(maker, '소식 공개').click();
    await maker.getByText('소식을 공개했습니다.', { exact: true }).waitFor();
    await button(maker, '안내 닫기').click();
    await maker.getByText(title, { exact: true }).waitFor();
  }
  const game = await project('game', '두 개의 열쇠', '둘이서 각자 가진 열쇠를 사용해 문을 여는 퍼즐 게임입니다.');
  await reader.goto(game);
  await link(reader, '로그인하고 구독하기').click();
  await signIn(reader, 'bob');
  await button(reader, '프로젝트 구독').waitFor();
  assert.equal(new URL(reader.url()).pathname, game);
  await link(reader, '구독 소식').click();
  await link(reader, '프로젝트 둘러보기').waitFor();
  await reader.goto(game);
  await button(reader, '프로젝트 구독').click();
  await link(reader, '구독 소식 보기').click();
  await reader.getByText('아직 볼 수 있는 소식이 없어요').waitFor();
  await button(reader, '구독 중 1').click();
  await matches(reader, '두 개의 열쇠').waitFor();
  const puzzleTitle = '방 번호 입력이 쉬워졌어요';
  await maker.getByLabel('소식 제목').fill(puzzleTitle);
  await button(maker, '프로젝트 소식').click();
  await button(maker, '프로젝트 소식').click();
  assert.equal(await maker.getByLabel('소식 제목').inputValue(), puzzleTitle);
  await publish(puzzleTitle, '친구에게 받은 네 자리 번호를 한 번에 붙여 넣을 수 있어요. 마지막 칸까지 채우면 바로 입장합니다.');
  await publish('첫 번째 방의 단서를 공개합니다', '문 옆에 새긴 달의 모양을 살펴보세요. 두 사람의 화면에 서로 다른 단서가 숨어 있습니다.');
  await view(maker, 'editor');
  await maker.setViewportSize({ width: 390, height: 844 });
  await view(maker, 'mobile-editor');
  await maker.setViewportSize({ width: 1440, height: 900 });
  await project('tool', '파일 정리 도구', '파일 이름을 한 번에 바꿉니다.');
  await publish('확장자 보존 기능', '구독하지 않은 프로젝트의 글입니다.');
  const calendar = await project('web', '우리의 일정', '다 같이 만날 수 있는 날을 찾아보세요.');
  await reader.goto(calendar);
  await button(reader, '프로젝트 구독').click();
  await link(reader, '구독 소식 보기').waitFor();
  await view(reader, 'intro');
  const title = '모두 가능한 날짜를 달력에서 바로 찾아보세요';
  await publish(title, '참여자가 모두 선택한 날짜에 별표를 붙였어요.\n여러 날짜가 겹치면 가장 이른 날부터 확인할 수 있습니다.');
  await link(reader, 'Eekoo').click();
  const homeNews = reader.locator('.home-news');
  await matches(homeNews, title).waitFor();
  assert.equal(await matches(homeNews, puzzleTitle).count(), 1);
  assert.equal(await matches(homeNews, '확장자 보존 기능').count(), 0);
  await link(reader, '구독 소식').click();
  await matches(reader, title).waitFor();
  assert.equal(await matches(reader, puzzleTitle).count(), 1);
  assert.equal(await matches(reader, '확장자 보존 기능').count(), 0);
  await view(reader, 'mobile');
  await reader.setViewportSize({ width: 320, height: 720 });
  await view(reader, 'small');
  await reader.setViewportSize({ width: 1440, height: 900 });
  await view(reader, 'desktop');
  await matches(reader, title).click();
  await link(reader, '프로젝트 소개 보기').waitFor();
  const old = reader.url();
  await view(reader, 'post');
  await button(maker, '비공개로 변경').click();
  await button(maker, '다시 공개').waitFor();
  await reader.reload();
  await reader.getByRole('alert').waitFor();
  assert.equal(await reader.getByText(title).count(), 0);
  await link(reader, '구독 소식으로').click();
  await matches(reader, puzzleTitle).waitFor();
  assert.equal(await matches(reader, title).count(), 0);
  await button(maker, '다시 공개').click();
  await button(maker, '비공개로 변경').waitFor();
  await button(reader, '새로고침').click();
  await matches(reader, title).waitFor();
  await button(reader, '구독 중 2').click();
  await matches(reader, '우리의 일정').click();
  await button(reader, '구독 해제').click();
  await button(reader, '프로젝트 구독').waitFor();
  await reader.goto('/');
  await matches(homeNews, puzzleTitle).waitFor();
  assert.equal(await matches(homeNews, title).count(), 0);
  await reader.goto(old);
  await reader.getByRole('alert').waitFor();
  assert.equal(await reader.getByText(title).count(), 0);
  assert.deepEqual(errors, []);
  process.stdout.write('PASS 결과물 전 구독, 개인과 팀의 공개 소식만 모아 보기, 비공개와 구독 해제 뒤 예전 주소 차단\n');
} finally {
  await browser.close();
}
