// Run through scripts/platform-web-check.mjs. Intercept the destination only in the guest browser.
import assert from 'node:assert/strict';
import { chromium } from 'playwright';

const origin = process.env.ZM_WEB_URL;
assert.equal(origin, 'http://localhost:14600');
const browser = await chromium.launch({ headless: true, channel: process.env.PLAYWRIGHT_CHANNEL ?? 'msedge' });
const destination = 'https://dates.example.test/choose?group=weekend';
const title = '주말에 만나요';
const content = '친구들이 함께 모일 수 있는 모임 날짜를 찾아보세요. 가능한 날을 고르면 모두에게 맞는 날짜를 알려 드려요.';
const errors = [];
const button = (page, name) => page.getByRole('button', { name, exact: true });
const link = (page, name) => page.getByRole('link', { name, exact: true });
const fits = async page => assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), page.viewportSize().width);
try {
  const editor = await browser.newPage({ baseURL: origin, viewport: { width: 1440, height: 900 } });
  const guest = await browser.newPage({ baseURL: origin, viewport: { width: 390, height: 844 } });
  for (const p of [editor, guest]) p.on('pageerror', error => errors.push(error.message));
  await editor.goto('/login?next=/my/projects/new');
  await editor.getByRole('combobox', { name: '시험 사용자', exact: true }).selectOption('alice');
  await editor.getByRole('combobox', { name: '모의 로그인 제공자', exact: true }).selectOption('google');
  await editor.getByRole('checkbox').check();
  await button(editor, '모의 로그인').click();
  await editor.getByLabel('프로젝트 종류').selectOption('web');
  await editor.getByLabel('프로젝트 이름', { exact: true }).fill(title);
  await button(editor, '프로젝트 만들기').click();
  await editor.locator('#intro').fill(content);
  const address = editor.getByLabel('외부 링크', { exact: false });
  const show = editor.getByLabel('소개에 링크 표시');
  const save = button(editor, '프로젝트 소개 저장');
  const store = async () => {
    const response = editor.waitForResponse(r => r.url().endsWith('/intro') && r.request().method() === 'PUT');
    await save.click();
    assert.equal((await response).status(), 200);
    await editor.getByText('프로젝트 소개를 저장했습니다.', { exact: true }).waitFor();
    await button(editor, '안내 닫기').click();
  };
  await editor.getByLabel('프로젝트 소개 공개').check();
  await address.fill('http://dates.example.test');
  assert.ok(await save.isDisabled());
  await address.fill(destination);
  assert.ok(!(await show.isChecked()));
  await store();
  const intro = await link(editor, '소개 보기').getAttribute('href');
  const card = guest.locator('a[href="' + intro + '"]');
  const action = link(guest, '웹 서비스 열기');
  await guest.goto(intro);
  await guest.getByText(content, { exact: true }).waitFor();
  assert.equal(await action.count(), 0);
  assert.ok(!(await guest.content()).includes('dates.example.test'));

  await show.check();
  await store();
  await guest.goto('/');
  await guest.getByRole('searchbox').fill('모임 날짜');
  await card.getByText('외부 링크', { exact: true }).waitFor();
  await card.click();
  await action.waitFor();
  await fits(guest);
  assert.equal(await action.getAttribute('href'), destination);
  await guest.context().route(destination, route => route.fulfill({ contentType: 'text/html; charset=utf-8',
    body: '<title>모임 날짜</title><label><input type="checkbox">토요일</label>' }));
  const opened = guest.waitForEvent('popup');
  await action.click();
  const service = await opened;
  await service.getByLabel('토요일').check();
  assert.equal(service.url(), destination);
  assert.ok(await service.getByLabel('토요일').isChecked());
  assert.deepEqual(await service.evaluate(() => [window.opener === null, document.referrer]), [true, '']);
  await service.close();
  assert.equal(new URL(guest.url()).pathname, intro);
  await guest.setViewportSize({ width: 320, height: 740 });
  await fits(guest);

  await editor.reload();
  await show.waitFor();
  assert.ok(await show.isChecked());
  await address.fill('https://dates.example.test/other');
  assert.ok(!(await show.isChecked()));
  await address.fill(destination);
  await store();
  await guest.goto(intro);
  await guest.getByText(content, { exact: true }).waitFor();
  assert.equal(await action.count(), 0);
  await guest.goto('/?' + new URLSearchParams({ q: '모임 날짜' }));
  await card.waitFor();
  assert.equal(await card.getByText('외부 링크', { exact: true }).count(), 0);
  await editor.setViewportSize({ width: 390, height: 844 });
  await fits(editor);
  await address.fill('');
  await store();
  await editor.reload();
  await address.waitFor();
  assert.equal(await address.inputValue(), '');
  assert.deepEqual(errors, []);
  process.stdout.write('PASS 외부 주소 비공개 저장, 검색과 비회원 새 탭 이동, 주소 변경 시 표시 해제, 숨김과 삭제\n');
} finally {
  await browser.close();
}
