import { randomInt, randomUUID } from 'node:crypto';

const locks = [
  { answer: 'star', clue: '밤하늘에서 빛나요.', other: '끝이 다섯 갈래예요.' },
  { answer: 'moon', clue: '밤마다 모양이 달라져요.', other: '오늘은 가늘게 휘었어요.' },
] as const;
const symbols = new Set(['star', 'moon', 'leaf', 'drop']);
const lifetime = 20 * 60_000;
type Room = { id: string; code: string; players: string[]; step: number; expires: number };
export interface View {
  id: string; code: string; seat: number; step: number; waiting: boolean; solved: string[];
  clue?: string; other?: string;
}
const problem = (status: number, message: string) => ({ status, data: { message } });
const empty = () => ({ status: 200, data: { room: null } });

// One process owns the game. A move is checked and applied without asynchronous work in between.
export function createRooms(now = Date.now) {
  const rooms = new Map<string, Room>();
  const seats = new Map<string, Room>();
  const misses = new Map<string, { count: number; until: number }>();
  function remove(room: Room) {
    rooms.delete(room.code);
    for (const player of room.players) if (seats.get(player) === room) seats.delete(player);
  }
  function sweep() {
    const time = now();
    for (const room of rooms.values()) if (room.expires <= time) remove(room);
    for (const [player, record] of misses) if (record.until <= time) misses.delete(player);
  }
  function view(room: Room, who: string) {
    const lock = room.players.length === 2 ? locks[room.step] : undefined;
    const state: View = {
      id: room.id, code: room.code, seat: room.players.indexOf(who), step: room.step,
      waiting: room.players.length < 2, solved: locks.slice(0, room.step).map(item => item.answer),
      clue: lock?.clue, other: lock?.other,
    };
    return { status: 200, data: { room: state } };
  }
  function act(who: string, input: Record<string, unknown>) {
    sweep();
    const room = seats.get(who);
    if (input.action === 'state') return room ? view(room, who) : empty();
    if (input.action === 'create' || input.action === 'join') {
      if (room) return problem(409, '이미 들어간 방이 있습니다. 내 방을 다시 확인하세요.');
      if (input.action === 'create') {
        if (rooms.size >= 500) return problem(429, '지금은 방을 만들 수 없습니다. 잠시 뒤 다시 시도하세요.');
        let code: string;
        do { code = String(randomInt(100000, 1000000)); } while (rooms.has(code));
        const created = { id: randomUUID(), code, players: [who], step: 0, expires: now() + lifetime };
        rooms.set(code, created);
        seats.set(who, created);
        return view(created, who);
      }
      const tries = misses.get(who) ?? { count: 0, until: now() + 60_000 };
      if (tries.count >= 8) return problem(429, '여러 번 틀렸습니다. 1분 뒤 다시 시도하세요.');
      const target = typeof input.code === 'string' ? rooms.get(input.code) : undefined;
      if (!target || target.players.length !== 1) {
        misses.set(who, { ...tries, count: tries.count + 1 });
        return problem(404, '입장할 수 없는 방입니다. 번호와 빈자리를 확인하세요.');
      }
      misses.delete(who);
      target.players.push(who);
      seats.set(who, target);
      return view(target, who);
    }
    // The unguessable round id also prevents stale tabs from affecting a later room.
    if (!room || room.id !== input.id) return problem(409, '방이 닫혔거나 바뀌었습니다. 내 방을 다시 확인하세요.');
    if (input.action === 'leave') {
      if (room.step < locks.length) remove(room);
      else {
        seats.delete(who);
        if (room.players.every(player => seats.get(player) !== room)) remove(room);
      }
      return empty();
    }
    if (input.action !== 'choose' || typeof input.symbol !== 'string' || !symbols.has(input.symbol))
      return problem(400, '문양을 다시 골라 주세요.');
    const lock = locks[room.step];
    if (!lock || room.players.length !== 2 || input.step !== room.step || room.players[room.step] !== who)
      return problem(409, '지금은 내 차례가 아닙니다. 방을 다시 확인하세요.');
    if (input.symbol !== lock.answer) return problem(422, '열쇠가 맞지 않아요. 두 단서를 다시 읽어 보세요.');
    room.step += 1;
    return view(room, who);
  }
  return { act, sweep };
}
