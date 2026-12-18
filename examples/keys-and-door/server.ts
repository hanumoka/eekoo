import { pathToFileURL } from 'node:url';
import { createAuthenticatedServer, type ServerConfig } from '../api-server/server.ts';
import { createRooms } from './rooms.ts';

export function createGameServer(config: ServerConfig) {
  const live = createRooms();
  const preview = createRooms();
  const server = createAuthenticatedServer(config, {
    path: '/room', methods: ['POST'], storage: 'temporary game memory',
    run: (user, test, _method, input) => (test ? preview : live).act(user, input),
  });
  const timer = setInterval(() => { live.sweep(); preview.sweep(); }, 30_000);
  timer.unref();
  server.once('close', () => clearInterval(timer));
  return server;
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const appId = process.env.APP_ID;
  const appSecret = process.env.APP_SECRET;
  if (!appId || !appSecret) throw new Error('게임의 APP_ID와 APP_SECRET을 설정하세요.');
  const server = createGameServer({ appId, appSecret, apiBase: process.env.PLATFORM_API ?? 'http://127.0.0.1:4310' });
  server.listen(4325, '127.0.0.1', () => process.stdout.write('열쇠와 문 게임 서버 준비 완료 · 4325\n'));
  process.once('SIGINT', () => server.close());
  process.once('SIGTERM', () => server.close());
}
