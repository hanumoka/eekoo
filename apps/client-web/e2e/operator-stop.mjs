// 운영자 게임 중지·계정 이용 정지 화면 시험 (zm-docs DEC-0274 5단계, DEC-0253·0254·0255·0271).
// 반드시 platform-web-check의 독립 환경에서 실행한다. 다른 회원이 플레이하는 동안 운영자가 커뮤니티 운영 화면에서
// 사유를 적고 게임을 중지하면 플레이 화면이 안내와 함께 닫히고, 목록·공유 주소는 한 줄 안내만 보이며, 소유자는
// 내 게임에서 사유를 본다. 해제하면 게임이 돌아온다. 계정 이용 정지는 플레이를 막고 그 회원의 게임은 그대로 둔다.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright';

async function main() {
const root = fileURLToPath(new URL('../../../', import.meta.url));
const requireApi = createRequire(join(root, 'apps/api/package.json'));
const { register } = await import(pathToFileURL(requireApi.resolve('tsx/esm/api')).href);register();
const { createZip } = await import('../../../packages/cli/src/bundle.ts');
const origin = process.env.ZM_WEB_URL;
assert.equal(origin, 'http://localhost:14600');
assert.match(new URL(process.env.ZM_TEST_DATABASE_URL ?? 'http://missing.invalid').pathname, /^\/zmwebui_[a-f0-9]{12}$/);
const output = join(root, 'apps/client-web/e2e-out', `operator-stop-${Date.now()}`);
await mkdir(output, { recursive: true });
const checks = [], errors = [];
const browser = await chromium.launch({ headless: true, channel: process.env.PLAYWRIGHT_CHANNEL ?? 'msedge' });
const pass = message => { checks.push(message);console.info('PASS '+message); };
async function open() {
  const context = await browser.newContext({ baseURL: origin, viewport: { width: 1280, height: 900 } });
  const page = await context.newPage();page.setDefaultTimeout(20000);
  page.on('pageerror', () => errors.push('브라우저 스크립트 오류'));
  return page;
}
const visitor = await open(), creator = await open(), player = await open(), operator = await open();
const tag = randomBytes(3).toString('hex');
const name = `중지 시험 게임 ${tag}`, description = `중지 시험 소개 ${tag}`;
const stopReason = `시험용 중지 사유 ${tag}`, suspendReason = `시험용 이용 정지 사유 ${tag}`;
const unavailable = '이용할 수 없는 게임입니다.';
let completed = false, step = 'start', failure = null;
async function api(page, path, method = 'GET', data, zip = false) {
  const me = method === 'GET' ? null : await (await page.request.get('/v1/me')).json();
  const response = await page.request.fetch('/v1'+path, {
    method, headers: { Origin: origin, ...(me ? { 'x-csrf-token': me.csrf } : {}), ...(zip ? { 'content-type': 'application/zip' } : {}) },
    ...(data === undefined ? {} : { data }),
  });
  assert.equal(response.status(), 200, `${method} ${path}`);
  return response.json();
}
async function login(page, subject, next) {
  await page.goto(`${origin}/login?${new URLSearchParams({ next })}`);
  await page.getByRole('heading', { name: '로그인', exact: true }).waitFor();
  await page.getByRole('combobox', { name: '시험 사용자', exact: true }).selectOption(subject);
  await page.getByRole('combobox', { name: '모의 로그인 제공자', exact: true }).selectOption('google');
  await page.getByRole('checkbox').check();
  await page.getByRole('button', { name: '모의 로그인', exact: true }).click();
  await page.getByRole('link', { name: '내 계정', exact: true }).waitFor();
}
const listed = async page => {
  await page.goto(origin+'/games');
  await page.getByRole('heading', { name: '게임', level: 1 }).waitFor();
  await page.getByRole('list', { name: '공개 게임 목록' }).or(page.getByText('아직 공개된 게임이 없습니다.')).first().waitFor();
  return page.getByText(name, { exact: true }).count();
};
try {
  step = 'creator:publish';
  await login(creator, 'alice', '/my/games');
  const game = await api(creator, '/developer/apps', 'POST', { name, creatorName: `중지 시험 제작자 ${tag}` });
  const ticket = await api(creator, `/developer/apps/${game.id}/version-uploads`, 'POST', { description, rightsConfirmed: true, noPaymentsOrAdsConfirmed: true });
  const html = `<!doctype html><html lang="ko"><meta charset="utf-8"><title>${name}</title><h1>${name}</h1></html>`;
  const version = await api(creator, `/developer/apps/${game.id}/version-uploads/${ticket.uploadId}`, 'PUT', await createZip([{ path: 'index.html', data: Buffer.from(html) }]), true);
  await assert.doesNotReject(async () => {
    for (let i = 0; i < 80; i++) {
      if ((await api(creator, `/developer/apps/${game.id}/versions`)).find(item => item.id === version.id)?.validationStatus === 'passed') return;
      await new Promise(done => setTimeout(done, 150));
    }
    throw new Error('worker 검사 대기 시간 초과');
  });
  const state = async () => (await api(creator, '/developer/apps')).find(item => item.id === game.id);
  await api(creator, `/developer/apps/${game.id}/releases`, 'POST', { versionId: version.id, revision: (await state()).revision });
  assert.equal(await listed(visitor), 1);
  pass('회원이 게임을 올리고 공개함');

  step = 'player:not-operator';
  await login(player, 'bob', '/');
  assert.equal(await player.getByRole('link', { name: '운영', exact: true }).count(), 0, '운영자가 아니면 운영 링크 없음');
  await player.goto(origin+'/operator');
  await player.getByRole('heading', { name: '운영자만 볼 수 있는 화면입니다.' }).waitFor();
  pass('운영자가 아닌 회원에게는 운영 화면이 보이지 않음');

  step = 'player:play';
  await player.goto(`${origin}/games/${game.id}/play`);
  await player.getByRole('button', { name: '동의하고 플레이', exact: true }).click();
  await player.frameLocator('iframe').getByRole('heading', { name, exact: true }).waitFor();
  pass('다른 회원이 게임을 플레이하는 중');

  step = 'operator:stop';
  await login(operator, 'owner', '/');
  await operator.getByRole('link', { name: '운영', exact: true }).click();
  await operator.getByRole('heading', { name: '운영', level: 1 }).waitFor();
  await operator.getByRole('searchbox', { name: '게임 이름 또는 ID' }).fill(tag);
  await operator.getByRole('searchbox', { name: '게임 이름 또는 ID' }).press('Enter');
  const item = operator.locator('article.operator-item').filter({ has: operator.getByRole('heading', { name, exact: true }) });
  await item.getByText('공개 중', { exact: true }).waitFor();
  // A whitespace-only reason is refused and changes nothing (DEC-0255 1).
  await item.getByLabel('중지 사유').fill('   ');
  await item.getByRole('button', { name: '게임 중지', exact: true }).click();
  await operator.getByRole('alert').first().waitFor();
  await item.getByText('공개 중', { exact: true }).waitFor();
  await item.getByLabel('중지 사유').fill(stopReason);
  await item.getByRole('button', { name: '게임 중지', exact: true }).click();
  await operator.getByText(`「${name}」을 중지했습니다.`, { exact: false }).waitFor();
  await item.getByText('운영자 중지', { exact: true }).waitFor();
  await item.getByText(stopReason, { exact: true }).first().waitFor();
  await operator.screenshot({ path: join(output, 'operator-stopped.png'), fullPage: true });
  pass('운영자가 커뮤니티 운영 화면에서 게임을 찾아 사유와 함께 중지(빈 사유는 거부)');

  step = 'player:closed';
  await player.getByText('이 게임을 더 이상 플레이할 수 없어 닫았습니다.', { exact: true }).waitFor({ timeout: 30000 });
  assert.equal(await player.locator('iframe').count(), 0);
  await player.getByRole('heading', { name: unavailable }).waitFor();
  assert.equal(await player.getByText(stopReason).count(), 0, '다른 회원에게 사유를 보이지 않음');
  await player.screenshot({ path: join(output, 'player-closed.png') });
  await player.goto(`${origin}/games/${game.id}/play`);
  await player.getByText('이 게임은 지금 플레이할 수 없습니다.', { exact: true }).waitFor();
  assert.equal(await player.locator('iframe').count(), 0);
  pass('플레이 중인 화면은 안내와 함께 닫히고 플레이 주소로 다시 와도 실행되지 않음');

  step = 'visitor:hidden';
  assert.equal(await listed(visitor), 0);
  for (const id of [game.id, '00000000-0000-4000-8000-000000000000']) {
    await visitor.goto(`${origin}/games/${id}`);
    await visitor.getByRole('heading', { name: unavailable }).waitFor();
    assert.equal(await visitor.getByText(name).count(), 0);
    assert.equal(await visitor.getByText(description).count(), 0);
    assert.equal(await visitor.getByText(stopReason).count(), 0);
  }
  const stoppedAnswer = await visitor.request.get(`/v1/games/${game.id}`), missingAnswer = await visitor.request.get('/v1/games/00000000-0000-4000-8000-000000000000');
  assert.deepEqual([stoppedAnswer.status(), await stoppedAnswer.json()], [missingAnswer.status(), await missingAnswer.json()]);
  pass('목록에서 빠지고 공유 주소·공개 API는 없는 게임과 같은 한 줄 안내만 보임');

  step = 'creator:reason';
  await creator.goto(origin+'/my/games');
  const card = creator.locator('article.my-game').filter({ has: creator.getByRole('heading', { name, exact: true }) });
  await card.getByText('운영자가 이 게임을 중지했습니다.', { exact: true }).waitFor();
  await card.getByText(stopReason, { exact: true }).waitFor();
  assert.equal(await card.getByRole('button', { name: '먼저 플레이해 보기' }).isDisabled(), true);
  await creator.screenshot({ path: join(output, 'creator-stopped.png'), fullPage: true });
  pass('소유자는 내 게임에서 「운영자가 이 게임을 중지했습니다」와 사유를 보고 먼저 플레이는 막힘');

  step = 'operator:unstop';
  await item.getByLabel('해제 사유').fill('시험 문제 해결 확인');
  await item.getByRole('button', { name: '중지 해제', exact: true }).click();
  await operator.getByText(`「${name}」의 중지를 풀었습니다.`, { exact: true }).waitFor();
  await item.getByText('공개 중', { exact: true }).waitFor();
  await item.getByText('중지·해제 기록 (2)', { exact: true }).waitFor();
  assert.equal(await listed(visitor), 1);
  await visitor.goto(`${origin}/games/${game.id}`);
  await visitor.getByRole('heading', { name, exact: true, level: 1 }).waitFor();
  await player.goto(`${origin}/games/${game.id}/play`);
  await player.frameLocator('iframe').getByRole('heading', { name, exact: true }).waitFor();
  await player.getByRole('button', { name: '게임 닫고 소개로', exact: true }).click();
  await player.getByText('게임을 닫았습니다.', { exact: true }).waitFor();
  pass('운영자가 중지를 풀면 목록·소개에 돌아오고 다시 플레이할 수 있음');

  step = 'operator:suspend';
  const bobId = (await (await player.request.get('/v1/me')).json()).id;
  const members = operator.getByRole('searchbox', { name: '회원 ID, 이메일 주소 또는 제작자 이름' });
  await members.fill(bobId);await members.press('Enter');
  const member = operator.locator('article.operator-item').filter({ hasText: `ID ${bobId}` });
  await member.getByText('이용 중', { exact: true }).waitFor();
  await member.getByLabel('정지 사유').fill(suspendReason);
  await member.getByRole('button', { name: '이용 정지', exact: true }).click();
  await operator.getByText('계정 이용을 정지했습니다.', { exact: false }).waitFor();
  await member.getByText(suspendReason, { exact: true }).first().waitFor();
  await player.goto(`${origin}/games/${game.id}/play`);
  await player.getByText('지금 계정 상태로는 플레이할 수 없습니다.', { exact: true }).waitFor();
  assert.equal(await player.locator('iframe').count(), 0);
  await player.goto(origin+'/my/games');
  await player.getByText('지금 계정 상태로는 게임을 관리할 수 없습니다.', { exact: false }).waitFor();
  assert.equal(await listed(visitor), 1, '다른 회원의 게임은 그대로 공개');
  pass('운영자가 사유와 함께 계정 이용을 정지하면 그 회원은 플레이·내 게임 관리가 막힘');

  step = 'operator:suspend-owner';
  const aliceId = (await (await creator.request.get('/v1/me')).json()).id;
  await members.fill(aliceId);await members.press('Enter');
  const owner = operator.locator('article.operator-item').filter({ hasText: `ID ${aliceId}` });
  await owner.getByLabel('정지 사유').fill(suspendReason);
  await owner.getByRole('button', { name: '이용 정지', exact: true }).click();
  await owner.getByText('이용 정지', { exact: true }).first().waitFor();
  assert.equal(await listed(visitor), 1, '정지된 회원이 올린 게임은 계속 공개');
  await visitor.goto(`${origin}/games/${game.id}`);
  await visitor.getByRole('heading', { name, exact: true, level: 1 }).waitFor();
  await owner.getByLabel('해제 사유').fill('시험 정지 해제');
  await owner.getByRole('button', { name: '정지 해제', exact: true }).click();
  await owner.getByText('이용 중', { exact: true }).waitFor();
  await operator.screenshot({ path: join(output, 'operator-members.png'), fullPage: true });
  pass('게임 소유자의 계정을 정지해도 그 게임은 공개 상태로 남음');

  // The `all` web-check set shares one database. Undo this check's member suspension and remove
  // its game so later checks (e.g. external-deletion, which expects alice to own no games and
  // logs in as bob) start from the same state as when run alone.
  step = 'cleanup';
  await members.fill(bobId);await members.press('Enter');
  await member.getByLabel('해제 사유').fill('시험 정지 해제');
  await member.getByRole('button', { name: '정지 해제', exact: true }).click();
  await member.getByText('이용 중', { exact: true }).waitFor();
  // After a suspension the old session must re-authenticate, so start a fresh sign-in.
  await creator.context().clearCookies();
  await login(creator, 'alice', '/my/games');
  const owned = (await api(creator, '/developer/apps')).find((app) => app.id === game.id);
  assert.ok(owned, '정리할 시험 게임');
  await api(creator, `/developer/apps/${game.id}`, 'DELETE', { confirmed: true, revision: owned.revision });
  assert.equal((await api(creator, '/developer/apps')).length, 0, '시험 게임 정리');
  assert.deepEqual(errors, []);completed = true;
} catch (error) {
  // Assertion and locator timeout messages carry no secrets; other errors are not printed.
  failure = { step, message: error instanceof assert.AssertionError || error?.name === 'TimeoutError' ? String(error.message).split('\n')[0] : 'unexpected' };
  console.info('FAIL '+JSON.stringify(failure));
  for (const [label, page] of [['visitor', visitor], ['creator', creator], ['player', player], ['operator', operator]])
    await page.screenshot({ path: join(output, `failure-${label}.png`), fullPage: true }).catch(() => {});
  throw error;
} finally {
  await browser.close();
  await writeFile(join(output, 'result.json'), JSON.stringify({ completed, mockOAuthOnly: true, checks, errors, failure }, null, 2));
  console.info('운영자 중지 화면 보고서: '+join(dirname(output), output.split(/[\\/]/).at(-1), 'result.json'));
}
}
try { await main(); }
catch { console.error('운영자 중지 화면 웹 시험에 실패했습니다. 비밀 값이 포함될 수 있는 오류 원문은 출력하지 않습니다.'); process.exitCode = 1; }
