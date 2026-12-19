// Only the disposable test platform is eligible. The creator's credentials stay in this Node process.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { once } from 'node:events';
import { setTimeout as sleep } from 'node:timers/promises';
import { chromium, request } from 'playwright';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const requireApi = createRequire(join(root, 'apps/api/package.json'));
const { register } = await import(pathToFileURL(requireApi.resolve('tsx/esm/api')).href);
register();
const { buildProject } = await import('../../../packages/cli/src/project.ts');
const { createZip, collectDirectory } = await import('../../../packages/cli/src/bundle.ts');
const { createGameServer } = await import('../../../examples/keys-and-door/server.ts');
const origin = process.env.ZM_WEB_URL;
assert.equal(origin, 'http://localhost:14600');
assert.match(new URL(process.env.ZM_TEST_DATABASE_URL).pathname, /^\/zmwebui_[a-f0-9]{12}$/);
const study=process.argv.includes('--study')||process.argv.includes('--rehearse');
// Only this process uses the operator API. Both participant pages run against the static build.
const owner = await request.newContext({ baseURL: study?'http://127.0.0.1:14610':origin });
let second;
let server, browser, step = '제작자 등록';
const name = '열쇠와 문';
const out = join(root, 'apps/client-web/e2e-out', 'coop-' + Date.now());
const button = (page, name) => page.getByRole('button', { name, exact: true });
const errors = [];
async function seed() {
  await owner.post('/v1/test/login', { data: { subject: 'owner', provider: 'google', ageConfirmed: true }, headers: { Origin: origin } });
  const me = await (await owner.get('/v1/me')).json();
  async function api(path, method = 'GET', data) {
    const response = await owner.fetch('/v1' + path, { method, data,
      headers: { Origin: origin, 'x-csrf-token': me.csrf, ...(Buffer.isBuffer(data) ? { 'content-type': 'application/zip' } : {}) } });
    assert.equal(response.status(), 200, method + ' ' + path);
    return response.json();
  }
  const app = await api('/developer/apps', 'POST', { name, creatorName: '밤의 작업실',
    controls: '한 명이 방을 만들고 친구는 받은 번호로 입장합니다. 내 차례에 두 단서를 읽고 문양 하나를 누르세요.' });
  const base = '/developer/apps/' + app.id;
  step = '게임 서버 연결';
  const auth = await api(base + '/credentials', 'POST', {});
  server = createGameServer({ appId: app.id, appSecret: auth.secret, apiBase: 'http://127.0.0.1:14610' });
  server.listen(4325, '127.0.0.1');
  await once(server, 'listening');
  step = '게임 파일 준비';
  const dist = await buildProject(join(root, 'examples/keys-and-door'));
  const files = await collectDirectory(dist);
  const manifest = JSON.parse(await readFile(join(dist, 'manifest.json'), 'utf8'));
  manifest.appId = app.id;
  files.find(file => file.path === 'manifest.json').data = Buffer.from(JSON.stringify(manifest));
  const { description, category, permissions, apiOrigins, privacyNotice } = manifest;
  step = 'ZIP 업로드';
  const ticket = await api(base + '/version-uploads', 'POST', {
    name, description, category, permissions, apiOrigins, privacyNotice, rightsConfirmed: true, noPaymentsOrAdsConfirmed: true,
  });
  const version = await api(base + '/version-uploads/' + ticket.uploadId, 'PUT', await createZip(files));
  step = '검사와 공개';
  for (let n = 0; n < 100; n++) {
    const result = (await api(base + '/versions')).find(v => v.id === version.id);
    if (result?.validationStatus === 'passed') break;
    assert.notEqual(result?.validationStatus, 'failed');
    await sleep(250);
  }
  await api('/developer/versions/' + version.id + '/submit', 'POST', {});
  await api('/operator/versions/' + version.id + '/decisions', 'POST', { decision: 'approved', reason: '별도 환경에서 두 사람 게임 시험' });
  const revision = (await api('/developer/apps')).find(x => x.id === app.id).revision;
  await api(base + '/releases', 'POST', { versionId: version.id, revision });
  step = '소개에 게임 연결';
  const project = await api('/me/projects', 'POST', { name, owner: 'personal', kind: 'game', requestId: randomUUID() });
  const path = '/me/projects/' + project.id;
  await api(path + '/game', 'PUT', { gameId: app.id, revision: 0 });
  await api(path + '/intro', 'PUT', { content: description, published: true, revision: 0 });
  async function stop() {
    const current = (await api('/developer/apps')).find(x => x.id === app.id);
    await api('/operator/apps/' + app.id + '/availability', 'PUT',
      { status: 'stopped', reason: '협동 게임 두 계정의 실행 종료 시험', revision: current.revision });
  }
  return { appId: app.id, projectId: project.id, detail: () => api(path), feedback: () => api(path + '/feedback'), stop };
}

async function open(width, height) {
  const client=second && width===390?second:browser;
  const context = await client.newContext({ baseURL: origin, viewport: { width, height } });
  context.on('page', p => p.on('pageerror', () => errors.push('브라우저 오류')));
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  page.on('websocket', ws => { if (ws.url().includes(':4325/')) errors.push('지속 연결'); });
  return page;
}
async function play(page, subject, gameId) {
  step = subject + ' 로그인';
  await button(page, '▶ 로그인하고 플레이').click();
  await page.getByRole('heading', { name: '로그인', exact: true }).waitFor();
  if(study) {
    await page.getByRole('heading',{name:subject==='alice'?'참가자 A':'참가자 B'}).waitFor();
    assert.equal(await page.locator('option[value=owner]').count(),0);
    assert.equal(await page.locator('html').getAttribute('data-study-account'),subject);
    await captureLogin(page,subject);
  } else {
    await page.getByRole('combobox', { name: '시험 사용자', exact: true }).selectOption(subject);
    await page.getByRole('combobox', { name: '모의 로그인 제공자', exact: true }).selectOption('google');
  }
  await page.getByRole('checkbox').check();
  await page.getByRole('button', { name: study?'시험 계정으로 로그인':'모의 로그인', exact: true }).click();
  await button(page, '▶ 플레이').click();
  step = subject + ' 동의와 게임 인증';
  await page.getByText('http://127.0.0.1:4325', { exact: true }).waitFor();
  await button(page, '동의하고 플레이').click();
  const frame = page.frameLocator('iframe');
  await button(frame, '방 만들기').waitFor();
  assert.equal(new URL(page.url()).pathname.includes(gameId), true);
  return frame;
}
async function captureLogin(page,subject) {
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),page.viewportSize().width);
  if(process.env.ZM_LAUNCH_SHOTS) await page.screenshot({path:join(process.env.ZM_LAUNCH_SHOTS,'study-'+subject+'.png')});
}
async function capture(page, label) {
  assert.equal(await page.locator('iframe').getAttribute('sandbox'), 'allow-scripts');
  const dims = await page.frameLocator('iframe').locator('body').evaluate(body =>
    [body.scrollWidth, body.clientWidth, body.scrollHeight, innerHeight]);
  assert.ok(dims[0] <= dims[1], '게임 가로 넘침');
  await page.screenshot({ path: join(out, label + '.png') });
}
async function test({ appId, projectId, detail, feedback, stop }) {
  step = '비회원 검색';
  browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL ?? 'msedge', headless: true });
  if(study) second=await chromium.launch({channel:process.env.PLAYWRIGHT_CHANNEL??'msedge',headless:true,
    args:['--host-resolver-rules=MAP localhost:14600 127.0.0.1:14601']});
  const host = await open(1440, 900), guest = await open(390, 844);
  if(study) {
    for(const path of ['/dev-admin/','/admin/','/v1/operator/rights','/v1/rights','/v1/me/withdrawal','/@vite/client'])
      assert.equal((await host.request.get(path)).status(),403);
    for(const subject of ['bob','owner'])assert.equal((await host.request.post('/v1/test/login',{
      headers:{Origin:origin},data:{subject,provider:'google',ageConfirmed:true}})).status(),403);
    console.log('PASS 참가자 화면에서 운영·메일·개발 경로와 다른 계정의 로그인 제한');
  }
  await host.goto('/');
  await host.getByRole('searchbox').fill('두 사람');
  await host.getByRole('searchbox').press('Enter');
  // The project flow also publishes a namesake. Titles are not unique.
  const intro = host.getByRole('list', { name: '프로젝트 소개' }).locator(`a[href="/projects/${projectId}/intro"]`);
  await intro.getByText(name, { exact: true }).click();
  await host.getByRole('link', { name: '게임 보기' }).click();
  const shared = await host.getByLabel('공유 주소', { exact: true }).inputValue();
  assert.equal(shared, origin + '/games/' + appId);
  await guest.goto(shared);
  await mkdir(out, { recursive: true });
  const one = await play(host, 'alice', appId);
  const two = await play(guest, 'bob', appId);
  console.log('PASS 공개 프로젝트 검색, 게임 소개 주소 공유와 서로 다른 두 계정의 로그인·동의');
  step = '방 만들기';
  await capture(host, 'desktop-lobby');
  await capture(guest, 'mobile-lobby');
  await button(one, '방 만들기').click();
  await one.locator('#room-code').waitFor();
  const code = await one.locator('#room-code').innerText();
  assert.match(code, /^[0-9]{6}$/);
  await capture(host, 'desktop-wait');
  step = '방 입장';
  await two.getByLabel('방 번호').fill('000000');
  await button(two, '입장').click();
  await two.getByText(/입장할 수 없는 방/).waitFor();
  await two.getByLabel('방 번호').fill(code);
  await two.getByLabel('방 번호').press('Enter');
  await two.getByText('친구 차례예요').waitFor();
  assert.ok(await button(two, '달').isDisabled());
  await one.getByText('내 차례예요').waitFor();
  await capture(host, 'desktop-first');
  await capture(guest, 'mobile-wait');
  step = '두 차례';
  await button(one, '잎').click();
  await one.getByText(/열쇠가 맞지 않아요/).waitFor();
  await button(one, '별').click();
  await one.getByText('친구 차례예요').waitFor();
  await two.getByText('내 차례예요').waitFor();
  await capture(guest, 'mobile-second');
  await guest.setViewportSize({ width: 320, height: 740 });
  await capture(guest, 'narrow-second');
  await guest.setViewportSize({ width: 390, height: 844 });
  await button(two, '달').click();
  await two.getByText('문이 열렸어요!').waitFor();
  await capture(guest, 'mobile-win');
  await button(two, '처음으로').click();
  await button(two, '방 만들기').waitFor();
  await one.getByText('문이 열렸어요!').waitFor();
  await capture(host, 'desktop-win');
  step = '게임을 마친 뒤 제작자에게만 의견 보내기';
  const review = await guest.context().newPage();
  await review.goto(shared);
  await review.getByRole('link', { name: '프로젝트에서 의견 보내기' }).waitFor();
  assert.equal(await review.evaluate(() => document.documentElement.scrollWidth), review.viewportSize().width);
  await review.screenshot({ path: join(out, 'mobile-game-feedback.png'), fullPage: true });
  await review.getByRole('link', { name: '프로젝트에서 의견 보내기' }).click();
  await button(review, '제작자에게 의견 보내기').click();
  const note = '방 번호를 적는 곳이 잘 보였어요.';
  await review.getByLabel('이용 의견', { exact: true }).fill(note);
  await button(review, '의견 보내기').click();
  await review.getByText('제작자에게 의견을 보냈습니다.').waitFor();
  assert.deepEqual((await feedback()).items.map(item => item.message), [note]);
  await review.close();
  console.log('PASS 게임 소개에서 연결된 공개 프로젝트를 찾아 제작자에게만 의견 전달');
  step = '회원과 참여 구분';
  for (const page of [host, guest]) {
    const mine = await (await page.request.get('/v1/me/projects')).json();
    assert.ok(mine.projects.every(project => project.id !== projectId));
  }
  const after = await detail();
  assert.equal(after.participantCount, 1);
  assert.deepEqual(after.applications, []);
  console.log('PASS 잘못된 번호 거부, 내 차례와 오답 재시도, 양쪽의 완료 확인, 프로젝트 참여·지원 변화 없음');
  step = '운영자 중지';
  await button(one, '처음으로').click();
  await button(one, '방 만들기').click();
  await one.locator('#room-code').waitFor();
  await two.getByLabel('방 번호').fill(await one.locator('#room-code').innerText());
  await button(two, '입장').click();
  await one.getByText('내 차례예요').waitFor();
  await stop();
  for (const page of [host, guest]) {
    await page.getByText('이 게임을 더 이상 플레이할 수 없어 닫았습니다.', { exact: true }).waitFor({ timeout: 30000 });
    assert.equal(await page.locator('iframe').count(), 0);
  }
  assert.deepEqual(errors, []);
  console.log('PASS 다음 판에서 운영자가 중지하면 두 실행 모두 종료');
}
try {
  const game = await seed();
  if (process.argv.includes('--study')) {
    console.log('참가자 시험 준비 완료 · 두 기기 모두 탐색 첫 화면에서 시작합니다. '+origin+'/');
    console.log('참가자 A는 이 컴퓨터, 참가자 B는 별도 기기의 비공개 연결을 사용합니다. 90분 후 자동 정리합니다.');
    await sleep(90*60_000);
  } else if (process.argv.includes('--demo')) {
    console.log('열쇠와 문 · 두 창에서 ' + origin + '/games/' + game.appId + ' 을 열고 각각 alice와 bob으로 로그인하세요.');
    await sleep(90 * 60_000);
  } else {
    await test(game);
  }
} catch (error) {
  console.log('실패 단계', step, error.name, error.stack?.match(/keys-and-door\.mjs:\d+/)?.[0]);
  process.exitCode = 1;
} finally {
  await browser?.close();
  await second?.close();
  await owner.dispose();
  server?.close();
}
