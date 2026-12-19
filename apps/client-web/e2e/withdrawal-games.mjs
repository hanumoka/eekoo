// 탈퇴하면 그 회원의 게임을 모두 삭제하는 화면 시험 (zm-docs DEC-0274 6단계, DEC-0272).
// 반드시 platform-web-check의 독립 환경에서 실행한다. 게임 두 개(공개·운영자 중지)를 올린 회원이 커뮤니티
// 내 계정 화면에서 「개인 게임 2개도 함께 삭제됩니다」를 보고 탈퇴하면, 다른 회원의 플레이 화면이 닫히고 목록·공유
// 주소에서 게임이 사라지며, 조회 링크는 게임 파일 정리를 계정 정리와 따로 보여 준다. 같은 로그인 수단으로
// 다시 가입하면 게임이 없는 새 계정이다.
// 웹 시험 묶음은 한 DB를 함께 쓰므로, 탈퇴하는 회원은 이 시험만 쓰는 시험 회원 `leaver`다. alice·bob·owner의
// 상태는 바꾸지 않는다(bob의 플레이 기록만 남는다).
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
const output = join(root, 'apps/client-web/e2e-out', `withdrawal-games-${Date.now()}`);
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
const visitor = await open(), leaver = await open(), player = await open(), operator = await open();
const tag = randomBytes(3).toString('hex');
const names = [`탈퇴 공개 게임 ${tag}`, `탈퇴 중지 게임 ${tag}`];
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
/** The leaver is not in the login screen's list; sign in through the same test login request. */
async function loginLeaver(next) {
  const response = await leaver.request.post('/v1/test/login', { headers: { Origin: origin }, data: { subject: 'leaver', provider: 'google', ageConfirmed: true } });
  assert.equal(response.status(), 200, 'leaver 로그인');
  await leaver.goto(origin+next);
  await leaver.getByRole('link', { name: '내 계정', exact: true }).waitFor();
}
async function publishGame(name) {
  const game = await api(leaver, '/developer/apps', 'POST', { name, creatorName: `떠나는 제작자 ${tag}` });
  const ticket = await api(leaver, `/developer/apps/${game.id}/version-uploads`, 'POST', { description: `${name} 소개`, rightsConfirmed: true, noPaymentsOrAdsConfirmed: true });
  const html = `<!doctype html><html lang="ko"><meta charset="utf-8"><title>${name}</title><h1>${name}</h1></html>`;
  const version = await api(leaver, `/developer/apps/${game.id}/version-uploads/${ticket.uploadId}`, 'PUT', await createZip([{ path: 'index.html', data: Buffer.from(html) }]), true);
  await assert.doesNotReject(async () => {
    for (let i = 0; i < 80; i++) {
      if ((await api(leaver, `/developer/apps/${game.id}/versions`)).find(item => item.id === version.id)?.validationStatus === 'passed') return;
      await new Promise(done => setTimeout(done, 150));
    }
    throw new Error('worker 검사 대기 시간 초과');
  });
  const state = (await api(leaver, '/developer/apps')).find(item => item.id === game.id);
  await api(leaver, `/developer/apps/${game.id}/releases`, 'POST', { versionId: version.id, revision: state.revision });
  return game.id;
}
const listed = async (page, name) => {
  await page.goto(origin+'/games');
  await page.getByRole('heading', { name: '게임', level: 1 }).waitFor();
  await page.getByRole('list', { name: '공개 게임 목록' }).or(page.getByText('아직 공개된 게임이 없습니다.')).first().waitFor();
  return page.getByText(name, { exact: true }).count();
};
try {
  step = 'leaver:publish';
  await loginLeaver('/my/games');
  const [playedId, stoppedId] = [await publishGame(names[0]), await publishGame(names[1])];
  await login(operator, 'owner', '/');
  const stopped = (await api(operator, '/operator/apps')).find(item => item.id === stoppedId);
  await api(operator, `/operator/apps/${stoppedId}/availability`, 'PUT', { status: 'stopped', reason: `탈퇴 전 중지 ${tag}`, revision: stopped.revision });
  assert.equal(await listed(visitor, names[0]), 1);
  assert.equal(await listed(visitor, names[1]), 0);
  pass('회원이 게임 두 개를 올렸고 그중 하나는 운영자가 중지함');

  step = 'player:play';
  await login(player, 'bob', '/');
  await player.goto(`${origin}/games/${playedId}/play`);
  await player.getByRole('button', { name: '동의하고 플레이', exact: true }).click();
  await player.frameLocator('iframe').getByRole('heading', { name: names[0], exact: true }).waitFor();
  pass('다른 회원이 그 게임을 플레이하는 중');

  step = 'leaver:confirm';
  const owned = (await api(leaver, '/developer/apps')).length;
  assert.equal(owned, 2);
  await leaver.goto(origin+'/account');
  await leaver.getByRole('heading', { name: '계정 탈퇴' }).waitFor();
  await leaver.getByText(`개인 게임 ${owned}개도 함께 삭제됩니다.`, { exact: true }).waitFor();
  await leaver.getByText('삭제한 게임은 복구할 수 없고', { exact: false }).waitFor();
  assert.equal(await leaver.getByText('운영자와 앱 종료를 먼저', { exact: false }).count(), 0, '옛 종료 선행 안내 없음');
  await leaver.getByRole('button', { name: '모의 재인증', exact: true }).click();
  await leaver.getByText('모의 재인증을 완료했습니다.', { exact: true }).waitFor();
  await leaver.getByRole('button', { name: '재인증 후 조회 링크 준비', exact: true }).click();
  const link = await leaver.getByRole('textbox', { name: '탈퇴 후 데이터 삭제 조회 링크', exact: true }).inputValue();
  assert.ok(new URL(link).hash.startsWith('#withdrawal='));
  await leaver.getByText('조회 링크를 준비했습니다. 아직 탈퇴하지 않았습니다.', {exact:true}).waitFor();
  await leaver.getByText(`개인 게임 ${owned}개도 함께 삭제됩니다.`, { exact: true }).waitFor();
  await leaver.getByRole('checkbox', { name: '조회 링크를 보관했습니다.', exact: true }).check();
  await leaver.getByRole('checkbox', { name: '계정 복구가 불가능함을 확인했습니다.', exact: true }).check();
  await leaver.getByText(`개인 게임 ${owned}개도 함께 삭제됩니다.`, { exact: true }).waitFor();
  await leaver.screenshot({ path: join(output, 'withdrawal-confirm.png'), fullPage: true, mask: [leaver.locator('.receipt input[type=text], .receipt input[readonly]')] });
  pass(`탈퇴 확인 화면이 함께 삭제될 게임 수(${owned}개, 운영자 중지 포함)와 복구할 수 없음을 보여 줌`);

  step = 'leaver:withdraw';
  await leaver.getByRole('button', { name: '탈퇴 확정', exact: true }).click();
  await leaver.getByRole('heading', { name: '데이터 삭제 처리 상태', exact: true }).waitFor();
  assert.equal((await leaver.request.get('/v1/me')).status(), 401);
  const status = leaver.locator('.deletion-status');
  await status.getByText('탈퇴로 삭제한 게임', { exact: true }).waitFor();
  await status.getByText('게임 파일 정리', { exact: true }).waitFor();
  await status.getByText('정리 진행 중', { exact: true }).or(status.getByText('처리 완료', { exact: true })).first().waitFor();
  await leaver.screenshot({ path: join(output, 'withdrawal-status.png'), fullPage: true });
  pass('바로 탈퇴하고 조회 화면은 게임 파일 정리를 계정 정리와 따로 표시');

  step = 'player:closed';
  await player.getByText('이 게임을 더 이상 플레이할 수 없어 닫았습니다.', { exact: true }).waitFor({ timeout: 30000 });
  assert.equal(await player.locator('iframe').count(), 0);
  pass('플레이 중인 화면은 안내와 함께 닫힘');

  step = 'visitor:gone';
  for (const name of names) assert.equal(await listed(visitor, name), 0);
  for (const id of [playedId, stoppedId]) {
    await visitor.goto(`${origin}/games/${id}`);
    await visitor.getByRole('heading', { name: unavailable }).waitFor();
    const answer = await visitor.request.get(`/v1/games/${id}`);
    assert.deepEqual([answer.status(), await answer.json()], [404, { code: 'GAME_UNAVAILABLE', message: unavailable }]);
  }
  pass('두 게임 모두 목록에서 빠지고 공유 주소·공개 API는 이용할 수 없는 게임 안내만 보임');

  step = 'files:cleanup';
  const lookupSecret = new URLSearchParams(new URL(link).hash.slice(1)).get('withdrawal');
  await assert.doesNotReject(async () => {
    for (let i = 0; i < 80; i++) {
      const view = await (await visitor.request.get('/v1/withdrawal-status', { headers: { Authorization: `Bearer ${lookupSecret}` } })).json();
      assert.equal(view.games.deleted, owned);
      if (view.games.fileCleanup === 'completed') return;
      await new Promise(done => setTimeout(done, 150));
    }
    throw new Error('게임 파일 정리 대기 시간 초과');
  });
  pass('worker가 게임 파일 정리를 끝내면 조회 결과가 완료로 바뀜');

  step = 'leaver:new-account';
  await leaver.context().clearCookies();
  await loginLeaver('/my/games');
  assert.deepEqual(await api(leaver, '/developer/apps'), []);
  await leaver.goto(origin+'/account');
  await leaver.getByText('삭제할 개인 게임이 없습니다.', { exact: true }).waitFor();
  pass('같은 로그인 수단으로 다시 가입하면 게임이 없는 새 계정');
  assert.deepEqual(errors, []);completed = true;
} catch (error) {
  // Assertion and locator timeout messages carry no secrets; other errors are not printed.
  failure = { step, message: error instanceof assert.AssertionError || error?.name === 'TimeoutError' ? String(error.message).split('\n')[0] : 'unexpected' };
  console.info('FAIL '+JSON.stringify(failure));
  for (const [label, page] of [['visitor', visitor], ['leaver', leaver], ['player', player], ['operator', operator]])
    await page.screenshot({ path: join(output, `failure-${label}.png`), fullPage: true, mask:[page.locator('.receipt input')] }).catch(() => {});
  throw error;
} finally {
  await browser.close();
  await writeFile(join(output, 'result.json'), JSON.stringify({ completed, mockOAuthOnly: true, checks, errors, failure }, null, 2));
  console.info('탈퇴 게임 삭제 화면 보고서: '+join(dirname(output), output.split(/[\\/]/).at(-1), 'result.json'));
}
}
try { await main(); }
catch { console.error('탈퇴 게임 삭제 화면 웹 시험에 실패했습니다. 비밀 값이 포함될 수 있는 오류 원문은 출력하지 않습니다.'); process.exitCode = 1; }
