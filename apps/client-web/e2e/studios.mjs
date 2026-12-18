// Run only through scripts/platform-web-check.mjs. Every browser has its own session.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { chromium } from 'playwright';

const origin = process.env.ZM_WEB_URL;
const url = new URL(process.env.ZM_TEST_DATABASE_URL ?? 'http://missing.invalid');
assert.equal(origin, 'http://localhost:14600');
assert.ok(url.hostname === '127.0.0.1' && url.port === '15438' && /^\/zmwebui_[a-f0-9]{12}$/.test(url.pathname));
const { Pool } = createRequire(new URL('../../api/package.json', import.meta.url))('pg');
const db = new Pool({ connectionString: url.toString() });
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
async function create(page, name) {
  await button(page, '스튜디오 만들기').click();
  const field = page.getByRole('textbox', { name: '스튜디오 이름' });
  await field.fill('가'.repeat(41));
  assert.ok(await button(page, '만들기').isDisabled());
  await field.fill(`  ${name}  `);
  await button(page, '만들기').click();
  await button(page, name + ' 이름 변경').waitFor();
  const { studios } = await (await page.request.get('/v1/me/studios')).json();
  return studios.find(team => team.name === name);
}

try {
  const member = await login('alice');
  const operator = await login('owner', '/admin/');
  const { id } = await (await member.request.get('/v1/me')).json();
  const search = operator.getByRole('searchbox', { name: /회원 ID/ });
  for (const name of ['별빛 수집가', '달빛 수집가']) {
    await member.getByRole('textbox', { name: '활동명' }).fill(name);
    await button(member, '활동명 저장').click();
    await member.getByText(name, { exact: true }).waitFor();
    await search.fill(name);
    await search.press('Enter');
    await operator.locator('article.operator-item').filter({ hasText: 'ID ' + id })
      .getByRole('heading', { name, exact: true }).waitFor();
  }
  await member.setViewportSize({ width: 390, height: 844 });
  await member.reload();
  await button(member, '스튜디오 만들기').click();
  await member.getByRole('textbox', { name: '스튜디오 이름' }).press('Escape');
  assert.equal((await (await member.request.get('/v1/me/studios')).json()).studios.length, 0);
  const first = await create(member, '달빛 공방');
  const second = await create(member, '두 번째 작업실');
  assert.equal(first.role, 'admin');
  assert.notEqual(first.id, second.id);
  await button(member, '달빛 공방 이름 변경').click();
  await member.getByRole('textbox', { name: '스튜디오 이름' }).fill('별빛 공방');
  await button(member, '변경 사항 저장').click();
  await button(member, '별빛 공방 이름 변경').waitFor();
  assert.equal((await member.request.get('/v1/operator/members')).status(), 403);

  const teammate = await login('bob');
  assert.equal((await (await teammate.request.get('/v1/me/studios')).json()).studios.length, 0);
  const other = await create(teammate, '동료의 팀');
  // Existing membership is a fixture, independent of the creation flow.
  await db.query("INSERT INTO studio_members(studio_id,user_id,role) VALUES($1,$2,'member')", [other.id, id]);
  await member.reload();
  await button(member, '별빛 공방 이름 변경').waitFor();
  await button(member, '두 번째 작업실 이름 변경').waitFor();
  await member.getByRole('listitem').filter({ hasText: '동료의 팀' }).getByText('구성원', { exact: true }).waitFor();
  assert.equal(await button(member, '동료의 팀 이름 변경').count(), 0);
  assert.equal(await member.evaluate(() => document.documentElement.scrollWidth), 390);
  await member.goto('/account');
  const effects = member.getByRole('region', { name: '탈퇴할 때 내 스튜디오에 생기는 변화' });
  await effects.getByText(/별빛 공방.*팀 활동도 종료/).waitFor();
  await effects.getByText(/동료의 팀.*팀은 유지/).waitFor();
  await teammate.goto('/account');
  await teammate.getByText(/다른 구성원에게 관리자 권한을 넘겨야/).waitFor();
  assert.ok(await button(teammate, '재인증 후 조회 링크 준비').isDisabled());
  await member.goto('/admin/');
  await member.getByText('운영자만 볼 수 있는 화면입니다.', { exact: true }).waitFor();
  assert.deepEqual(errors, []);
  process.stdout.write('PASS 회원 ID 유지, 두 팀 생성과 이름 변경, 팀별 권한, 운영자 조회 제한, 탈퇴 전 안내\n');
} finally {
  await browser.close();
  await db.end();
}
