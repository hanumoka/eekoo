// 게임 소개 항목 화면 시험 (zm-docs DEC-0268, DEC-0274 7단계). 반드시 platform-web-check의 독립 환경에서 실행한다.
// 게임 등록에서 조작법·대표 이미지·스크린샷을 넣고, 새 버전에 업데이트 내용을 적고, 내 게임에서 그림과 조작법을
// 고친 뒤 비회원이 목록·소개에서 그것을 보는지, 공개를 내리면 그림 주소도 막히는지, 운영자가 스크린샷 장수를
// 바꾸는지 브라우저에서 확인한다. `all` 묶음은 DB 하나를 함께 쓰므로 alice의 게임은 끝에 지우고 운영 설정은 되돌린다.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { crc32, deflateSync } from 'node:zlib';
import { chromium } from 'playwright';

/** A real PNG of one colour, so the browser can decode and size it. */
function png(width, height, [r, g, b]) {
  const chunk = (type, data) => {
    const head = Buffer.alloc(8); head.writeUInt32BE(data.length, 0); head.write(type, 4, 'latin1');
    const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])), 0);
    return Buffer.concat([head, data, crc]);
  };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4); ihdr[8] = 8; ihdr[9] = 2;
  const row = Buffer.alloc(1 + width * 3); for (let x = 0; x < width; x++) row.set([r, g, b], 1 + x * 3);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(Buffer.concat(Array(height).fill(row)))), chunk('IEND', Buffer.alloc(0))]);
}

async function main() {
const root = fileURLToPath(new URL('../../../', import.meta.url));
const requireApi = createRequire(join(root, 'apps/api/package.json'));
const { register } = await import(pathToFileURL(requireApi.resolve('tsx/esm/api')).href);register();
const { createZip } = await import('../../../packages/cli/src/bundle.ts');
const origin = process.env.ZM_WEB_URL;
assert.equal(origin, 'http://localhost:14600');
assert.match(new URL(process.env.ZM_TEST_DATABASE_URL ?? 'http://missing.invalid').pathname, /^\/zmwebui_[a-f0-9]{12}$/);
const output = join(root, 'apps/client-web/e2e-out', `game-page-items-${Date.now()}`);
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
const visitor = await open(), owner = await open(), operator = await open();
const tag = randomBytes(3).toString('hex');
const name = `소개 항목 시험 ${tag}`, controls = `방향키로 움직이고 스페이스로 뜁니다 ${tag}`;
const notes = `두 번째 버전: 적이 느려졌습니다 ${tag}`, editedControls = `마우스로 조작합니다 ${tag}`;
const image = (file, buffer) => ({ name: file, mimeType: 'image/png', buffer });
const cover = image('cover.png', png(320, 180, [40, 90, 200]));
const shotA = image('shot-a.png', png(160, 90, [200, 40, 40])), shotB = image('shot-b.png', png(160, 90, [40, 160, 60]));
const shotC = image('shot-c.png', png(120, 90, [220, 180, 20]));
const zip = async () => ({ name: 'game.zip', mimeType: 'application/zip', buffer: await createZip([{ path: 'index.html', data: Buffer.from(`<!doctype html><title>${name}</title><h1>${name}</h1>`) }]) });
let completed = false, step = 'start', failure = null, gameId = '', limitChanged = false;
async function api(page, path, method = 'GET', data) {
  const me = method === 'GET' ? null : await (await page.request.get('/v1/me')).json();
  const response = await page.request.fetch('/v1'+path, { method, headers: { Origin: origin, ...(me ? { 'x-csrf-token': me.csrf } : {}) }, ...(data === undefined ? {} : { data }) });
  assert.equal(response.status(), 200, `${method} ${path}`);
  return response.json();
}
async function login(page, subject) {
  await page.getByRole('heading', { name: '로그인', exact: true }).waitFor();
  await page.getByRole('combobox', { name: '시험 사용자', exact: true }).selectOption(subject);
  await page.getByRole('combobox', { name: '모의 로그인 제공자', exact: true }).selectOption('google');
  await page.getByRole('checkbox').check();
  await page.getByRole('button', { name: '모의 로그인', exact: true }).click();
  await page.getByRole('button', { name: '로그아웃', exact: true }).waitFor();
}
/** Width the browser decoded, so a broken or blocked image fails the check. */
const decodedWidth = locator => locator.evaluate(async img => { await img.decode().catch(() => {}); return img.naturalWidth; });
try {
  step = 'owner:register';
  await owner.goto(origin+'/my/games/new');
  await owner.getByRole('link', { name: '로그인하고 게임 올리기' }).click();
  await login(owner, 'alice');
  await owner.getByRole('heading', { name: '새 게임 올리기' }).waitFor();
  await owner.getByLabel('게임 이름', { exact: true }).fill(name);
  await owner.getByLabel('게임 설명', { exact: true }).fill(`소개 글 ${tag}`);
  // The creator name is asked only on a member's first game (DEC-0280); community may have set it.
  if (await owner.getByLabel('제작자 이름').count()) await owner.getByLabel('제작자 이름').fill(`소개 시험 제작자 ${tag}`);
  await owner.getByLabel('조작법 (선택)').fill(controls);
  await owner.getByLabel('대표 이미지 (선택)').setInputFiles(cover);
  assert.match(await owner.getByText(/^스크린샷 \(선택, 최대 \d+장\)$/).innerText(), /최대 5장/);
  await owner.getByLabel(/^스크린샷 \(선택/).setInputFiles([shotA, shotB]);
  // The picker accepts raster images only; SVG is not offered.
  assert.equal(await owner.getByLabel('대표 이미지 (선택)').getAttribute('accept'), 'image/png,image/jpeg,image/webp');
  await owner.getByLabel('웹 게임 ZIP').setInputFiles(await zip());
  await owner.getByRole('checkbox', { name: /유료 판매/ }).check();
  await owner.getByRole('checkbox', { name: /권리/ }).check();
  await owner.getByRole('button', { name: '올리기', exact: true }).click();
  await owner.getByText('게임 파일을 올렸습니다.', { exact: false }).waitFor();
  gameId = (await api(owner, '/developer/apps')).find(item => item.name === name).id;
  const items = await api(owner, `/developer/apps/${gameId}/page`);
  assert.equal(items.controls, controls);assert.equal(items.cover.width, 320);assert.equal(items.screenshots.length, 2);
  pass('게임 등록 화면에서 조작법·대표 이미지·스크린샷 2장을 함께 올림');

  step = 'owner:publish';
  const card = owner.locator('article.my-game').filter({ has: owner.getByRole('heading', { name, exact: true }) });
  const publish = card.getByRole('button', { name: '이 버전 공개', exact: true });
  for (let i = 0; i < 40 && await publish.isDisabled(); i++) await owner.waitForTimeout(500);
  await publish.click();
  await card.getByText('지금 공개 중', { exact: true }).waitFor();

  step = 'visitor:page';
  await visitor.goto(origin+'/games');
  const first = visitor.getByRole('list', { name: '공개 게임 목록' }).getByRole('listitem').first();
  await first.getByText(name, { exact: true }).waitFor();
  const thumb = first.locator('img.game-thumb');
  assert.match(await thumb.getAttribute('src'), new RegExp(`^/v1/games/${gameId}/images/[0-9a-f-]{36}$`));
  assert.equal(await decodedWidth(thumb), 320);
  await first.getByRole('link').click();
  await visitor.getByRole('heading', { name, exact: true, level: 1 }).waitFor();
  assert.equal(await decodedWidth(visitor.getByRole('img', { name: `${name} 대표 이미지` })), 320);
  const shots = visitor.getByRole('region', { name: '스크린샷' }).getByRole('img');
  assert.equal(await shots.count(), 2);
  for (let i = 0; i < 2; i++) assert.equal(await decodedWidth(shots.nth(i)), 160);
  assert.equal(await visitor.getByRole('region', { name: '조작법' }).getByText(controls, { exact: true }).count(), 1);
  assert.equal(await visitor.getByRole('heading', { name: /업데이트 내용/ }).count(), 0, '적지 않은 업데이트 내용은 칸이 없음');
  // DEC-0268 3: no video and no embedded external page.
  assert.equal(await visitor.locator('iframe, video, embed, object').count(), 0);
  // Every image on the page comes from our own origin.
  const sources = await visitor.locator('img').evaluateAll(list => list.map(img => new URL(img.src).origin));
  assert.ok(sources.length >= 3 && sources.every(source => source === origin), JSON.stringify(sources));
  await visitor.screenshot({ path: join(output, 'game-page.png'), fullPage: true });
  pass('비회원 목록에 대표 이미지, 소개에 대표 이미지·스크린샷·조작법(모두 우리 origin, 영상·외부 화면 없음)');

  step = 'owner:new-version';
  await card.getByRole('link', { name: '새 버전 올리기' }).click();
  await owner.getByRole('heading', { name: `${name} · 새 버전 올리기` }).waitFor();
  assert.equal(await owner.getByLabel('대표 이미지 (선택)').count(), 0, '새 버전 화면은 게임 그림을 받지 않음');
  await owner.getByLabel('업데이트 내용 (선택)').fill(notes);
  await owner.getByLabel('웹 게임 ZIP').setInputFiles(await zip());
  await owner.getByRole('checkbox', { name: /유료 판매/ }).check();
  await owner.getByRole('checkbox', { name: /권리/ }).check();
  await owner.getByRole('button', { name: '올리기', exact: true }).click();
  await owner.getByText('게임 파일을 올렸습니다.', { exact: false }).waitFor();
  const second = card.getByRole('listitem').filter({ hasText: '버전 2' });
  await second.getByText(notes, { exact: true }).waitFor();
  await visitor.reload();
  await visitor.getByRole('heading', { name, exact: true, level: 1 }).waitFor();
  assert.equal(await visitor.getByText(notes).count(), 0, '공개 전 버전의 업데이트 내용은 보이지 않음');
  const publishSecond = second.getByRole('button', { name: '이 버전 공개', exact: true });
  for (let i = 0; i < 40 && await publishSecond.isDisabled(); i++) await owner.waitForTimeout(500);
  await publishSecond.click();
  await second.getByText('지금 공개 중', { exact: true }).waitFor();
  await visitor.reload();
  await visitor.getByRole('heading', { name: '업데이트 내용 (버전 2)' }).waitFor();
  await visitor.getByText(notes, { exact: true }).waitFor();
  pass('새 버전에 적은 업데이트 내용은 그 버전을 공개해야 소개에 보임');

  step = 'owner:edit-items';
  await card.getByRole('button', { name: '게임 정보 수정', exact: true }).click();
  const infoForm = card.locator('form.game-info-form');
  assert.equal(await infoForm.getByLabel('조작법').inputValue(), controls);
  await infoForm.getByLabel('조작법').fill(editedControls);
  await infoForm.getByRole('button', { name: '저장', exact: true }).click();
  await owner.getByText('게임 정보를 고쳤습니다.', { exact: false }).waitFor();
  await card.getByRole('button', { name: '소개 그림 관리', exact: true }).click();
  const images = card.getByRole('region', { name: `${name} 소개 그림` });
  await images.getByText('스크린샷 (2 / 5장)', { exact: true }).waitFor();
  assert.equal(await images.getByLabel('스크린샷 올리기').isDisabled(), true, '권리 확인 전에는 올릴 수 없음');
  await images.getByRole('checkbox', { name: /권리/ }).check();
  await images.getByLabel('스크린샷 올리기').setInputFiles(shotC);
  await owner.getByText('스크린샷을 올렸습니다.', { exact: true }).waitFor();
  await images.getByText('스크린샷 (3 / 5장)', { exact: true }).waitFor();
  await images.getByRole('button', { name: '스크린샷 1 지우기', exact: true }).click();
  await owner.getByText('그림을 지웠습니다.', { exact: true }).waitFor();
  await images.getByText('스크린샷 (2 / 5장)', { exact: true }).waitFor();
  assert.equal(await decodedWidth(images.getByRole('img', { name: `${name} 대표 이미지` })), 320);
  await owner.screenshot({ path: join(output, 'my-game-images.png'), fullPage: true });
  await visitor.reload();
  await visitor.getByRole('region', { name: '조작법' }).getByText(editedControls, { exact: true }).waitFor();
  const widths = [];
  for (let i = 0; i < await shots.count(); i++) widths.push(await decodedWidth(shots.nth(i)));
  assert.deepEqual(widths, [160, 120], '첫 스크린샷을 지우고 새 스크린샷이 뒤에 붙음');
  pass('내 게임에서 조작법을 고치고 스크린샷을 더하고 지우면 소개에 바로 반영');

  step = 'unpublish-hides-images';
  const coverPath = await visitor.getByRole('img', { name: `${name} 대표 이미지` }).getAttribute('src');
  assert.equal((await visitor.request.get(coverPath)).status(), 200);
  await card.getByRole('button', { name: '공개 중단', exact: true }).click();
  await card.getByText('공개 중단됨', { exact: true }).waitFor();
  const hidden = await visitor.request.get(coverPath);
  assert.equal(hidden.status(), 404);
  assert.deepEqual(await hidden.json(), { code: 'GAME_UNAVAILABLE', message: '이용할 수 없는 게임입니다.' });
  await visitor.reload();
  await visitor.getByRole('heading', { name: '이용할 수 없는 게임입니다.' }).waitFor();
  // The persistent header has a logo. The unavailable game must expose no artwork.
  assert.equal(await visitor.getByRole('main').locator('img').count(), 0);
  assert.equal(await visitor.locator('img[src*="/v1/games/"]').count(), 0);
  pass('공개를 내리면 소개와 함께 그림 주소도 「이용할 수 없는 게임입니다」');

  step = 'operator:limit';
  await operator.goto(origin+'/login?next=%2Foperator');
  await login(operator, 'owner');
  await operator.waitForURL(origin+'/admin/');
  await operator.getByRole('heading', { name: '운영', exact: true, level: 1 }).waitFor();
  const limitForm = operator.getByRole('form', { name: '스크린샷 장수 바꾸기' });
  await limitForm.getByText('최대 5장', { exact: false }).waitFor();
  await limitForm.getByLabel('최대 장수').fill('6');
  await limitForm.getByLabel('바꾸는 사유').fill('웹 시험');
  await limitForm.getByRole('button', { name: '장수 바꾸기' }).click();
  limitChanged = true;
  await operator.getByText('스크린샷 장수를 바꿨습니다.', { exact: true }).waitFor();
  await limitForm.getByText('최대 6장', { exact: false }).waitFor();
  await owner.reload();
  await card.getByRole('button', { name: '소개 그림 관리', exact: true }).click();
  await images.getByText('스크린샷 (2 / 6장)', { exact: true }).waitFor();
  await limitForm.getByLabel('최대 장수').fill('5');
  await limitForm.getByLabel('바꾸는 사유').fill('웹 시험 끝');
  await limitForm.getByRole('button', { name: '장수 바꾸기' }).click();
  await limitForm.getByText('최대 5장', { exact: false }).waitFor();
  limitChanged = false;
  pass('운영자가 스크린샷 장수를 바꾸면 내 게임의 한도가 바뀜(시험 뒤 5장으로 되돌림)');

  step = 'owner:delete';
  await card.getByRole('button', { name: '게임 삭제', exact: true }).click();
  const confirmBox = owner.getByRole('group', { name: `${name} 삭제 확인` });
  await confirmBox.getByRole('checkbox').check();
  await confirmBox.getByRole('button', { name: '삭제', exact: true }).click();
  await owner.getByText(`「${name}」을 삭제했습니다.`, { exact: true }).waitFor();
  assert.equal((await visitor.request.get(coverPath)).status(), 404);
  assert.equal((await owner.request.get(`/v1/developer/apps/${gameId}/page`)).status(), 404);
  gameId = '';
  pass('게임을 삭제하면 그림도 공개·소유자 경로 모두에서 사라짐');
  assert.deepEqual(errors, []);completed = true;
} catch (error) {
  failure = { step, message: error instanceof assert.AssertionError || error?.name === 'TimeoutError' ? String(error.message).split('\n')[0] : 'unexpected' };
  console.info('FAIL '+JSON.stringify(failure));
  for (const [label, page] of [['visitor', visitor], ['owner', owner], ['operator', operator]])
    await page.screenshot({ path: join(output, `failure-${label}.png`), fullPage: true }).catch(() => {});
  throw error;
} finally {
  // Leave the shared database as found: alice has no game from this check and the limit is 5 again.
  if (gameId) {
    const revision = (await api(owner, '/developer/apps').catch(() => [])).find?.(item => item.id === gameId)?.revision;
    if (revision !== undefined) await api(owner, `/developer/apps/${gameId}`, 'DELETE', { confirmed: true, revision }).catch(() => {});
  }
  if (limitChanged) await api(operator, '/operator/settings/game-screenshot-limit', 'PUT', { limit: 5, reason: '웹 시험 정리' }).catch(() => {});
  await browser.close();
  await writeFile(join(output, 'result.json'), JSON.stringify({ completed, mockOAuthOnly: true, checks, errors, failure }, null, 2));
  console.info('게임 소개 항목 화면 보고서: '+join(dirname(output), output.split(/[\\/]/).at(-1), 'result.json'));
}
}
try { await main(); }
catch { console.error('게임 소개 항목 화면 웹 시험에 실패했습니다. 비밀 값이 포함될 수 있는 오류 원문은 출력하지 않습니다.'); process.exitCode = 1; }
