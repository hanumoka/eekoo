// 게임 커뮤니티 화면 시험 (zm-docs DEC-0279, DEC-0274 3·4단계, DEC-0280). 반드시 platform-web-check의 독립 환경에서 실행한다.
// 비회원 목록·소개 열람과 플레이 전 로그인, 회원의 두 단계 올리기·제작자 이름·먼저 플레이·직접 공개,
// 다른 회원의 플레이, 제작자 이름 바꾸기, 공개 중단·정보 수정·다시 공개, 플레이 중 삭제,
// 이용할 수 없는 게임 주소의 한 줄 안내를 브라우저에서 확인한다.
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
const output = join(root, 'apps/client-web/e2e-out', `community-${Date.now()}`);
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
const visitor = await open(), owner = await open(), player = await open();
const tag = randomBytes(3).toString('hex');
const name = `커뮤니티 시험 게임 ${tag}`, description = `소개 글에만 있는 낱말 설명${tag}`;
const creator = `시험 제작자 ${tag}`, renamed = `바뀐 제작자 ${tag}`, editedDescription = `공개 중단 중에 고친 소개 ${tag}`;
const unavailable = '이용할 수 없는 게임입니다.';
let completed = false, step = 'start', failure = null, gameId;
async function api(page, path, method = 'GET', data) {
  const me = method === 'GET' ? null : await (await page.request.get('/v1/me')).json();
  const response = await page.request.fetch('/v1'+path, { method, headers: { Origin: origin, ...(me ? { 'x-csrf-token': me.csrf } : {}) }, ...(data === undefined ? {} : { data }) });
  assert.equal(response.status(), 200, `${method} ${path}`);
  return response.json();
}
/** Mock login on the community login page; it returns to the page in `next`. */
async function login(page, subject) {
  await page.getByRole('heading', { name: '로그인', exact: true }).waitFor();
  await page.getByRole('combobox', { name: '시험 사용자', exact: true }).selectOption(subject);
  await page.getByRole('combobox', { name: '모의 로그인 제공자', exact: true }).selectOption('google');
  await page.getByRole('checkbox').check();
  await page.getByRole('button', { name: '모의 로그인', exact: true }).click();
  await page.getByRole('link', { name: '내 계정', exact: true }).waitFor();
}
const firstCard = page => page.getByRole('list', { name: '공개 게임 목록' }).getByRole('listitem').first();
try {
  step = 'visitor:list';
  await visitor.goto(origin);
  await visitor.getByRole('heading', { name: '최근 공개한 게임' }).waitFor();
  await visitor.getByRole('heading', { name: '팀원 모집' }).waitFor();
  const nav = visitor.getByRole('navigation', { name: '영역' });
  for (const [label,path] of [['게임','games'],['프로젝트','projects'],['스튜디오','studios'],['팀원 모집','recruit']]) {
    await nav.getByRole('link', {name:label,exact:true}).click();
    await visitor.getByRole('heading', {name:label,level:1,exact:true}).waitFor();
    assert.equal(new URL(visitor.url()).pathname, '/'+path);
  }
  await nav.getByRole('link',{name:'탐색'}).click();
  await visitor.getByRole('heading', { name: '프로젝트와 게임 찾기', level: 1 }).waitFor();
  const purposes = visitor.getByRole('navigation', { name: '검색 목적' });
  assert.deepEqual(await purposes.getByRole('link').allTextContents(), ['즐기고 써 보기', '동료를 만나 함께 만들기']);
  await visitor.getByRole('link', { name: '로그인', exact: true }).waitFor();
  pass('첫 화면에서 로그인 없이 프로젝트와 게임, 모집 글을 구분해 탐색');

  step = 'owner:login';
  await owner.goto(origin+'/my/games');
  await owner.getByRole('link', { name: '로그인하고 내 게임 보기' }).click();
  assert.equal(new URL(owner.url()).pathname, '/login');
  await login(owner, 'alice');
  await owner.getByRole('heading', { name: '내 게임', exact: true }).waitFor();
  assert.equal(new URL(owner.url()).pathname, '/my/games');
  pass('로그인 뒤 요청한 화면(내 게임)으로 돌아옴');

  step = 'owner:upload';
  await owner.getByRole('link', { name: '새 게임 올리기' }).click();
  await owner.getByRole('heading', { name: '새 게임 올리기' }).waitFor();
  await owner.getByLabel('게임 이름', { exact: true }).fill(name);
  await owner.getByLabel('게임 설명', { exact: true }).fill(description);
  // DEC-0280 1: the member's first game asks for the public creator name.
  await owner.getByLabel('제작자 이름').fill(creator);
  await owner.getByRole('checkbox', { name: /유료 판매/ }).check();
  await owner.getByRole('checkbox', { name: /권리/ }).check();
  const zip = async (files) => ({ name: 'game.zip', mimeType: 'application/zip', buffer: await createZip(files) });
  // A ZIP without a root index.html is refused with the reason; the game is kept for the retry.
  await owner.getByLabel('웹 게임 ZIP').setInputFiles(await zip([{ path: 'main.html', data: Buffer.from('<!doctype html>') }]));
  await owner.getByRole('button', { name: '올리기', exact: true }).click();
  assert.match(await owner.getByRole('alert').innerText(), /index\.html/);
  await owner.getByText('게임은 등록했습니다.', { exact: false }).waitFor();
  assert.equal(await owner.getByLabel('제작자 이름').count(), 0, '제작자 이름은 한 번만 묻는다');
  // Like engine builds (.pck/.wasm/.data), the game fetches one of its own files; the run CSP allows
  // only this session's asset folder besides declared external origins.
  const html = `<!doctype html><html lang="ko"><meta charset="utf-8"><title>${name}</title><h1>${name}</h1><p id="fetched">읽는 중</p>`+
    `<script>fetch('./data/level.pck').then(r=>r.text()).then(t=>{document.getElementById('fetched').textContent=t;}).catch(()=>{document.getElementById('fetched').textContent='자기 파일 읽기 실패';});</script></html>`;
  await owner.getByLabel('웹 게임 ZIP').setInputFiles(await zip([{ path: 'index.html', data: Buffer.from(html) }, { path: 'data/level.pck', data: Buffer.from('자기 파일 읽기 성공') }]));
  await owner.getByRole('button', { name: '올리기', exact: true }).click();
  await owner.getByText('게임 파일을 올렸습니다.', { exact: false }).waitFor();
  assert.equal(new URL(owner.url()).pathname, '/my/games');
  const mine = (await api(owner, '/developer/apps')).filter(item => item.name === name);
  assert.equal(mine.length, 1, '실패한 올리기를 다시 해도 게임은 하나');
  gameId = mine[0].id;
  assert.equal((await (await owner.request.get('/v1/me')).json()).creatorName, creator);
  pass('게임 등록 화면에서 처음 한 번 제작자 이름·두 단계 올리기·index.html 없음 안내·같은 게임에 다시 올리기');

  step = 'visitor:before-publish';
  await visitor.goto(`${origin}/games/${gameId}`);
  await visitor.getByRole('heading', { name: unavailable }).waitFor();
  assert.equal(await visitor.getByText(name).count(), 0);
  pass('공개 전 게임의 공유 주소는 「이용할 수 없는 게임입니다」만 표시');

  step = 'owner:preview';
  const card = owner.locator('article.my-game').filter({ has: owner.getByRole('heading', { name, exact: true }) });
  await card.getByText('공개 전', { exact: true }).first().waitFor();
  const previewButton = card.getByRole('button', { name: '먼저 플레이해 보기' });
  await assert.doesNotReject(async () => { for (let i = 0; i < 40 && await previewButton.isDisabled(); i++) await owner.waitForTimeout(500); });
  assert.equal(await previewButton.isDisabled(), false, '파일 검사 통과 대기');
  await previewButton.click();
  await owner.getByRole('dialog').getByRole('checkbox').check();
  await owner.getByRole('button', { name: '확인하고 플레이', exact: true }).click();
  await owner.frameLocator('iframe').getByRole('heading', { name, exact: true }).waitFor();
  await owner.screenshot({ path: join(output, 'owner-preview.png') });
  await owner.getByRole('button', { name: '확인 끝내기', exact: true }).click();
  pass('소유자가 공개 전 버전을 먼저 플레이해 봄');

  step = 'owner:publish';
  await card.getByRole('button', { name: '이 버전 공개', exact: true }).click();
  await owner.getByText(`「${name}」 버전 1을 공개했습니다.`, { exact: true }).waitFor();
  await card.getByText('지금 공개 중', { exact: true }).waitFor();
  await owner.screenshot({ path: join(output, 'my-games.png'), fullPage: true });
  pass('검수 꺼짐에서 소유자가 내 게임 화면에서 직접 공개');

  step = 'visitor:list-after';
  await visitor.goto(origin);
  await visitor.getByRole('link',{name:name+' 게임 소개',exact:true}).waitFor();
  await visitor.getByRole('link',{name:'로그인 후 플레이'}).click();
  assert.equal(new URL(visitor.url()).searchParams.get('next'), '/games/'+gameId);
  await nav.getByRole('link',{name:'탐색'}).click();
  await firstCard(visitor).getByText(name, { exact: true }).waitFor();
  assert.match(await firstCard(visitor).innerText(), /무료/);
  await firstCard(visitor).getByText(creator, { exact: true }).waitFor();
  const search = visitor.getByRole('searchbox', { name: '프로젝트 소개와 게임 검색' });
  await search.fill(tag);
  await firstCard(visitor).getByText(name, { exact: true }).waitFor();
  await search.fill(`설명${tag}`);
  await firstCard(visitor).getByText(name, { exact: true }).waitFor();
  await search.fill(creator);
  await visitor.getByText('조건에 맞는 공개 소개나 게임이 없습니다.', { exact: true }).waitFor();
  await search.fill('');
  await firstCard(visitor).getByText(name, { exact: true }).waitFor();
  await visitor.screenshot({ path: join(output, 'list.png'), fullPage: true });
  pass('방금 공개한 게임이 목록 맨 위·제작자 이름·무료 표시·이름과 소개 검색·제작자 이름은 제외');

  step = 'visitor:page';
  await firstCard(visitor).getByRole('link').click();
  await visitor.getByRole('heading', { name, exact: true, level: 1 }).waitFor();
  assert.equal(new URL(visitor.url()).pathname, `/games/${gameId}`);
  await visitor.getByText(description, { exact: true }).waitFor();
  assert.match(await visitor.locator('.game-summary').innerText(), /버전 1 · 무료/);
  assert.equal(await visitor.locator('.game-creator').innerText(), `제작자 ${creator}`);
  assert.equal(await visitor.getByLabel('공유 주소', { exact: true }).inputValue(), `${origin}/games/${gameId}`);
  assert.equal(await visitor.getByRole('button', { name: /신고/ }).count(), 0, 'DEC-0256: 신고 버튼 없음');
  await visitor.screenshot({ path: join(output, 'game-page.png'), fullPage: true });
  await visitor.getByRole('button', { name: '▶ 로그인하고 플레이' }).click();
  await visitor.getByRole('heading', { name: '로그인', exact: true }).waitFor();
  assert.equal(new URL(visitor.url()).pathname, '/login');
  assert.equal(new URL(visitor.url()).searchParams.get('next'), `/games/${gameId}`);
  assert.equal(await visitor.locator('iframe').count(), 0);
  await visitor.goto(`${origin}/games/${gameId}/play`);
  await visitor.waitForURL(url => url.pathname === '/login');
  assert.equal((await visitor.request.post('/v1/app-sessions', { headers: { Origin: origin }, data: { appId: gameId } })).status(), 401);
  pass('비회원은 소개·제작자 이름·공유 주소를 열고, 플레이를 누르거나 플레이 주소로 오면 로그인으로 이동');

  step = 'owner:connect-game';
  await owner.goto(origin+'/my/projects/new');
  const projectName = `열쇠와 문 ${tag}`;
  await owner.getByLabel('프로젝트 이름', { exact: true }).fill(projectName);
  await owner.getByRole('button',{ name: '프로젝트 만들기' }).click();
  await owner.getByLabel('소개에 표시할 게임').selectOption(gameId);
  await owner.getByRole('button',{ name: '연결 저장' }).click();
  await owner.getByText('프로젝트에 게임을 연결했습니다.').waitFor();
  await owner.locator('#intro').fill('두 사람이 함께 문을 여는 협동 게임');
  await owner.getByLabel('프로젝트 소개 공개').check();
  await owner.getByRole('button',{name:'프로젝트 소개 저장'}).click();
  const publicPath = await owner.getByRole('link',{name:'소개 보기'}).getAttribute('href');
  await owner.getByRole('button',{name:/^모집 글/}).click();
  await owner.locator('#recruit').fill('퍼즐 설계를 도와주실 분');
  await owner.getByLabel('모집 글 공개').check();
  await owner.getByRole('button',{ name:'모집 글 저장' }).click();
  await owner.getByRole('link',{ name: '모집 글 보기' }).waitFor();
  step = 'player:discovery';
  await player.setViewportSize({width:390,height:844});
  await player.goto(origin);
  const find = player.getByRole('searchbox');
  await find.fill('퍼즐 설계');
  await find.press('Enter');
  await player.waitForURL('**/explore?*');
  await player.getByText('조건에 맞는 공개 소개나 게임이 없습니다.').waitFor();
  await player.getByRole('link', {name: '동료를 만나 함께 만들기'}).click();
  await player.getByText(projectName, { exact: true }).waitFor();
  assert.equal(await find.inputValue(), '퍼즐 설계');
  await find.fill('두 사람');
  await player.getByText('조건에 맞는 모집 글이 없습니다.').waitFor();
  await player.getByRole('link',{name:'즐기고 써 보기'}).click();
  await player.getByText(projectName, { exact: true }).waitFor();
  assert.equal(await player.evaluate(()=>document.documentElement.scrollWidth),390);
  await player.screenshot({ path:join(output,'search-mobile.png'),fullPage:true });
  await player.getByText(projectName, { exact: true }).click();
  assert.equal(new URL(player.url()).pathname, publicPath);
  await player.getByRole('link',{name:'게임 보기'}).waitFor();
  assert.equal(await player.evaluate(()=>document.documentElement.scrollWidth),390);
  await player.screenshot({ path:join(output,'intro-mobile.png'),fullPage:true });
  await player.getByRole('link',{name:'게임 보기'}).click();
  await player.getByRole('heading',{name,exact:true}).waitFor();
  assert.equal(new URL(player.url()).pathname, `/games/${gameId}`);
  pass('같은 검색어로 공개 소개와 모집을 나누고 소개에서 실제 공개 게임으로 이동');
  await player.setViewportSize({width:1440,height:900});
  step = 'player:play';
  await player.getByRole('button', { name: '▶ 로그인하고 플레이' }).click();
  await login(player, 'bob');
  await player.getByRole('heading', { name, exact: true, level: 1 }).waitFor();
  assert.equal(new URL(player.url()).pathname, `/games/${gameId}`);
  await player.getByRole('button', { name: '▶ 플레이', exact: true }).click();
  await player.getByRole('button', { name: '동의하고 플레이', exact: true }).click();
  await player.frameLocator('iframe').getByRole('heading', { name, exact: true }).waitFor();
  await player.frameLocator('iframe').getByText('자기 파일 읽기 성공', { exact: true }).waitFor();
  assert.equal(new URL(player.url()).pathname, `/games/${gameId}/play`);
  assert.equal(await player.locator('iframe').getAttribute('sandbox'), 'allow-scripts');
  await player.screenshot({ path: join(output, 'play.png') });
  await player.getByRole('button', { name: '게임 닫고 소개로', exact: true }).click();
  await player.getByText('게임을 닫았습니다.', { exact: true }).waitFor();
  assert.equal(new URL(player.url()).pathname, `/games/${gameId}`);
  pass('다른 회원이 로그인 뒤 소개로 돌아와 첫 실행 동의 후 격리 실행(게임이 자기 파일을 fetch로 읽음)·소개로 복귀');

  step = 'owner:rename';
  await owner.goto(origin+'/account');
  const creatorField = owner.getByRole('textbox', { name: /제작자 이름/ });
  assert.equal(await creatorField.inputValue(), creator);
  await creatorField.fill(` ${renamed} `);
  await owner.getByRole('button', { name: '이름 바꾸기', exact: true }).click();
  await owner.getByText('제작자 이름을 바꿨습니다.', { exact: false }).waitFor();
  await visitor.goto(origin+'/games');
  await firstCard(visitor).getByText(renamed, { exact: true }).waitFor();
  assert.equal(await visitor.getByText(creator, { exact: true }).count(), 0);
  await visitor.goto(`${origin}/games/${gameId}`);
  assert.equal(await visitor.locator('.game-creator').innerText(), `제작자 ${renamed}`);
  pass('내 계정에서 제작자 이름을 바꾸면 목록·소개에 새 이름');

  step = 'owner:unpublish';
  await owner.goto(origin+'/my/games');
  await card.getByRole('button', { name: '공개 중단', exact: true }).click();
  await owner.getByText(`「${name}」의 공개를 중단했습니다.`, { exact: false }).waitFor();
  await card.getByText('공개 중단됨', { exact: true }).waitFor();
  await visitor.goto(`${origin}/games/${gameId}`);
  await visitor.getByRole('heading', { name: unavailable }).waitFor();
  await visitor.goto(publicPath);
  await visitor.getByText(projectName, { exact: true }).waitFor();
  assert.equal(await visitor.getByRole('link', { name: '게임 보기' }).count(), 0);
  await visitor.goto(origin);
  await visitor.locator('.home-lead').locator('article').or(visitor.getByText('아직 공개된 게임이 없습니다.')).first().waitFor();
  assert.equal(await visitor.getByRole('link',{name:name+' 게임 소개',exact:true}).count(),0);
  await visitor.goto(origin+'/games');
  await visitor.getByRole('heading', { name: '게임', level: 1 }).waitFor();
  await visitor.getByRole('list', { name: '공개 게임 목록' }).or(visitor.getByText('아직 공개된 게임이 없습니다.')).first().waitFor();
  assert.equal(await visitor.getByText(name, { exact: true }).count(), 0);
  pass('내 게임에서 공개 중단: 목록에서 빠지고 공유 주소는 「이용할 수 없는 게임입니다」');

  step = 'owner:edit-info';
  await card.getByRole('button', { name: '게임 정보 수정', exact: true }).click();
  const infoForm = card.locator('form.game-info-form');
  assert.equal(await infoForm.locator('textarea[name=description]').inputValue(), description);
  await infoForm.locator('textarea[name=description]').fill(editedDescription);
  await infoForm.getByRole('button', { name: '저장', exact: true }).click();
  await owner.getByText('게임 정보를 고쳤습니다.', { exact: false }).waitFor();
  await visitor.goto(`${origin}/games/${gameId}`);
  await visitor.getByRole('heading', { name: unavailable }).waitFor();
  pass('공개 중단 중 게임 정보 수정은 공개되지 않음');

  step = 'owner:republish';
  await card.getByRole('button', { name: '다시 공개 (버전 1)', exact: true }).click();
  await owner.getByText(`「${name}」을 다시 공개했습니다.`, { exact: true }).waitFor();
  await card.getByText('지금 공개 중', { exact: true }).waitFor();
  await visitor.goto(origin+'/games');
  await firstCard(visitor).getByText(name, { exact: true }).waitFor();
  await visitor.goto(publicPath);
  await visitor.getByRole('link', { name: '게임 보기' }).waitFor();
  await visitor.goto(`${origin}/games/${gameId}`);
  await visitor.getByRole('heading', { name, exact: true, level: 1 }).waitFor();
  await visitor.getByText(editedDescription, { exact: true }).waitFor();
  pass('다시 공개하면 목록 맨 위로 돌아오고 고친 소개가 보임');

  step = 'owner:delete-while-playing';
  await player.goto(`${origin}/games/${gameId}/play`);
  await player.frameLocator('iframe').getByRole('heading', { name, exact: true }).waitFor();
  await card.getByRole('button', { name: '게임 삭제', exact: true }).click();
  const confirmBox = owner.getByRole('group', { name: `${name} 삭제 확인` });
  await confirmBox.getByText('되돌릴 수 없습니다.', { exact: false }).first().waitFor();
  const deleteButton = confirmBox.getByRole('button', { name: '삭제', exact: true });
  assert.equal(await deleteButton.isDisabled(), true, '확인 전에는 삭제할 수 없다');
  await confirmBox.getByRole('checkbox').check();
  await deleteButton.click();
  await owner.getByText(`「${name}」을 삭제했습니다.`, { exact: true }).waitFor();
  await card.waitFor({ state: 'detached' });
  // DEC-0258 4: the open play closes with a notice at its next run-grant check.
  await player.getByText('이 게임을 더 이상 플레이할 수 없어 닫았습니다.', { exact: true }).waitFor({ timeout: 30000 });
  assert.equal(await player.locator('iframe').count(), 0);
  await player.getByRole('heading', { name: unavailable }).waitFor();
  await player.screenshot({ path: join(output, 'deleted-while-playing.png') });
  pass('확인 뒤 바로 삭제: 내 게임에서 사라지고 플레이 중인 화면은 안내와 함께 닫힘');

  step = 'unavailable';
  for (const path of [`/games/${gameId}`, '/games/00000000-0000-4000-8000-000000000000', '/games/not-a-game']) {
    await visitor.goto(origin+path);
    await visitor.getByRole('heading', { name: unavailable }).waitFor();
    assert.equal(await visitor.getByText(name).count(), 0, path);
    assert.equal(await visitor.getByText(description).count(), 0, path);
  }
  await visitor.getByRole('link', { name: '게임 목록으로' }).click();
  await visitor.getByRole('heading', { name: '게임', level: 1 }).waitFor();
  assert.equal(await visitor.getByText(name, { exact: true }).count(), 0);
  await visitor.goto(`${origin}/games/${gameId}`);
  await visitor.screenshot({ path: join(output, 'unavailable.png') });
  pass('삭제한 게임·없는 게임·형식이 틀린 주소는 같은 한 줄 안내와 목록 링크만, 목록에서도 빠짐');
  assert.deepEqual(errors, []);completed = true;
} catch (error) {
  // Assertion and locator timeout messages carry no secrets; other errors are not printed.
  failure = { step, message: error instanceof assert.AssertionError || error?.name === 'TimeoutError' ? String(error.message).split('\n')[0] : 'unexpected' };
  console.info('FAIL '+JSON.stringify(failure));
  for (const [label, page] of [['visitor', visitor], ['owner', owner], ['player', player]])
    await page.screenshot({ path: join(output, `failure-${label}.png`), fullPage: true }).catch(() => {});
  throw error;
} finally {
  await browser.close();
  await writeFile(join(output, 'result.json'), JSON.stringify({ completed, mockOAuthOnly: true, checks, errors, failure }, null, 2));
  console.info('커뮤니티 화면 보고서: '+join(dirname(output), output.split(/[\\/]/).at(-1), 'result.json'));
}
}
try { await main(); }
catch { console.error('커뮤니티 화면 웹 시험에 실패했습니다. 비밀 값이 포함될 수 있는 오류 원문은 출력하지 않습니다.'); process.exitCode = 1; }
