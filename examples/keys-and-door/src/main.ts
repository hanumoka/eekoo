import { zm } from '@zm/sdk';
import type { View } from '../rooms';
import { glyph, scene, type shapes } from './art';
import './style.css';

const element = (id: string) => document.getElementById(id)!;
const text = (id: string, value: string) => {
  const node = element(id);
  if (node.textContent !== value) node.textContent = value;
};
const show = (id: string, visible: boolean) => { element(id).hidden = !visible; };
const code = element('code') as HTMLInputElement;
const labels = { leaf: '잎', moon: '달', star: '별', drop: '물방울' } satisfies Record<keyof typeof shapes, string>;
element('scene').innerHTML = scene;
element('solved').innerHTML = glyph('star') + '별' + glyph('moon') + '달';
for (const symbol of Object.keys(labels) as (keyof typeof labels)[]) {
  const choice = document.createElement('button');
  choice.innerHTML = glyph(symbol) + labels[symbol];
  choice.onclick = () => void act('choose', symbol);
  element('symbols').append(choice);
}

let token = '';
let room: View | null = null;
let busy = false;
let timer: number | undefined;
let connected = false;
let confirming = false;
const done = () => room?.step === 2;
const myTurn = () => !!room && !room.waiting && room.seat === room.step;
const abort = new AbortController();
class RequestError extends Error {
  status: number;
  constructor(status: number, message: string) { super(message); this.status = status; }
}
async function post(path: string, payload: object) {
  const response = await fetch('http://127.0.0.1:4325' + path, {
    method: 'POST', credentials: 'omit', redirect: 'error', cache: 'no-store',
    signal: AbortSignal.any([abort.signal, AbortSignal.timeout(8000)]),
    headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) },
    body: JSON.stringify(payload),
  });
  const data = await response.json();
  if (!response.ok) throw new RequestError(response.status, data.message);
  return data;
}

function draw() {
  show('lobby', connected && !room);
  show('waiting', !!room?.waiting);
  show('puzzle', !!room && !room.waiting && !done());
  show('success', done());
  show('actions', !!room && !done() && !confirming && connected);
  show('confirm', !!room && confirming && connected && !done());
  show('retry', !connected);
  element('scene').className = done() ? 'open' : room?.step ? 'one' : '';
  text('badge', done() ? '열쇠 2개 완성' : !room || room.waiting ? '2인 협동 퍼즐' : room.step ? '두 번째 열쇠' : '첫 번째 열쇠');
  text('number', room && !room.waiting && !done() ? '방 ' + room.code : '');
  if (!room) {
    text('title', '열쇠와 문');
    text('instruction', '친구와 한 방에서 두 개의 열쇠를 찾으세요. 한 사람씩 단서를 읽고 알맞은 문양을 고릅니다.');
  } else if (room.waiting) {
    text('title', '친구를 기다려요');
    text('instruction', '친구에게 게임 소개 주소와 아래 번호를 알려 주세요. 방은 만든 뒤 20분 동안 열려 있어요.');
    text('room-code', room.code);
  } else if (done()) {
    text('title', '문이 열렸어요!');
    text('instruction', '두 사람이 열쇠를 하나씩 찾아 밤의 문을 열었습니다.');
  } else {
    text('title', myTurn() ? '내 차례예요' : '친구 차례예요');
    text('instruction', myTurn() ? '두 단서가 가리키는 문양을 고르세요.' :
      room.step === 0 ? '친구가 첫 열쇠를 찾으면 내 차례가 와요.' : '첫 열쇠를 찾았어요. 친구가 다음 문양을 고르고 있어요.');
    text('mine', (myTurn() ? room.clue : room.other) ?? '');
    text('friend', (myTurn() ? room.other : room.clue) ?? '');
  }
  for (const button of element('symbols').querySelectorAll('button')) button.disabled = !myTurn() || confirming || !connected;
}

function schedule() {
  clearTimeout(timer);
  if (connected && !document.hidden && room && !done() && !myTurn() && !confirming)
    timer = window.setTimeout(() => void act('state'), 2500);
}
async function act(action: string, symbol?: string) {
  if (busy) return;
  busy = true;
  clearTimeout(timer);
  text('message', '');
  try {
    if (!token) {
      show('retry', false);
      await zm.runtime.ready();
      const attempt = await post('/auth/attempt', {});
      const proof = await zm.auth.createCode(attempt.challenge);
      token = (await post('/auth/complete', { attemptId: attempt.attemptId, code: proof.code })).sessionToken;
    }
    const result: { room: View | null } = await post('/room', {
      action, ...(action === 'join' ? { code: code.value } : {}),
      ...(room ? { id: room.id, step: room.step } : {}), ...(symbol ? { symbol } : {}),
    });
    if (room && !result.room && action === 'state') text('message', '친구가 나갔거나 방이 만료됐어요. 새 방에서 시작하세요.');
    room = result.room;
    connected = true;
    if (!room || done() || action !== 'state') confirming = false;
    if (action === 'join') code.value = '';
  } catch (error) {
    if (error instanceof RequestError && [404, 409, 422, 429].includes(error.status)) {
      text('message', error.message);
      if (error.status === 409) { connected = false; confirming = false; }
    } else {
      connected = false;
      token = '';
      text('message', error instanceof RequestError && error.status === 403 ?
        '게임 실행 권한을 확인할 수 없어요. 소개 화면에서 다시 열어 주세요.' :
        '게임 서버에 연결할 수 없어요. 잠시 후 다시 연결해 주세요.');
    }
  } finally {
    busy = false;
    draw();
    schedule();
  }
}

element('create').onclick = () => void act('create');
// Eekoo grants scripts only. No form submission or navigation is needed.
element('enter').onclick = () => {
  if (code.validity.valid) void act('join');
  else { text('message', '방 번호 여섯 자리를 입력해 주세요.'); code.focus(); }
};
code.onkeydown = event => { if (event.key === 'Enter' && !event.isComposing) element('enter').click(); };
element('retry').onclick = element('refresh').onclick = () => void act('state');
element('leave').onclick = () => { confirming = true; draw(); schedule(); element('stay').focus(); };
element('stay').onclick = () => { confirming = false; draw(); schedule(); element('leave').focus(); };
element('exit').onclick = () => void act('leave');
element('again').onclick = () => void act('leave');
document.addEventListener('visibilitychange', schedule);
window.addEventListener('pagehide', () => { clearTimeout(timer); abort.abort(); });
void act('state');
