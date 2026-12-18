import { describe, expect, it } from 'vitest';
import { createRooms } from '../../../examples/keys-and-door/rooms';

function fixture() {
  let time = 0;
  const { act } = createRooms(() => time);
  const room = act('one', { action: 'create' }).data;
  if (!('room' in room) || !room.room) throw Error('room');
  const { id, code } = room.room;
  const join = { action: 'join', code };
  const first = { action: 'choose', step: 0, id, symbol: 'star' };
  const second = { ...first, step: 1, symbol: 'moon' };
  const leave = { action: 'leave', id };
  const state = { action: 'state' };
  return { act, code, join, first, second, leave, state, advance: (ms: number) => { time += ms; } };
}

describe('열쇠와 문', () => {
  it('방 번호와 빈자리를 확인하고 계정 하나당 한 자리만 허용한다', () => {
    const { act, code, join, first, state } = fixture();
    expect(code).toMatch(/^[1-9]\d{5}$/);
    expect(act('one', first).status).toBe(409);
    expect(act('one', join).status).toBe(409);
    expect(act('two', { ...join, code: '000000' }).status).toBe(404);
    expect(act('two', join).data).toMatchObject({ room: { seat: 1, step: 0 } });
    expect(act('three', join).status).toBe(404);
    expect(act('three', state).data).toEqual({ room: null });
    expect(act('one', state).data).toMatchObject({ room: { seat: 0, waiting: false } });
  });
  it('차례를 건너뛰거나 답을 반복할 수 없고 양쪽이 같은 완료 결과를 읽는다', () => {
    const { act, join, first, second, leave, state } = fixture();
    act('two', join);
    expect(act('two', first).status).toBe(409);
    expect(act('one', { ...first, symbol: 'drop' }).status).toBe(422);
    expect(act('one', first).data).toMatchObject({ room: { step: 1, solved: ['star'] } });
    expect(act('one', first).status).toBe(409);
    expect(act('one', second).status).toBe(409);
    expect(act('three', second).status).toBe(409);
    expect(act('two', second).status).toBe(200);
    expect(act('two', second).status).toBe(409);
    expect(act('two', leave).data).toEqual({ room: null });
    act('two', { action: 'create' });
    expect(act('one', state).data).toMatchObject({ room: { step: 2, solved: ['star', 'moon'] } });
    act('one', leave);
    expect(act('two', state).data).toMatchObject({ room: { waiting: true } });
  });
  it('도중에 나가거나 만료되면 방을 닫고 이전 창의 요청을 차단한다', () => {
    const { act, join, leave, state, advance } = fixture();
    act('two', join);
    act('one', leave);
    expect(act('two', state).data).toEqual({ room: null });
    act('one', { action: 'create' });
    expect(act('one', leave).status).toBe(409);
    advance(20 * 60_000);
    expect(act('one', state).data).toEqual({ room: null });
  });
  it('잘못된 방 번호를 반복 입력하면 잠시 기다려야 한다', () => {
    const { act, join, advance } = fixture();
    for (let i = 0; i < 8; i++) act('two', { ...join, code: '000000' });
    expect(act('two', join).status).toBe(429);
    advance(60_000);
    expect(act('two', join).status).toBe(200);
  });
});
