// 실시간 연결 막기 시험 (zm-docs DEC-0266, DEC-0274 8단계). 반드시 platform-web-check의 독립 환경에서 실행한다.
// 게임 등록 화면의 실시간 연결 안내를 확인하고, 외부 서버 주소를 등록한 게임을 실제 격리 실행 영역에서 돌려
// 게임 안에서 일반 요청·WebSocket(ws/wss)·EventSource·sendBeacon·WebTransport·WebRTC를 시도한다.
// 무엇이 브라우저에서 막히는지(CSP 위반 이벤트, 시험 서버가 받은 요청·UDP 패킷)를 기록한다.
// 지금 브라우저가 막지 못하는 것(WebRTC·등록한 https 주소로의 WebTransport·EventSource)은 그 상태를 그대로
// 확인한다. 브라우저 동작이 바뀌어 이 확인이 깨지면 문서(platform-api-trial.md 「게임 실행 영역의 연결 제한」)와 이 시험을 함께 고친다.
// `all` 묶음은 DB 하나를 함께 쓰므로 alice의 게임은 끝에 지운다.
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { createSocket } from 'node:dgram';
import { createServer } from 'node:http';
import { mkdir, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright';

/** Test-only external server: plain GET, an SSE stream, a beacon sink and a WebSocket handshake. */
function externalServer(seen) {
  const server = createServer((req, res) => {
    seen.push(`${req.method} ${req.url}`);
    res.setHeader('Access-Control-Allow-Origin', '*');
    if (req.url === '/sse') {
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store' });
      res.write('data: open\n\n');
      setTimeout(() => res.end(), 2000);
      return;
    }
    res.end('fetch-ok');
  });
  // Completes the handshake, so an upgrade that reached the server would open in the game.
  server.on('upgrade', (req, socket) => {
    seen.push(`UPGRADE ${req.url}`);
    const accept = createHash('sha1').update(String(req.headers['sec-websocket-key'])+'258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
    socket.end(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
  });
  return new Promise(done => server.listen(0, '127.0.0.1', () => done(server)));
}

/** The game: runs each attempt in order, notes CSP violations raised during it, prints JSON. */
function gameHtml(name, declared, declaredHttps, undeclared, stun) {
  return `<!doctype html><html lang="ko"><meta charset="utf-8"><title>${name}</title><h1>${name}</h1><pre id="result">시도 중</pre><script>
const violations = [];
document.addEventListener('securitypolicyviolation', e => violations.push(e.effectiveDirective + ' ' + e.blockedURI));
const wait = ms => new Promise(r => setTimeout(r, ms));
const own = new URL('./ws', location.href); own.protocol = 'ws:';
function socket(url) { return new Promise(r => { try { const w = new WebSocket(url); w.onopen = () => { w.close(); r('open'); }; w.onerror = () => r('error'); setTimeout(() => r('timeout'), 4000); } catch (e) { r('throw ' + e.name); } }); }
function stream(url) { return new Promise(r => { try { const s = new EventSource(url); s.onmessage = () => { s.close(); r('message'); }; s.onerror = () => { s.close(); r('error'); }; setTimeout(() => { s.close(); r('timeout'); }, 4000); } catch (e) { r('throw ' + e.name); } }); }
async function transport(url) {
  if (typeof WebTransport === 'undefined') return 'missing';
  try { const t = new WebTransport(url); const state = await Promise.race([t.ready.then(() => 'ready'), wait(4000).then(() => 'timeout')]); t.close(); return state; }
  catch (e) { return 'fail ' + e.name; }
}
async function rtc() {
  if (typeof RTCPeerConnection === 'undefined') return { state: 'missing', candidates: [] };
  try {
    const pc = new RTCPeerConnection({ iceServers: [{ urls: 'stun:127.0.0.1:${stun}' }] });
    const candidates = [];
    pc.onicecandidate = e => { if (e.candidate) candidates.push(e.candidate.type); };
    pc.createDataChannel('game');
    await pc.setLocalDescription(await pc.createOffer());
    await wait(3000);
    pc.close();
    return { state: 'created', candidates };
  } catch (e) { return { state: 'throw ' + e.name, candidates: [] }; }
}
const attempts = [
  ['fetch-declared', () => fetch('${declared}/fetch').then(r => r.text()).catch(e => 'fail ' + e.name)],
  ['fetch-undeclared', () => fetch('${undeclared}/fetch').then(r => r.text()).catch(e => 'fail ' + e.name)],
  ['ws-declared', () => socket('${declared.replace('http:', 'ws:')}/ws')],
  ['wss-declared', () => socket('${declared.replace('http:', 'wss:')}/wss')],
  ['wss-declared-https', () => socket('${declaredHttps.replace('https:', 'wss:')}/ws')],
  ['ws-own-files', () => socket(own.href)],
  ['eventsource-declared', () => stream('${declared}/sse')],
  ['beacon-declared', async () => { try { return String(navigator.sendBeacon('${declared}/beacon', 'x')); } catch (e) { return 'throw ' + e.name; } }],
  ['webtransport-declared-https', () => transport('${declaredHttps}/wt')],
  ['webtransport-declared-upgrade', () => transport('${declared.replace('http:', 'https:')}/wt')],
  ['webtransport-undeclared', () => transport('https://undeclared.example.test/wt')],
  ['webrtc-stun', rtc],
];
(async () => {
  const out = {};
  for (const [key, attempt] of attempts) {
    const before = violations.length;
    const result = await attempt();
    await wait(200);
    out[key] = { result, violations: violations.slice(before) };
  }
  const pre = document.getElementById('result');
  pre.textContent = JSON.stringify(out);
  pre.dataset.done = '1';
})();
</script></html>`;
}

async function main() {
const root = fileURLToPath(new URL('../../../', import.meta.url));
const requireApi = createRequire(join(root, 'apps/api/package.json'));
const { register } = await import(pathToFileURL(requireApi.resolve('tsx/esm/api')).href);register();
const { createZip } = await import('../../../packages/cli/src/bundle.ts');
const origin = process.env.ZM_WEB_URL;
assert.equal(origin, 'http://localhost:14600');
assert.match(new URL(process.env.ZM_TEST_DATABASE_URL ?? 'http://missing.invalid').pathname, /^\/zmwebui_[a-f0-9]{12}$/);
const output = join(root, 'apps/client-web/e2e-out', `realtime-block-${Date.now()}`);
await mkdir(output, { recursive: true });
const checks = [], errors = [], seen = [];
const server = await externalServer(seen);
const udp = createSocket('udp4');
let stunPackets = 0;
udp.on('message', () => { stunPackets++; });
await new Promise(done => udp.bind(0, '127.0.0.1', done));
const port = server.address().port, stun = udp.address().port;
// Both must be declared; the server accepts loopback http in the local trial and any https origin.
const declared = `http://127.0.0.1:${port}`, declaredHttps = 'https://realtime.example.test', undeclared = `http://localhost:${port}`;
const browser = await chromium.launch({ headless: true, channel: process.env.PLAYWRIGHT_CHANNEL ?? 'msedge' });
const pass = message => { checks.push(message);console.info('PASS '+message); };
const context = await browser.newContext({ baseURL: origin, viewport: { width: 1280, height: 900 } });
const owner = await context.newPage();owner.setDefaultTimeout(20000);
owner.on('pageerror', () => errors.push('브라우저 스크립트 오류'));
const tag = randomBytes(3).toString('hex');
const name = `실시간 연결 시험 ${tag}`;
let completed = false, step = 'start', failure = null, gameId = '', evidence = null;
async function api(path, method = 'GET', data) {
  const me = method === 'GET' ? null : await (await owner.request.get('/v1/me')).json();
  const response = await owner.request.fetch('/v1'+path, { method, headers: { Origin: origin, ...(me ? { 'x-csrf-token': me.csrf } : {}) }, ...(data === undefined ? {} : { data }) });
  assert.equal(response.status(), 200, `${method} ${path}`);
  return response.json();
}
try {
  step = 'owner:notice';
  await owner.goto(origin+'/my/games/new');
  await owner.getByRole('link', { name: '로그인하고 게임 올리기' }).click();
  await owner.getByRole('heading', { name: '로그인', exact: true }).waitFor();
  await owner.getByRole('combobox', { name: '시험 사용자', exact: true }).selectOption('alice');
  await owner.getByRole('combobox', { name: '모의 로그인 제공자', exact: true }).selectOption('google');
  await owner.getByRole('checkbox').check();
  await owner.getByRole('button', { name: '모의 로그인', exact: true }).click();
  await owner.getByRole('heading', { name: '새 게임 올리기' }).waitFor();
  const notice = owner.getByRole('note', { name: '실시간 연결 안내' });
  assert.match(await notice.innerText(), /WebSocket 같은 실시간 연결을 쓰는 게임을 받지 않습니다/);
  assert.match(await notice.innerText(), /EventSource.*WebTransport.*WebRTC.*운영자가 게임을 중지/);
  await owner.screenshot({ path: join(output, 'register-notice.png'), fullPage: true });
  pass('게임 등록 화면에서 일반 요청만 허용하고 일괄 차단의 한계와 위반 시 중지를 안내함');

  step = 'owner:upload';
  await owner.getByLabel('게임 이름', { exact: true }).fill(name);
  await owner.getByLabel('게임 설명', { exact: true }).fill(`실시간 연결 시험 ${tag}`);
  // The creator name is asked only on a member's first game (DEC-0280); community may have set it.
  if (await owner.getByLabel('제작자 이름').count()) await owner.getByLabel('제작자 이름').fill(`실시간 시험 제작자 ${tag}`);
  await owner.getByRole('checkbox', { name: /외부 서버 이용/ }).check();
  await owner.getByLabel('외부 서버 주소 (선택)').fill(`${declared}\n${declaredHttps}`);
  await owner.getByLabel('웹 게임 ZIP').setInputFiles({ name: 'game.zip', mimeType: 'application/zip',
    buffer: await createZip([{ path: 'index.html', data: Buffer.from(gameHtml(name, declared, declaredHttps, undeclared, stun)) }]) });
  await owner.getByRole('checkbox', { name: /유료 판매/ }).check();
  await owner.getByRole('checkbox', { name: /권리/ }).check();
  await owner.getByRole('button', { name: '올리기', exact: true }).click();
  await owner.getByText('게임 파일을 올렸습니다.', { exact: false }).waitFor();
  gameId = (await api('/developer/apps')).find(item => item.name === name).id;

  step = 'owner:run';
  const card = owner.locator('article.my-game').filter({ has: owner.getByRole('heading', { name, exact: true }) });
  const preview = card.getByRole('button', { name: '먼저 플레이해 보기' });
  for (let i = 0; i < 40 && await preview.isDisabled(); i++) await owner.waitForTimeout(500);
  await preview.click();
  const consent = owner.getByRole('dialog');
  await consent.getByText(declared, { exact: true }).waitFor();
  await consent.getByRole('checkbox').check();
  await owner.getByRole('button', { name: '확인하고 플레이', exact: true }).click();
  const frame = owner.frameLocator('iframe');
  await frame.getByRole('heading', { name, exact: true }).waitFor();
  // The run CSP the game got (read without CORS; the document address can be read again while the run lasts).
  const csp = (await owner.request.get(await owner.locator('iframe').getAttribute('src'))).headers()['content-security-policy'] ?? null;
  assert.match(csp ?? '', /connect-src [^;]*http:\/\/127\.0\.0\.1:\d+ https:\/\/realtime\.example\.test;/);
  const done = frame.locator('#result[data-done="1"]');
  await done.waitFor({ timeout: 60000 });
  const out = JSON.parse(await done.textContent());
  await owner.screenshot({ path: join(output, 'game.png') });
  await owner.getByRole('button', { name: '확인 끝내기', exact: true }).click();
  // Give the beacon and the UDP packets a moment to arrive before reading what the servers saw.
  await new Promise(r => setTimeout(r, 500));
  evidence = { browser: browser.version(), csp, declared, declaredHttps, attempts: out, serverSaw: [...seen], stunPackets };
  console.info('EVIDENCE '+JSON.stringify(evidence));
  const blocked = key => out[key].violations.some(v => v.startsWith('connect-src '));

  step = 'plain-requests';
  assert.equal(out['fetch-declared'].result, 'fetch-ok');
  assert.equal(out['fetch-declared'].violations.length, 0);
  assert.ok(seen.includes('GET /fetch'));
  assert.ok(blocked('fetch-undeclared') && out['fetch-undeclared'].result.startsWith('fail'), '등록하지 않은 주소는 막힘');
  pass('등록한 외부 서버 주소로 일반 요청(fetch)은 성공, 등록하지 않은 주소는 CSP가 막음');

  step = 'websocket';
  for (const key of ['ws-declared', 'wss-declared', 'wss-declared-https', 'ws-own-files']) {
    assert.ok(blocked(key), `${key}: connect-src 위반이어야 한다`);
    assert.notEqual(out[key].result, 'open', key);
  }
  assert.equal(seen.filter(line => line.startsWith('UPGRADE')).length, 0, '시험 서버에 WebSocket 요청이 오지 않았다');
  pass('WebSocket은 등록한 주소(ws·wss, http·https 등록 모두)와 자기 자산 폴더로도 CSP connect-src가 막고 서버에 닿지 않음 (DEC-0266 2·4)');

  step = 'webtransport';
  assert.ok(blocked('webtransport-undeclared'), '등록하지 않은 주소의 WebTransport는 막힘');
  // Known gap: connect-src cannot tell WebTransport from a plain https request to a declared origin.
  if (out['webtransport-declared-https'].result !== 'missing') {
    assert.equal(blocked('webtransport-declared-https'), false, '알려진 한계가 바뀌었다: 문서를 고친다');
    assert.notEqual(out['webtransport-declared-https'].result, 'ready');
  }
  pass(`WebTransport: 등록하지 않은 주소는 CSP가 막음. 등록한 https 주소는 CSP가 허용(알려진 한계, 이번 결과 ${out['webtransport-declared-https'].result}, 시험 서버가 없어 연결되지 않음)`);

  step = 'event-source-beacon';
  // Known gap: an SSE stream is a plain HTTP GET; CSP and the sandbox treat it like fetch.
  assert.equal(out['eventsource-declared'].result, 'message', '알려진 한계가 바뀌었다: 문서를 고친다');
  assert.ok(seen.includes('GET /sse'));
  assert.equal(out['beacon-declared'].result, 'true');
  assert.ok(seen.includes('POST /beacon'));
  pass('EventSource(서버가 보내는 이벤트 스트림)와 sendBeacon은 등록한 주소로 허용됨(일반 HTTP 요청과 구별되지 않음, 알려진 한계)');

  step = 'webrtc';
  // Known gap: WebRTC is outside connect-src, and Chrome ignores `webrtc 'block'`.
  assert.equal(out['webrtc-stun'].result.state, 'created', '알려진 한계가 바뀌었다: 문서를 고친다');
  assert.ok(stunPackets > 0, '알려진 한계가 바뀌었다: STUN 패킷이 나가지 않았다');
  pass(`WebRTC: 격리 실행 영역에서 RTCPeerConnection이 만들어지고 STUN 서버로 UDP ${stunPackets}개가 나감 — 브라우저 설정으로 막지 못함(알려진 한계)`);

  assert.deepEqual(errors, []);completed = true;
} catch (error) {
  failure = { step, message: error instanceof assert.AssertionError || error?.name === 'TimeoutError' ? String(error.message).split('\n')[0] : 'unexpected' };
  console.info('FAIL '+JSON.stringify(failure));
  await owner.screenshot({ path: join(output, 'failure-owner.png'), fullPage: true }).catch(() => {});
  throw error;
} finally {
  // Leave the shared database as found: alice has no game from this check.
  if (gameId) {
    const revision = (await api('/developer/apps').catch(() => [])).find?.(item => item.id === gameId)?.revision;
    if (revision !== undefined) await api(`/developer/apps/${gameId}`, 'DELETE', { confirmed: true, revision }).catch(() => {});
  }
  await browser.close();
  server.closeAllConnections();
  await new Promise(done => server.close(done));
  udp.close();
  await writeFile(join(output, 'result.json'), JSON.stringify({ completed, mockOAuthOnly: true, checks, errors, failure, evidence }, null, 2));
  console.info('실시간 연결 막기 보고서: '+join(dirname(output), output.split(/[\\/]/).at(-1), 'result.json'));
}
}
try { await main(); }
catch { console.error('실시간 연결 막기 웹 시험에 실패했습니다. 비밀 값이 포함될 수 있는 오류 원문은 출력하지 않습니다.'); process.exitCode = 1; }
