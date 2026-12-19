// Run only through scripts/platform-web-check.mjs. Every browser has its own session.
import assert from 'node:assert/strict';
import { chromium } from 'playwright';

const origin = process.env.ZM_WEB_URL;
assert.equal(origin, 'http://localhost:14600');
const browser = await chromium.launch({ headless: true, channel: process.env.PLAYWRIGHT_CHANNEL ?? 'msedge' });
const button = (p, name) => p.getByRole('button', { name, exact: true });
const errors = [];
async function login(subject, next = '/profile') {
  const page = await browser.newPage({ baseURL: origin, viewport: { width: 1440, height: 900 } });
  page.on('pageerror', error => errors.push(error.message));
  await page.goto('/login?' + new URLSearchParams({ next }));
  await page.getByRole('combobox', { name: '시험 사용자', exact: true }).selectOption(subject);
  await page.getByRole('combobox', { name: '모의 로그인 제공자', exact: true }).selectOption('google');
  await page.getByRole('checkbox').check();
  await button(page, '모의 로그인').click();
  await page.waitForURL(u => u.pathname === next);
  return page;
}
const link = (p, name) => p.getByRole('link', { name, exact: true });
const check = (p, name) => p.getByRole('checkbox', { name, exact: true });
let step = '공통 역할 추가';
try {
  const operator = await login('owner', '/admin/');
  await link(operator, '공통 역할 관리').click();
  const add = operator.getByLabel('새 역할', { exact: false });
  await add.fill('음향');
  await button(operator, '역할 추가').click();
  await button(operator, '음향 이름 변경').waitFor();
  const author = await login('alice', '/my/projects');
  await author.setViewportSize({ width: 390, height: 844 });
  async function publish(name, text, role) {
    step = name;
    await author.goto('/my/projects');
    await link(author, '프로젝트 만들기').click();
    await author.getByLabel('프로젝트 이름', { exact: true }).fill(name);
    await button(author, '프로젝트 만들기').click();
    await author.getByRole('heading', { name, exact: true }).waitFor();
    await author.getByRole('button', { name: /^모집 글/ }).click();
    await author.locator('#recruit').fill(text);
    if (role) {
      await check(author, role).check();
      if (name === '비밀의 방') {
        await check(author, '기획').check();
        await check(author, '개발').check();
        assert.ok(await check(author, '테스트').isDisabled());
        await check(author, '기획').uncheck();
        assert.ok(await check(author, '테스트').isEnabled());
        await check(author, '테스트').check();
      }
    }
    await check(author, '모집 글 공개').check();
    await button(author, '모집 글 저장').click();
    await link(author, '모집 글 보기').waitFor();
    assert.equal(await author.evaluate(() => document.documentElement.scrollWidth), 390);
  }
  await publish('함께 쓰는 달력', '이용 안내를 수어 영상으로 만들기');
  await publish('정원 가꾸기', '계절별 배경 음악 작곡', '음향');
  await publish('비밀의 방', '문이 열릴 때 들릴 효과음 만들기', '음향');
  step = '역할과 설명 조합';
  const guest = await browser.newPage({ baseURL: origin, viewport: { width: 390, height: 844 } });
  guest.on('pageerror', error => errors.push(error.message));
  await guest.goto('/?section=recruit');
  const filter = guest.getByRole('combobox', { name: '공통 역할' });
  const input = guest.getByRole('searchbox');
  const list = guest.getByRole('list', { name: '모집 중인 글' });
  for (const label of ['개발', '테스트']) {
    await filter.selectOption({ label });
    await guest.getByText('모집 중인 글 1건', { exact: true }).waitFor();
    await list.getByText('비밀의 방').waitFor();
  }
  await filter.selectOption({ label: '음향' });
  await guest.getByText('모집 중인 글 2건', { exact: true }).waitFor();
  const both = guest.url();
  await input.fill('효과음');
  await guest.getByText('모집 중인 글 1건', { exact: true }).waitFor();
  await list.getByText('비밀의 방').click();
  await link(guest, '음향 모집 글 찾기').click();
  await guest.getByText('모집 중인 글 2건', { exact: true }).waitFor();
  await input.fill('수어');
  await guest.getByText('조건에 맞는 모집 글이 없습니다.').waitFor();
  await filter.selectOption('');
  await list.getByText('함께 쓰는 달력').waitFor();
  assert.equal(await guest.evaluate(() => document.documentElement.scrollWidth), 390);
  step = '역할 변경과 사용 중지';
  await button(operator, '음향 이름 변경').click();
  await operator.getByRole('textbox', { name: '음향 이름 변경' }).fill('소리');
  await button(operator, '저장').click();
  await button(operator, '소리 사용 중지').waitFor();
  await guest.goto(both);
  await list.getByText('소리', { exact: true }).first().waitFor();
  await button(operator, '소리 사용 중지').click();
  await button(operator, '소리 다시 사용').waitFor();
  await guest.reload();
  await guest.getByText('조건에 맞는 모집 글이 없습니다.').waitFor();
  await button(guest, '전체 보기').click();
  await list.getByText('비밀의 방').waitFor();
  await button(operator, '소리 다시 사용').click();
  await button(operator, '소리 사용 중지').waitFor();
  await guest.goto(both);
  await guest.getByText('모집 중인 글 2건', { exact: true }).waitFor();
  assert.deepEqual(errors, []);
  process.stdout.write('PASS 공통 역할 관리, 역할을 고른 모집 글과 설명만 적은 글, 비회원 검색과 기존 링크\n');
} catch (error) {
  console.log('실패 단계', step, error.name, error.stack?.match(/recruitment-roles\.mjs:\d+/)?.[0]);
  throw error;
} finally {
  await browser.close();
}
