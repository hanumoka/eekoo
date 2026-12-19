import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { readFile,mkdtemp,rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import pg from 'pg';
import { createZip } from '@zm/cli';
import { GAME_BUNDLE_LIMITS,type AppSessionView,type UserView,type WithdrawalPreview } from '@zm/platform-contracts';
import type { FeedbackInbox, MyStudios, StudioView } from '@zm/platform-contracts';
import type { ManagedNews, MyActivity, NewsFeed, TaskDiscussion } from '@zm/platform-contracts';
import type { MyPortfolio, PortfolioView, ProjectPublication } from '@zm/platform-contracts';
import type { Candidates, Collaboration } from '@zm/platform-contracts';
import type { ApplicationDiscussion, ManagedRole, MyProjects, ProjectDetail, ProjectSearchItem, ProjectSummary } from '@zm/platform-contracts';
import { Database } from '../src/db.js';
import { workOnce } from '../src/worker.js';
import { secret } from '../src/common.js';
import type { Config } from '../src/config.js';

import { Client, type Result } from './trial-client.js';
interface Status {platformStatus:string;games:{deleted:number;fileCleanup:string};external:unknown[]}

test('탈퇴하면 그 회원의 게임을 모두 바로 삭제한다 (DEC-0272, 모의 로그인, 별도 DB)',{timeout:180000},async t=>{
  const local:Record<string,string>=JSON.parse(await readFile(new URL('../../../.trial/config.json',import.meta.url),'utf8'));
  const admin=new pg.Pool({connectionString:local.DATABASE_URL});
  const name=`zmwdtest_${randomBytes(6).toString('hex')}`;
  await admin.query(`CREATE DATABASE ${name}`);
  const url=new URL(local.DATABASE_URL!);url.pathname='/'+name;
  const files=await mkdtemp(join(tmpdir(),'zm-os-withdrawal-'));
  const cfg:Config={databaseUrl:url.toString(),files,port:14430,assetPort:14431,webOrigin:'http://localhost:4300',assetOrigin:'http://127.0.0.1:14431',testAuth:true,sessionSeconds:3600,codeSeconds:60,statusSeconds:86400,assetSecret:secret(),gameLimits:GAME_BUNDLE_LIMITS};
  const db=new Database(cfg.databaseUrl);await db.migrate();
  const child=spawn(process.execPath,['--import','tsx','src/main.ts'],{cwd:new URL('..',import.meta.url),env:{...process.env,ZM_MODE:'local-test',ZM_TEST_AUTH:'1',DATABASE_URL:cfg.databaseUrl,ZM_FILES:files,PORT:String(cfg.port),ASSET_PORT:String(cfg.assetPort),WEB_ORIGIN:cfg.webOrigin,ASSET_ORIGIN:cfg.assetOrigin,ZM_ASSET_SECRET:cfg.assetSecret,GOOGLE_CLIENT_ID:'test-only-'+secret(),GOOGLE_CLIENT_SECRET:secret(),GITHUB_CLIENT_ID:'test-only-'+secret(),GITHUB_CLIENT_SECRET:secret()},stdio:['ignore','pipe','pipe'],windowsHide:true});
  let logs='';child.stdout.on('data',b=>{logs+=String(b);});child.stderr.on('data',b=>{logs+=String(b);});
  const base=`http://127.0.0.1:${cfg.port}/v1`,guest=new Client(base),owner=new Client(base),alice=new Client(base),bob=new Client(base);
  try{
    let ready=false;for(let n=0;n<60;n++){try{if((await guest.call('/health')).status===200){ready=true;break;}}catch{/* The owned HTTP process is still starting. */}await new Promise(r=>setTimeout(r,200));}assert.ok(ready,logs);
    await owner.login('owner');const aliceUser=await alice.login('alice');await bob.login('bob');
    const revision=async(id:string):Promise<number>=>(await db.pool.query<{revision:number}>('SELECT revision FROM apps WHERE id=$1',[id])).rows[0]!.revision;
    const input=(gameName:string):Record<string,unknown>=>({name:gameName,description:'탈퇴 시험',permissions:['local-storage'],apiOrigins:[],privacyNotice:'시험 범위 내에 저장합니다.',rightsConfirmed:true,noPaymentsOrAdsConfirmed:true});
    const zip=():Promise<Buffer>=>createZip([{path:'index.html',data:Buffer.from('<!doctype html><title>탈퇴 시험</title>')}]);
    async function game(client:Client,gameName:string,publish:boolean,creatorName?:string):Promise<{id:string;version:string}>{
      const app=await client.ok<{id:string}>('/developer/apps','POST',{name:gameName,...(creatorName?{creatorName}:{})});
      const ticket=await client.ok<{uploadId:string}>(`/developer/apps/${app.id}/version-uploads`,'POST',input(gameName));
      const version=await client.ok<{id:string}>(`/developer/apps/${app.id}/version-uploads/${ticket.uploadId}`,'PUT',await zip());
      while(await workOnce(db,cfg)){/* Run the bundle check. */}
      if(publish)await client.ok(`/developer/apps/${app.id}/releases`,'POST',{versionId:version.id,revision:await revision(app.id)});
      return {id:app.id,version:version.id};
    }
    async function consent(client:Client,id:string):Promise<void>{const info=await client.ok<{fingerprint:string}>(`/apps/${id}/consent`);await client.ok(`/me/app-consents/${id}`,'PUT',{fingerprint:info.fingerprint});}
    async function withdraw(client:Client,body:Record<string,unknown>={}):Promise<{result:Result;lookupSecret:string}>{
      const receipt=await client.ok<{receiptId:string;lookupSecret:string}>('/me/withdrawal/prepare','POST',{});
      return {result:await client.call('/me/withdrawal','POST',{confirmed:true,receiptId:receipt.receiptId,...body}),lookupSecret:receipt.lookupSecret};
    }
    const status=(lookupSecret:string):Promise<Status>=>fetch(base+'/withdrawal-status',{headers:{Authorization:`Bearer ${lookupSecret}`}}).then(async response=>{assert.equal(response.status,200);return await response.json() as Status;});

    // Alice: a public game someone is playing, an unpublished one and an operator-stopped one.
    const played=await game(alice,'탈퇴 공개 게임',true,'앨리스'),hidden=await game(alice,'탈퇴 비공개 게임',false),stopped=await game(alice,'탈퇴 중지 게임',true);
    const extra=await alice.ok<{uploadId:string}>(`/developer/apps/${played.id}/version-uploads`,'POST',input('탈퇴 공개 게임'));
    await alice.ok(`/developer/apps/${played.id}/version-uploads/${extra.uploadId}`,'PUT',await zip());while(await workOnce(db,cfg)){/* Second version of the public game. */}
    await owner.ok(`/operator/apps/${stopped.id}/availability`,'PUT',{status:'stopped',reason:'탈퇴 전 중지',revision:await revision(stopped.id)});
    await consent(bob,played.id);const running=await bob.ok<AppSessionView>('/app-sessions','POST',{appId:played.id});
    assert.equal((await fetch(running.documentUrl)).status,200);
    const ids=[played.id,hidden.id,stopped.id];

    await t.test('확인 화면의 삭제될 게임 수는 공개 상태와 관계없이 모든 게임 (DEC-0272 4)',async()=>{
      assert.equal((await guest.call('/me/withdrawal')).status,401);
      assert.deepEqual(await alice.ok<WithdrawalPreview>('/me/withdrawal'),{gamesToDelete:3});
      assert.deepEqual(await bob.ok<WithdrawalPreview>('/me/withdrawal'),{gamesToDelete:0});
    });
    await t.test('본 수와 다르면 탈퇴하지 않고, 도중 실패하면 탈퇴도 삭제도 남지 않음',async()=>{
      const changed=await withdraw(alice,{gamesToDelete:2});assert.equal(changed.result.status,409);assert.equal(changed.result.data.code,'WITHDRAWAL_GAMES_CHANGED');
      // A failure after some games were deleted rolls back the whole withdrawal.
      await db.pool.query("CREATE FUNCTION zm_fail_withdrawal() RETURNS trigger LANGUAGE plpgsql AS $$BEGIN IF (SELECT count(*) FROM withdrawal_games)>=1 THEN RAISE EXCEPTION 'injected'; END IF; RETURN NEW; END$$");
      await db.pool.query('CREATE TRIGGER zm_fail_withdrawal BEFORE INSERT ON withdrawal_games FOR EACH ROW EXECUTE FUNCTION zm_fail_withdrawal()');
      try{assert.equal((await withdraw(alice,{gamesToDelete:3})).result.status,500);}
      finally{await db.pool.query('DROP TRIGGER zm_fail_withdrawal ON withdrawal_games');await db.pool.query('DROP FUNCTION zm_fail_withdrawal()');}
      assert.equal((await alice.ok<UserView>('/me')).status,'active');
      assert.equal((await db.pool.query('SELECT count(*)::int AS n FROM apps WHERE owner_id=$1 AND deleted_at IS NULL',[aliceUser.id])).rows[0]?.n,3);
      assert.equal((await db.pool.query('SELECT count(*)::int AS n FROM game_file_cleanups')).rows[0]?.n,0);
      assert.equal((await guest.call(`/games/${played.id}`)).status,200);await bob.ok(`/app-sessions/${running.id}`);
    });
    let lookupSecret='';
    await t.test('재인증·확인 후 바로 탈퇴하고 게임 3개를 모두 삭제·플레이 중인 화면 닫힘·파일 정리 시작 (DEC-0272 1-3)',async()=>{
      // Re-authentication is required first.
      await db.pool.query("UPDATE web_sessions SET reauth_at=now()-interval '1 hour' WHERE user_id=$1",[aliceUser.id]);
      assert.equal((await alice.call('/me/withdrawal/prepare','POST',{})).status,403);
      await alice.ok('/test/reauth','POST',{provider:'google'});
      const done=await withdraw(alice,{gamesToDelete:3});lookupSecret=done.lookupSecret;
      assert.equal(done.result.status,200,JSON.stringify(done.result.data));assert.deepEqual(done.result.data,{status:'withdrawn',deletedGames:3});
      assert.equal((await alice.call('/me')).status,401);
      for(const id of ids){
        assert.deepEqual((await guest.call(`/games/${id}`)).data,{code:'GAME_UNAVAILABLE',message:'이용할 수 없는 게임입니다.'});
        assert.equal((await guest.call(`/store/apps/${id}`)).status,404);
      }
      assert.deepEqual(await guest.ok<unknown[]>('/games'),[]);
      assert.equal((await bob.call(`/app-sessions/${running.id}`)).status,403);assert.equal((await fetch(running.documentUrl)).status,403);
      assert.notEqual((await bob.call('/app-sessions','POST',{appId:played.id})).status,200);
      const versions=(await db.pool.query<{n:number}>('SELECT count(*)::int AS n FROM versions WHERE app_id=ANY($1)',[ids])).rows[0]!.n;assert.equal(versions,4);
      assert.deepEqual((await db.pool.query<{status:string}>('SELECT status FROM game_file_cleanups WHERE app_id=ANY($1)',[ids])).rows.map(row=>row.status),Array(4).fill('queued'));
      assert.equal((await db.pool.query("SELECT count(*)::int AS n FROM audit_events WHERE action='app.deleted' AND target_id=ANY($1::text[]) AND actor_id=$2",[ids,aliceUser.id])).rows[0]?.n,3);
      // The operator stop record stays (DEC-0258 7).
      assert.equal((await db.pool.query("SELECT count(*)::int AS n FROM audit_events WHERE action='app.availability' AND target_id=$1",[stopped.id])).rows[0]?.n,1);
    });
    await t.test('게임 파일 정리는 탈퇴와 따로 표시: 정리 중이면 완료로 보이지 않음 (DEC-0272 6)',async()=>{
      const before=await status(lookupSecret);assert.equal(before.platformStatus,'queued');assert.deepEqual(before.games,{deleted:3,fileCleanup:'in_progress'});
      // The account cleanup can finish while one game file cleanup still waits.
      await db.pool.query("UPDATE game_file_cleanups SET next_attempt_at=now()+interval '1 hour' WHERE version_id=$1",[played.version]);
      while(await workOnce(db,cfg)){/* Account cleanup and the due file cleanups. */}
      const partial=await status(lookupSecret);assert.equal(partial.platformStatus,'completed');assert.equal(partial.games.fileCleanup,'in_progress');
      await db.pool.query('UPDATE game_file_cleanups SET next_attempt_at=now() WHERE version_id=$1',[played.version]);
      while(await workOnce(db,cfg)){/* The last file cleanup. */}
      assert.deepEqual((await status(lookupSecret)).games,{deleted:3,fileCleanup:'completed'});
    });
    await t.test('같은 로그인 수단으로 다시 가입하면 새 계정이고 이전 게임은 돌아오지 않음 (DEC-0272 5)',async()=>{
      const next=await alice.login('alice');assert.notEqual(next.id,aliceUser.id);assert.equal(next.status,'active');assert.equal(next.creatorName,null);
      assert.deepEqual(await alice.ok<unknown[]>('/developer/apps'),[]);assert.deepEqual(await alice.ok<WithdrawalPreview>('/me/withdrawal'),{gamesToDelete:0});
      for(const id of ids){assert.equal((await alice.call(`/developer/apps/${id}`,'DELETE',{confirmed:true,revision:await revision(id)})).status,404);assert.equal((await guest.call(`/games/${id}`)).status,404);}
      // A member with no games withdraws without a count and is shown none to clean up.
      const empty=await withdraw(alice);assert.deepEqual(empty.result.data,{status:'withdrawn',deletedGames:0});
      assert.deepEqual((await status(empty.lookupSecret)).games,{deleted:0,fileCleanup:'no_games'});
    });
    await t.test('정지된 회원도 제한된 경로로 탈퇴하고 게임이 삭제됨·탈퇴는 정지 해제가 아님 (DEC-0272 7)',async()=>{
      const bobUser=await bob.ok<UserView>('/me');const own=await game(bob,'정지 회원 게임',true,'밥');
      await bob.ok('/test/link','POST',{provider:'github',subject:'bob'});
      assert.equal((await guest.call(`/games/${own.id}`)).status,200);
      await owner.ok(`/operator/users/${bobUser.id}/availability`,'PUT',{status:'suspended',reason:'탈퇴 시험 정지'});
      // DEC-0271 4: suspension leaves the game public; only the withdrawal deletes it.
      assert.equal((await guest.call(`/games/${own.id}`)).status,200);
      assert.equal((await bob.call('/developer/apps')).status,403);
      assert.equal((await bob.call('/me/studios')).status, 403);
      assert.equal((await bob.call('/me/studios', 'POST', { name: '정지 중인 계정', requestId: randomUUID() })).status, 403);
      assert.equal((await bob.ok<UserView>('/me')).status,'suspended');
      assert.deepEqual(await bob.ok<WithdrawalPreview>('/me/withdrawal'),{gamesToDelete:1});
      await bob.ok('/test/reauth','POST',{provider:'google'});
      const done=await withdraw(bob,{gamesToDelete:1});assert.deepEqual(done.result.data,{status:'withdrawn',deletedGames:1});
      assert.equal((await guest.call(`/games/${own.id}`)).status,404);
      assert.equal((await db.pool.query<{status:string}>('SELECT status FROM users WHERE id=$1',[bobUser.id])).rows[0]!.status,'withdrawn');
      // The operator cannot bring the withdrawn account back by unsuspending it.
      assert.equal((await owner.call(`/operator/users/${bobUser.id}/availability`,'PUT',{status:'active',reason:'되살리기'})).status,404);
      assert.equal((await db.pool.query<{status:string}>('SELECT status FROM users WHERE id=$1',[bobUser.id])).rows[0]!.status,'withdrawn');
      const action=(await db.pool.query<{detail:{previousStatus:string;deletedGames:number}}>("SELECT detail FROM audit_events WHERE action='user.withdrawn' AND actor_id=$1",[bobUser.id])).rows[0]!.detail;
      assert.deepEqual(action,{previousStatus:'suspended',deletedGames:1});
      const limits = await db.pool.query(`SELECT expires_at = a.created_at + interval '2160 hours' AS exact
        FROM reenrollment_limits CROSS JOIN audit_events a
        WHERE a.action='user.withdrawn' AND a.actor_id=$1`,[bobUser.id]);
      assert.deepEqual(limits.rows,[{exact:true},{exact:true}]);
      const enrollment = (provider:string) => new Client(base).call('/test/login','POST',{subject:'bob',provider,ageConfirmed:true});
      assert.equal((await enrollment('google')).data.code,'REENROLLMENT_RESTRICTED');
      while(await workOnce(db,cfg)){/* Remove live profile and identifiers. */}
      assert.equal((await db.pool.query('SELECT 1 FROM identities WHERE user_id=$1',[bobUser.id])).rowCount,0);
      for(const provider of ['google','github']) {
        const result = await enrollment(provider);
        assert.equal(result.status,403);
        assert.equal(result.data.code,'REENROLLMENT_RESTRICTED');
      }
      assert.equal((await owner.call('/test/link','POST',{provider:'github',subject:'bob'})).data.code,'REENROLLMENT_RESTRICTED');
      await db.pool.query('UPDATE reenrollment_limits SET expires_at=now()');
      assert.equal((await enrollment('google')).status,200);
      await workOnce(db,cfg);
      assert.equal((await db.pool.query('SELECT 1 FROM reenrollment_limits')).rowCount,0);
    });
    await t.test('운영자는 운영자 역할을 정리하기 전에는 탈퇴하지 않음',async()=>{
      const refused=await withdraw(owner);assert.equal(refused.result.status,409);assert.equal(refused.result.data.code,'OPERATOR_TRANSFER_REQUIRED');
    });
    await t.test('스튜디오는 팀별로 관리하고 탈퇴 확정 시점에 모든 팀을 다시 확인한다', async () => {
      const member = await alice.login('alice');
      const operator = await owner.ok<UserView>('/me');
      const list = (client: Client) => client.ok<MyStudios>('/me/studios');
      const create = (client: Client, name: string, requestId = randomUUID()) =>
        client.ok<StudioView>('/me/studios', 'POST', { name, requestId });
      const input = { name: '새벽 작업실', requestId: randomUUID() };
      assert.equal((await guest.call('/me/studios')).status, 401);
      assert.equal((await guest.call('/me/studios', 'POST', input)).status, 401);
      const noToken = new Client(base);
      noToken.cookie = alice.cookie;
      assert.equal((await noToken.call('/me/studios', 'POST', input)).data.code, 'CSRF_INVALID');
      for (const name of ['   ', '별'.repeat(41), '앞\n뒤', '앞\u202E뒤']) {
        assert.equal((await alice.call('/me/studios', 'POST', { ...input, name })).status, 400);
      }
      for (const extra of [{ userId: operator.id }, { role: 'admin' }, { operator: true }]) {
        assert.equal((await alice.call('/me/studios', 'POST', { ...input, ...extra })).status, 400);
      }
      assert.deepEqual(await list(alice), { userId: member.id, studios: [] });
      const [first, retry] = await Promise.all([
        create(alice, '  새벽 작업실  ', input.requestId), create(alice, input.name, input.requestId),
      ]);
      assert.deepEqual(first, { id: retry.id, name: input.name, revision: 0, memberCount: 1, role: 'admin' });
      assert.deepEqual(retry, first);
      assert.equal((await alice.call('/me/studios', 'POST', { ...input, name: '별밤' })).status, 409);
      assert.equal((await alice.call('/operator/members')).status, 403);
      assert.equal((await alice.ok<UserView>('/me')).operator, false);
      assert.deepEqual((await list(owner)).studios, []);
      const route = `/me/studios/${first.id}`;
      const rename = { name: '달빛 작업실', revision: 0 };
      assert.equal((await owner.call(route, 'PUT', rename)).status, 404);
      const changed = await alice.ok<StudioView>(route, 'PUT', rename);
      assert.deepEqual(changed, { ...first, name: rename.name, revision: 1 });
      assert.equal((await alice.call(route, 'PUT', { ...rename, name: '오래된 이름' })).status, 409);
      assert.deepEqual(await create(alice, input.name, input.requestId), changed);

      const second = await create(alice, '🎮'.repeat(40));
      const third = await create(owner, '동료의 팀', input.requestId);
      // Membership fixtures only. Creating a team does not invite anyone.
      await db.pool.query("INSERT INTO studio_members(studio_id,user_id,role) VALUES($1,$2,'member')", [third.id, member.id]);
      const mine = (await list(alice)).studios;
      assert.equal(mine.length, 3);
      assert.equal(mine.find(s => s.id === third.id)?.role, 'member');
      assert.equal((await alice.call(`/me/studios/${third.id}`, 'PUT', rename)).status, 403);
      const preview = () => alice.ok<WithdrawalPreview>('/me/withdrawal');
      const before = await preview();
      assert.equal((await alice.call(`/me/withdrawal?expectedUserId=${operator.id}`)).data.code, 'CURRENT_ACCOUNT_CHANGED');
      assert.deepEqual(await alice.ok(`/me/withdrawal?expectedUserId=${member.id}`), before);
      assert.equal(before.studios?.find(s => s.id === third.id)?.effect, 'leave');
      assert.equal(before.studios?.filter(s => s.effect === 'end').length, 2);
      assert.equal((await withdraw(alice)).result.data.code, 'WITHDRAWAL_STUDIOS_CHANGED');
      await db.pool.query("INSERT INTO studio_members(studio_id,user_id,role) VALUES($1,$2,'member')", [second.id, operator.id]);
      assert.equal((await preview()).studios?.find(s => s.id === second.id)?.effect, 'transfer');
      assert.equal((await withdraw(alice, { ...before })).result.data.code, 'STUDIO_TRANSFER_REQUIRED');
      assert.equal((await list(alice)).studios.length, 3);
      await db.pool.query("UPDATE studio_members SET role='admin' WHERE studio_id=$1 AND user_id=$2", [second.id, operator.id]);
      assert.equal((await withdraw(alice, { ...before })).result.data.code, 'WITHDRAWAL_STUDIOS_CHANGED');
      const after = await preview();
      assert.equal(after.studios?.find(s => s.id === second.id)?.effect, 'leave');
      assert.equal((await withdraw(alice, { ...after })).result.status, 200);
      assert.equal((await db.pool.query('SELECT ended_at IS NOT NULL AS ended FROM studios WHERE id=$1', [first.id])).rows[0]?.ended, true);
      assert.equal((await db.pool.query('SELECT 1 FROM studio_members WHERE user_id=$1', [member.id])).rowCount, 0);
      assert.deepEqual(new Set((await list(owner)).studios.map(s => s.id)), new Set([second.id, third.id]));
      assert.notEqual((await alice.login('alice')).id, member.id);
      assert.deepEqual((await list(alice)).studios, []);
    });
    await t.test('공통 역할은 운영자가 관리하고 공개 모집 글에서만 설명과 함께 검색한다', async () => {
      const admin = '/operator/recruitment-roles';
      const initial = await guest.ok<ManagedRole[]>('/recruitment-roles');
      assert.deepEqual(initial.map(r => r.name).sort(), ['기획','개발','UI/UX 디자인','그래픽·애니메이션','음악·음향','글·번역','테스트'].sort());
      assert.equal((await guest.call(admin)).status, 401);
      assert.equal((await alice.call(admin, 'POST', { name: '음향' })).status, 403);
      for (const name of ['  ', '가'.repeat(33), '음\n향'])
        assert.equal((await owner.call(admin, 'POST', { name })).status, 400);
      const sound = await owner.ok<ManagedRole>(admin, 'POST', { name: ' 음향 ' });
      const art = await owner.ok<ManagedRole>(admin, 'POST', { name: '그림' });
      assert.equal((await owner.call(admin, 'POST', { name: '음향'.normalize('NFD') })).status, 409);
      assert.equal(sound.name, '음향');
      const endpoint = admin + '/' + sound.id;
      const rename = { name: '소리', active: true, revision: 1 };
      assert.equal((await alice.call(endpoint, 'PUT', rename)).status, 403);
      assert.equal((await owner.call(endpoint, 'PUT', { ...rename, name: '그림' })).status, 409);
      const project = (name: string) => owner.ok<ProjectSummary>('/me/projects', 'POST',
        { owner: 'personal', kind: 'other', name, requestId: randomUUID() });
      const door = await project('열쇠와 문');
      const garden = await project('정원 가꾸기');
      const calendar = await project('함께 쓰는 달력');
      const path = (id: string) => '/me/projects/' + id + '/recruit';
      const ad = { content: '문이 열릴 때 들릴 효과음 만들기', published: true, revision: 0 };
      const roles = { ...ad, roleIds: [sound.id, art.id] };
      assert.equal((await owner.call('/me/projects/' + door.id + '/intro', 'PUT', roles)).status, 400);
      assert.equal((await owner.call(path(door.id), 'PUT', { ...ad, roleIds: [art.id, art.id] })).status, 400);
      assert.equal((await owner.call(path(door.id), 'PUT', { ...ad, roleIds: [randomUUID()] })).status, 409);
      const three = initial.slice(0,3).map(r => r.id);
      assert.equal((await owner.call(path(calendar.id), 'PUT', { ...ad, roleIds: [...three, sound.id] })).status, 400);
      await owner.ok(path(door.id), 'PUT', roles);
      await owner.ok(path(garden.id), 'PUT', { ...ad, content: '배경 음악 작곡', roleIds: [sound.id] });
      await owner.ok(path(calendar.id), 'PUT', { ...ad, content: '이용 안내를 수어 영상으로 만들기' });
      const search = (roleId = '', q = '') => guest.ok<ProjectSearchItem[]>('/projects?' +
        new URLSearchParams({ section: 'recruit', q, ...(roleId ? { roleId } : {}) }));
      assert.equal((await guest.call('/projects?roleId=' + sound.id)).status, 400);
      assert.equal((await search(sound.id)).length, 2);
      assert.deepEqual((await search(sound.id, '효과음')).map(p => p.id), [door.id]);
      assert.deepEqual(await search(sound.id, '수어'), []);
      assert.equal((await search('', '수어'))[0]?.id, calendar.id);
      await owner.ok(endpoint, 'PUT', rename);
      assert.equal((await owner.call(endpoint, 'PUT', rename)).status, 409);
      assert.deepEqual((await search(sound.id, '음악'))[0]?.roles, [{ id: sound.id, name: '소리' }]);
      await owner.ok(endpoint, 'PUT', { ...rename, active: false, revision: 2 });
      await db.migrate();
      const visible = await guest.ok<ManagedRole[]>('/recruitment-roles');
      assert.deepEqual(visible.filter(r => !initial.some(i => i.id === r.id)), [{ id: art.id, name: '그림' }]);
      assert.deepEqual(await search(sound.id), []);
      assert.deepEqual((await guest.ok('/projects/' + door.id + '/recruit')).roles, [{ id: art.id, name: '그림' }]);
      assert.equal((await search('', '효과음')).length, 1);
      assert.equal((await owner.call(path(calendar.id), 'PUT', { ...roles, revision: 1 })).status, 409);
      assert.equal((await search('', '수어')).length, 1);
      await owner.ok(path(door.id), 'PUT', { ...ad, revision: 1 });
      await owner.ok(path(garden.id), 'PUT', { ...ad, revision: 1, roleIds: [] });
      await owner.ok(endpoint, 'PUT', { ...rename, revision: 3 });
      assert.deepEqual((await search(sound.id)).map(p => p.id), [door.id]);
      await owner.ok(path(door.id), 'PUT', { ...ad, revision: 2, published: false });
      assert.deepEqual(await search(sound.id), []);
      await owner.ok(path(calendar.id), 'PUT', { ...ad, revision: 1, roleIds: three });
      for (const id of three) assert.deepEqual((await search(id)).map(p => p.id), [calendar.id]);
    });
    await t.test('지원별 대화는 지원자와 현재 모집자만 읽고 답한다. 지원자가 탈퇴하면 함께 지운다', async () => {
      const applicant = new Client(base);
      await applicant.login('bob');
      const endpoint = '/me/projects';
      const studio = await owner.ok<StudioView>('/me/studios', 'POST', { name: '연필 작업실', requestId: randomUUID() });
      const team = await owner.ok<ProjectSummary>(endpoint, 'POST', { owner: 'studio', studioId: studio.id,
        kind: 'tool', name: '지도 그리기', requestId: randomUUID(), external: { allowed: true, mode: 'approval' } });
      const path = endpoint + '/' + team.id;
      const publicPath = '/projects/' + team.id + '/recruit';
      const page = { published: true, content: '지도를 그릴 분', revision: 0 };
      await owner.ok(path + '/recruit', 'PUT', page);
      const ad = await guest.ok(publicPath);
      await applicant.ok(path + '/applications', 'POST', { message: '첫 지원', revision: 1 });
      await alice.ok(path + '/applications', 'POST', { message: '다른 지원', revision: 1 });
      const sent = (await applicant.ok<MyProjects>(endpoint)).sentApplications;
      assert.equal(sent.length, 1);
      const id = sent[0]!.id;
      assert.equal((await applicant.ok(path + '/access/recruit')).applicationId, id);
      const thread = path + '/applications/' + id;
      const post = thread + '/replies';
      const answer = { message: '푸른 열쇠를 그릴까요?', requestId: randomUUID() };
      assert.equal((await guest.call(thread)).status, 401);
      assert.equal((await alice.call(thread)).status, 404);
      assert.equal((await alice.call(post, 'POST', answer)).status, 404);
      assert.equal((await owner.call(endpoint + '/' + randomUUID() + '/applications/' + id)).status, 404);
      for (const body of [{ side: 'manager' }, { message: '  ' }, { message: '가'.repeat(501) }])
        assert.equal((await applicant.call(post, 'POST', { ...answer, ...body })).status, 400);
      const first = await Promise.all([owner.ok(post, 'POST', answer), owner.ok(post, 'POST', answer)]);
      assert.deepEqual(first, [{ position: 1 }, { position: 1 }]);
      assert.equal((await owner.call(post, 'POST', { ...answer, message: '다른 답장' })).status, 409);
      await applicant.ok(post, 'POST', { message: '좋아요!', requestId: randomUUID() });
      const view = await applicant.ok<ApplicationDiscussion>(thread);
      assert.equal(view.side, 'applicant');
      assert.deepEqual(view.replies.map(r => [r.side, r.message]), [['manager', answer.message], ['applicant', '좋아요!']]);
      assert.equal((await owner.ok<ApplicationDiscussion>(thread)).side, 'manager');
      assert.equal((await owner.ok<ProjectDetail>(path)).participantCount, 0);
      assert.equal((await applicant.call(path)).status, 404);
      assert.equal((await applicant.call(path + '/join', 'POST', { via: 'recruit' })).status, 403);
      assert.deepEqual(await guest.ok(publicPath), ad);
      for (const section of ['recruit', 'intro'])
        assert.deepEqual(await guest.ok('/projects?' + new URLSearchParams({ q: '푸른 열쇠', section })), []);
      const member = (await alice.ok<UserView>('/me')).id;
      await db.pool.query("INSERT INTO studio_members(studio_id,user_id,role) VALUES($1,$2,'member')", [studio.id, member]);
      await alice.ok(path + '/join', 'POST', {});
      assert.equal((await alice.call(thread)).status, 404);
      assert.equal((await alice.call(post, 'POST', answer)).status, 404);
      for (const role of ['admin', 'member']) {
        await db.pool.query('UPDATE studio_members SET role=$3 WHERE studio_id=$1 AND user_id=$2', [studio.id, member, role]);
        assert.equal((await alice.call(thread)).status, role === 'admin' ? 200 : 404);
      }
      assert.equal((await alice.call(post, 'POST', answer)).status, 404);
      await db.pool.query('DELETE FROM studio_members WHERE studio_id=$1 AND user_id=$2', [studio.id, member]);
      await owner.ok(path + '/recruit', 'PUT', { ...page, published: false, revision: 1 });
      assert.equal((await guest.call(publicPath)).status, 404);
      for (let i = 0; i < 29; i++) await owner.ok(post, 'POST', { message: '답장 ' + i, requestId: randomUUID() });
      const latest = await applicant.ok<ApplicationDiscussion>(thread);
      assert.equal(latest.recruiting, false);
      assert.equal(latest.replies.length, 30);
      assert.equal(latest.replies[0]?.position, 2);
      assert.deepEqual((await applicant.ok<ApplicationDiscussion>(thread + '?before=2')).replies, [view.replies[0]]);
      assert.equal((await applicant.call(thread + '?before=-1')).status, 400);
      assert.equal((await withdraw(applicant)).result.status, 200);
      assert.equal((await owner.call(thread)).status, 404);
      assert.equal((await db.pool.query('SELECT 1 FROM application_replies WHERE application_id=$1', [id])).rowCount, 0);
      assert.equal((await owner.ok<ProjectDetail>(path)).applications?.length, 1);
    });
    await t.test('승인제는 지원이나 대화와 별도로 본인 신청과 현재 스튜디오 관리자의 승인을 모두 요구한다', async () => {
      const outsider = new Client(base);
      const person = await outsider.login('bob');
      const admin = (await owner.ok<UserView>('/me')).id;
      const insider = (await alice.ok<UserView>('/me')).id;
      const studio = await owner.ok<StudioView>('/me/studios', 'POST', { name: '보름달 팀', requestId: randomUUID() });
      const create = (name: string, external: 'approval' | 'invite' | 'free' | null) =>
        owner.ok<ProjectSummary>('/me/projects', 'POST', { name, kind: 'game', owner: 'studio',
          studioId: studio.id, requestId: randomUUID(), memberMode: 'approval',
          external: external ? { allowed: true, mode: external } : { allowed: false } });
      const a = await create('밤 기차', 'approval');
      const b = await create('낮 기차', 'approval');
      const path = '/me/projects/' + a.id;
      const requests = path + '/join-requests';
      const publish = { content: '승객 그리기', published: true, revision: 0 };
      await owner.ok(path + '/recruit', 'PUT', publish);
      const via = { via: 'recruit' };
      for (const mode of [null, 'invite', 'free'] as const) {
        const other = '/me/projects/' + (await create('다른 조건', mode)).id;
        await owner.ok(other + '/recruit', 'PUT', publish);
        assert.equal((await outsider.call(other + '/join-requests', 'POST', via)).status, 403);
      }
      assert.equal((await guest.call(requests, 'POST', via)).status, 401);
      assert.equal((await outsider.call(requests, 'POST', { ...via, userId: admin })).status, 400);
      assert.equal((await outsider.call(requests, 'POST', {})).status, 404);
      assert.equal((await outsider.call(requests, 'POST', { via: 'intro' })).status, 404);
      await outsider.ok(path + '/applications', 'POST', { message: '참여하고 싶습니다.', revision: 1 });
      const applicationId = (await outsider.ok<MyProjects>('/me/projects')).sentApplications[0]!.id;
      const thread = path + '/applications/' + applicationId;
      await owner.ok(thread + '/replies', 'POST', { message: '함께해요.', requestId: randomUUID() });
      const initial = await outsider.ok<ApplicationDiscussion>(thread);
      assert.equal('applicantId' in initial, false);
      assert.equal(initial.participation?.state, 'available');
      assert.deepEqual((await owner.ok<ProjectDetail>(path)).pendingRequests, []);
      assert.equal((await alice.call(requests, 'POST', { applicationId })).status, 404);
      const send = () => outsider.ok<{ id: string }>(requests, 'POST', { applicationId });
      const action = (id: string, choice = 'approve') => requests + '/' + id + '/' + choice;
      const first = await send();
      assert.equal((await outsider.call(requests, 'POST', via)).status, 409);
      assert.equal((await outsider.call(path)).status, 404);
      assert.equal((await outsider.call(path + '/join', 'POST', via)).status, 403);
      assert.equal((await outsider.ok<MyProjects>('/me/projects')).joinRequests[0]?.id, first.id);
      assert.equal((await owner.ok<ApplicationDiscussion>(thread)).participation?.state, 'pending');
      const manager = await owner.ok<ProjectDetail>(path);
      assert.equal(manager.pendingRequests?.length, 1);
      assert.equal(manager.pendingRequests?.[0]?.applicationId, applicationId);
      assert.equal(manager.participantCount, 0);
      assert.equal((await owner.call(action(first.id).replace(a.id, b.id), 'POST', {})).status, 404);
      assert.equal((await outsider.call(action(first.id), 'POST', {})).status, 404);
      assert.equal((await alice.call(action(first.id, 'cancel'), 'POST', {})).status, 404);
      await outsider.ok(action(first.id, 'cancel'), 'POST', {});
      const second = await send();
      assert.equal((await owner.call(action(first.id), 'POST', {})).status, 404);
      await owner.ok(action(second.id, 'decline'), 'POST', {});
      assert.equal((await outsider.ok<ApplicationDiscussion>(thread)).participation?.state, 'declined');
      assert.equal((await outsider.call(path)).status, 404);
      const third = await send();
      await db.pool.query("UPDATE projects SET external_mode='invite' WHERE id=$1", [a.id]);
      await db.pool.query("UPDATE projects SET external_mode='approval' WHERE id=$1", [a.id]);
      assert.equal((await owner.call(action(third.id), 'POST', {})).status, 404);
      const final = await send();
      await db.pool.query("INSERT INTO studio_members(studio_id,user_id,role) VALUES($1,$2,'member')", [studio.id, insider]);
      const internal = await alice.ok<{ id: string }>(requests, 'POST', {});
      assert.equal((await alice.ok<ProjectDetail>(path)).pendingRequests, undefined);
      assert.equal((await alice.call(action(final.id), 'POST', {})).status, 404);
      await db.pool.query("UPDATE studio_members SET role='member' WHERE user_id=$1 AND studio_id=$2", [admin, studio.id]);
      assert.equal((await owner.call(action(final.id), 'POST', {})).status, 404);
      await db.pool.query("UPDATE studio_members SET role='admin' WHERE user_id=$1 AND studio_id=$2", [admin, studio.id]);
      const attempts = await Promise.all([owner.call(action(final.id), 'POST', {}), owner.call(action(final.id), 'POST', {})]);
      assert.deepEqual(attempts.map(r => r.status).sort(), [200, 404]);
      const joined = await outsider.ok<ProjectDetail>(path);
      assert.equal(joined.participant, true);
      assert.equal(joined.member, false);
      assert.equal(joined.canManage, false);
      assert.equal(joined.participantCount, 1);
      assert.equal(joined.pages, undefined);
      assert.equal((await outsider.ok<ApplicationDiscussion>(thread)).participation?.state, 'joined');
      assert.deepEqual((await outsider.ok<MyStudios>('/me/studios')).studios, []);
      assert.equal((await outsider.call('/me/projects/' + b.id)).status, 404);
      assert.equal((await outsider.call(requests, 'POST', via)).status, 403);
      await owner.ok(action(internal.id), 'POST', {});
      assert.equal((await alice.ok<ProjectDetail>(path)).participant, true);
      assert.equal((await owner.ok<ProjectDetail>(path)).participantCount, 2);
      await db.pool.query('DELETE FROM studio_members WHERE studio_id=$1 AND user_id=$2', [studio.id, insider]);
      const otherPath = '/me/projects/' + b.id;
      await owner.ok(otherPath + '/recruit', 'PUT', publish);
      const pending = await outsider.ok<{ id: string }>(otherPath + '/join-requests', 'POST', via);
      assert.equal((await withdraw(outsider)).result.status, 200);
      assert.equal((await owner.call(otherPath + '/join-requests/' + pending.id + '/approve', 'POST', {})).status, 404);
      assert.equal((await db.pool.query('SELECT 1 FROM project_join_requests WHERE user_id=$1', [person.id])).rowCount, 0);
    });
    await t.test('내 활동은 현재 참여 중인 프로젝트의 담당 작업만 연결하고 작업마다 대화와 권한을 따로 확인한다', async () => {
      const other = new Client(base);
      const person = await other.login('bob');
      const studio = await owner.ok<StudioView>('/me/studios', 'POST', { name: '그림 도구 팀', requestId: randomUUID() });
      const basePath = '/me/projects';
      const mine = () => other.ok<MyActivity>(basePath + '/activity');
      const create = (name: string) => owner.ok<ProjectSummary>(basePath, 'POST', {
        owner: 'studio', studioId: studio.id, kind: 'tool', requestId: randomUUID(), name,
        external: { allowed: true, mode: 'free' },
      });
      const a = await create('공연 예매'), b = await create('일정 조율');
      const first = basePath + '/' + a.id, second = basePath + '/' + b.id;
      const intro = { content: '주말에 만나요', published: true, revision: 0 };
      assert.equal((await guest.call(basePath + '/activity')).status, 401);
      assert.equal((await owner.ok<ProjectDetail>(first)).work, undefined);
      assert.equal((await owner.call(first + '/tasks', 'POST', {})).status, 404);
      for (const p of [first, second]) {
        await owner.ok(p + '/intro', 'PUT', intro);
        await owner.ok(p + '/join', 'POST', {});
        await other.ok(p + '/join', 'POST', { via: 'intro' });
      }
      const empty = await mine();
      assert.equal(empty.projects.length, 2);
      assert.deepEqual(empty.tasks, []);
      const member = async (path: string) =>
        (await other.ok<ProjectDetail>(path)).work!.members.find(x => x.self)!.id;
      const who = await member(first), also = await member(second);
      assert.notEqual(who, also);
      assert.notEqual(who, person.id);
      const task = { title: '날짜 선택 화면', description: '좌석이 남았는지 표시', requestId: randomUUID(), assigneeId: who };
      const post = (path: string, input: typeof task) => owner.ok<{ id: string }>(path + '/tasks', 'POST', input);
      assert.equal((await owner.call(second + '/tasks', 'POST', task)).status, 409);
      assert.equal((await owner.call(first + '/tasks', 'POST', { ...task, title: ' ' })).status, 400);
      const [one, retry] = await Promise.all([post(first, task), post(first, task)]);
      assert.equal(one.id, retry.id);
      assert.equal((await owner.call(first + '/tasks', 'POST', { ...task, title: '다른 일' })).status, 409);
      const two = await post(second, { ...task, requestId: randomUUID(), assigneeId: also });
      const own = (await owner.ok<ProjectDetail>(first)).work!.members.find(x => x.self)!.id;
      await post(first, { ...task, requestId: randomUUID(), assigneeId: own, title: '담당자가 다른 작업' });
      assert.deepEqual((await mine()).tasks.map(t => t.id).sort(), [one.id, two.id].sort());
      const url = first + '/tasks/' + one.id, url2 = second + '/tasks/' + two.id;
      const reply = { requestId: randomUUID(), message: '매진은 어떻게 표시할까요?' };
      assert.equal((await other.call(second + '/tasks/' + one.id)).status, 404);
      assert.equal((await other.call(second + '/tasks/' + one.id + '/replies', 'POST', reply)).status, 404);
      assert.equal((await owner.call(url, 'PUT', { state: 'done', revision: 0 })).status, 403);
      assert.equal((await other.call(url, 'PUT', { assigneeId: also, revision: 0 })).status, 409);
      await other.ok(url, 'PUT', { state: 'doing', revision: 0 });
      assert.equal((await other.call(url, 'PUT', { state: 'done', revision: 0 })).status, 409);
      for (let i = 0; i < 2; i++) await other.ok(url + '/replies', 'POST', reply);
      const opened = await owner.ok<TaskDiscussion>(url);
      assert.equal(opened.task.replyCount, 1);
      assert.equal(opened.task.state, 'doing');
      assert.equal(opened.replies[0]?.authorId, who);
      assert.deepEqual((await other.ok<TaskDiscussion>(url2)).replies, []);
      assert.ok(!JSON.stringify(await guest.ok('/projects/' + a.id + '/intro')).includes(task.title));
      assert.deepEqual(await guest.ok('/projects?section=intro&q=' + encodeURIComponent(reply.message)), []);
      await owner.ok(url + '/replies', 'POST', { requestId: randomUUID(), message: '회색으로 표시해 주세요.' });
      assert.equal((await other.ok<TaskDiscussion>(url + '?before=2')).replies.length, 1);
      await other.ok(url2, 'PUT', { state: 'done', revision: 0 });
      await db.pool.query('DELETE FROM project_participants WHERE id=$1', [who]);
      assert.equal((await other.call(url)).status, 404);
      assert.equal((await other.call(url + '/replies', 'POST', reply)).status, 404);
      assert.equal((await other.call(url, 'PUT', { state: 'done', revision: 1 })).status, 404);
      assert.deepEqual((await mine()).tasks.map(t => t.id), [two.id]);
      assert.equal((await other.ok<TaskDiscussion>(url2)).task.state, 'done');
      const vacated = await owner.ok<TaskDiscussion>(url);
      assert.equal(vacated.task.assigneeId, null);
      assert.equal(vacated.replies[0]?.authorId, null);
      await other.ok(first + '/join', 'POST', { via: 'intro' });
      assert.notEqual(await member(first), who);
      assert.equal((await mine()).tasks.length, 1);
      assert.equal((await owner.call(url, 'PUT', { assigneeId: own, revision: 1 })).status, 409);
      await owner.ok(url, 'PUT', { assigneeId: await member(first), revision: vacated.task.revision });
      assert.equal((await mine()).tasks.length, 2);
      await db.pool.query('DELETE FROM project_participants WHERE id=$1', [own]);
      assert.equal((await owner.call(url)).status, 404);
      assert.equal((await owner.ok<ProjectDetail>(first)).work, undefined);
      assert.equal((await withdraw(other)).result.status, 200);
      assert.equal((await owner.ok<TaskDiscussion>(url2)).task.assigneeId, null);
    });

    await t.test('구독 없이 공개 결과물에 의견을 보낸다. 개인 운영자나 현재 스튜디오 관리자만 읽는다', async () => {
      const maker = new Client(base);
      const author = await maker.login('bob');
      const member = await alice.ok<UserView>('/me');
      const team = await maker.ok<StudioView>('/me/studios', 'POST', { name: '달력 제작팀', requestId: randomUUID() });
      const create = (studio: boolean) => maker.ok<ProjectSummary>('/me/projects', 'POST', {
        name: '요일 찾기', kind: 'tool', requestId: randomUUID(),
        ...(studio ? { owner: 'studio', studioId: team.id, external: { allowed: true, mode: 'free' } } : { owner: 'personal' }),
      });
      const personal = await create(false), shared = await create(true);
      const project = '/me/projects/' + personal.id;
      const studio = '/me/projects/' + shared.id;
      const path = project + '/feedback', teamPath = studio + '/feedback';
      const intro = { content: '달력을 확인해 보세요.', published: true, revision: 0 };
      const externalLink = { url: 'https://calendar.example.test/month?mode=pick', published: true };
      const post = { requestId: randomUUID(), revision: 1, gameId: null, message: '  음력 날짜도 궁금해요.  ' };
      assert.equal((await alice.call(path, 'POST', post)).status, 404);
      await maker.ok(project + '/intro', 'PUT', intro);
      assert.equal((await alice.call(path, 'POST', post)).status, 409);
      await maker.ok(project + '/intro', 'PUT', { ...intro, revision: 1, externalLink });
      await maker.ok(studio + '/intro', 'PUT', { ...intro, externalLink });
      const personalPost = { ...post, revision: 2 };
      assert.equal((await guest.call(path, 'POST', personalPost)).status, 401);
      assert.equal((await guest.call(path)).status, 401);
      for (const extra of [{ published: true }, { userId: author.id }, { recipient: member.id },
        { message: '  ' }, { message: '가'.repeat(501) }]) {
        assert.equal((await alice.call(path, 'POST', { ...personalPost, ...extra })).status, 400);
      }
      assert.equal((await alice.call(path, 'POST', post)).status, 409);
      assert.equal((await alice.call(path, 'POST', { ...personalPost, gameId: randomUUID() })).status, 409);
      await Promise.all([1, 2].map(() => alice.ok(path, 'POST', personalPost)));
      assert.equal((await alice.call(path, 'POST', { ...personalPost, message: '수정' })).status, 409);
      assert.equal((await alice.call(teamPath, 'POST', post)).status, 409);
      assert.equal((await alice.call(path)).status, 404);
      assert.equal((await owner.call(path)).status, 404);
      const inbox = await maker.ok<FeedbackInbox>(path);
      assert.equal(inbox.items.length, 1);
      assert.deepEqual(Object.keys(inbox.items[0]!).sort(), ['createdAt', 'id', 'message', 'result']);
      assert.equal(inbox.items[0]?.result, 'calendar.example.test');
      assert.equal(inbox.items[0]?.message, post.message.trim());
      assert.equal((await maker.ok<ProjectDetail>(project)).feedbackCount, 1);
      assert.equal((await maker.ok<FeedbackInbox>(teamPath)).items.length, 0);
      assert.equal(JSON.stringify(await guest.ok('/projects/' + personal.id + '/intro')).includes('음력'), false);
      assert.deepEqual(await guest.ok('/projects?section=intro&q=' + encodeURIComponent('음력')), []);
      await maker.ok(project + '/intro', 'PUT', { ...intro, revision: 2, externalLink: { ...externalLink, published: false } });
      assert.equal((await alice.call(path, 'POST', { ...post, revision: 3, requestId: randomUUID() })).status, 409);
      for (let i = 0; i < 21; i++) {
        await alice.ok(teamPath, 'POST', { ...post, requestId: randomUUID(), message: '날짜 ' + i });
      }
      const page = await maker.ok<FeedbackInbox>(teamPath);
      assert.equal(page.items.length, 20);
      assert.equal(page.items[0]?.message, '날짜 20');
      const last = await maker.ok<FeedbackInbox>(teamPath + '?before=' + page.next);
      assert.deepEqual(last.items.map(item => item.message), ['날짜 0']);
      assert.equal(last.next, null);
      await owner.ok(studio + '/join', 'POST', { via: 'intro' });
      assert.equal((await owner.call(teamPath)).status, 404);
      assert.equal((await owner.ok<ProjectDetail>(studio)).feedbackCount, undefined);
      await db.pool.query("INSERT INTO studio_members(studio_id,user_id,role) VALUES($1,$2,'member')", [team.id, member.id]);
      assert.equal((await alice.call(teamPath)).status, 404);
      await db.pool.query("UPDATE studio_members SET role='member' WHERE studio_id=$1 AND user_id=$2", [team.id, author.id]);
      assert.equal((await maker.call(teamPath + '?before=' + page.next)).status, 404);
      await db.pool.query("UPDATE studio_members SET role='admin' WHERE studio_id=$1 AND user_id=$2", [team.id, author.id]);
      await db.pool.query("DELETE FROM studio_members WHERE studio_id=$1 AND user_id=$2", [team.id, member.id]);
      const preview = await maker.ok<WithdrawalPreview>('/me/withdrawal');
      assert.equal((await withdraw(maker, { ...preview })).result.status, 200);
      const stale = await alice.call(teamPath, 'POST', { ...post, requestId: randomUUID() });
      assert.equal(stale.data.code, 'FEEDBACK_CLOSED');
      assert.equal((await owner.call(teamPath)).status, 404);
      assert.equal((await db.pool.query('SELECT 1 FROM project_feedback WHERE project_id=$1', [shared.id])).rowCount, 21);
      assert.equal((await db.pool.query('SELECT 1 FROM project_feedback WHERE project_id=$1', [personal.id])).rowCount, 0);
    });

    await t.test('구독은 프로젝트별로 선택하고 게임 중지와 해제 때 목록과 예전 주소의 공개 범위를 다시 확인한다', async () => {
      const reader = new Client(base);
      const me = await reader.login('bob');
      const create = async (name: string, kind: string) => {
        const p = await owner.ok<ProjectSummary>('/me/projects', 'POST', { owner: 'personal', name, kind, requestId: randomUUID() });
        return '/me/projects/' + p.id;
      };
      const puzzle = await create('달의 수수께끼', 'game'), calendar = await create('주말 달력', 'web');
      const tool = await create('이름 변경 도구', 'tool');
      const subscribe = (path: string, subscribed = true) => reader.ok(path + '/subscription', 'PUT', { subscribed });
      const feed = '/me/projects/news';
      const read = (suffix = '') => reader.ok<NewsFeed>(feed + suffix);
      const intro = { content: '소개만 공개', published: true, revision: 0 };
      assert.equal((await reader.call(puzzle + '/subscription', 'PUT', { subscribed: true })).status, 404);
      for (const path of [puzzle, calendar, tool]) await owner.ok(path + '/intro', 'PUT', intro);
      assert.equal((await guest.call(puzzle + '/subscription', 'PUT', { subscribed: true })).status, 401);
      assert.equal((await guest.call(feed)).status, 401);
      assert.deepEqual((await read()).projects, []);
      await subscribe(puzzle); await subscribe(puzzle); await subscribe(calendar);
      assert.equal((await read()).projects.length, 2);
      assert.equal((await reader.ok(puzzle + '/access/intro')).participant, false);
      assert.equal((await reader.call(puzzle + '/news')).status, 404);
      const post = { title: '방 번호 입력 안내', content: '숫자 네 자리를 입력하세요.', requestId: randomUUID() };
      assert.equal((await reader.call(puzzle + '/news', 'POST', post)).status, 404);
      const add = (path: string, input: typeof post) => owner.ok<{ id: string }>(path + '/news', 'POST', input);
      const first = await add(puzzle, post);
      assert.deepEqual(await add(puzzle, post), first);
      assert.equal((await owner.call(puzzle + '/news', 'POST', { ...post, title: '다른 글' })).status, 409);
      const news = (path: string, title: string) => add(path, { title, content: title + ' 본문', requestId: randomUUID() });
      const second = await news(puzzle, '회의 방식');
      const third = await news(calendar, '공휴일 안내');
      const other = await news(tool, '파일 이름');
      assert.equal((await reader.call(feed + '/' + other.id)).status, 404);
      assert.deepEqual((await read()).items.map(n => n.id), [third.id, second.id, first.id]);
      assert.equal((await read('/' + first.id)).items[0]?.content, post.content);
      assert.equal((await alice.call(feed + '/' + first.id)).status, 404);
      assert.equal((await owner.ok<NewsFeed>(feed)).items.length, 0);
      const app = await game(owner, '달의 수수께끼 게임', true, '밤의 작업실');
      await owner.ok(puzzle + '/game', 'PUT', { gameId: app.id, revision: 0 });
      const moderate = async (status: string) => owner.ok('/operator/apps/' + app.id + '/availability', 'PUT',
        { status, reason: '운영자 전용 사유', revision: await revision(app.id) });
      await moderate('stopped');
      const restricted = await read();
      assert.deepEqual(restricted.items.map(n => n.id), [third.id]);
      assert.doesNotMatch(JSON.stringify(restricted), /달의 수수께끼|회의 방식|방 번호|운영자 전용|중지/);
      for (const item of [first, second]) assert.equal((await reader.call(feed + '/' + item.id)).status, 404);
      assert.equal((await owner.ok<ManagedNews>(puzzle + '/news')).deliverable, false);
      assert.equal((await owner.call(puzzle + '/news', 'POST', { ...post, requestId: randomUUID() })).status, 409);
      const hide = { published: false, revision: 0 };
      await owner.ok(puzzle + '/news/' + second.id, 'PUT', hide);
      assert.equal((await owner.call(puzzle + '/news/' + second.id, 'PUT', hide)).status, 409);
      assert.equal((await owner.call(calendar + '/news/' + first.id, 'PUT', hide)).status, 409);
      await moderate('allowed');
      assert.deepEqual((await read()).items.map(n => n.id), [third.id, first.id]);
      assert.equal((await reader.call(feed + '/' + second.id)).status, 404);
      await moderate('stopped');
      await owner.ok(puzzle + '/game', 'PUT', { gameId: null, revision: 1 });
      assert.equal((await reader.call(feed + '/' + first.id)).status, 404);
      assert.deepEqual((await read()).items.map(n => n.id), [third.id]);
      await subscribe(puzzle, false);
      await moderate('allowed');
      assert.deepEqual((await read()).items.map(n => n.id), [third.id]);
      await subscribe(puzzle);
      assert.equal((await read('/' + first.id)).items[0]?.title, post.title);
      await subscribe(puzzle, false);
      await owner.ok(calendar + '/intro', 'PUT', { ...intro, published: false, revision: 1 });
      assert.deepEqual((await read()).items, []);
      assert.equal((await reader.call(feed + '/' + third.id)).status, 404);
      await owner.ok(calendar + '/intro', 'PUT', { ...intro, revision: 2 });
      for (let i = 1; i <= 20; i++) await news(calendar, '달력 ' + i);
      const current = await read();
      assert.equal(current.items.length, 20);
      assert.deepEqual((await read('?before=' + current.next)).items.map(n => n.id), [third.id]);
      assert.equal((await withdraw(reader)).result.status, 200);
      assert.equal((await db.pool.query('SELECT 1 FROM project_subscriptions WHERE user_id=$1', [me.id])).rowCount, 0);
    });

    await t.test('결과물 공개, 본인 기여 선택, 링크 공유를 구분하고 같은 주소에서도 현재 조건을 다시 확인한다', async () => {
      const member = new Client(base);
      const person = await member.login('bob');
      const studio = await owner.ok<StudioView>('/me/studios', 'POST', { name: '일정 제작소', requestId: randomUUID() });
      const team = await owner.ok<ProjectSummary>('/me/projects', 'POST', { owner: 'studio', studioId: studio.id,
        kind: 'web', name: '달력 연구', requestId: randomUUID(), external: { allowed: true, mode: 'free' } });
      const path = '/me/projects/' + team.id;
      const result = { requestId: randomUUID(), title: '날짜 선택 화면', description: '별표로 겹치는 날 찾기', url: 'https://calendar.example.test/' };
      const create = (input: typeof result) => owner.ok<{ id: string }>(path + '/outputs', 'POST', input);
      const first = await create(result);
      assert.deepEqual(await create(result), first);
      assert.equal((await owner.call(path + '/outputs', 'POST', { ...result, url: 'file:///example' })).status, 400);
      const second = await create({ ...result, requestId: randomUUID(), title: '반복 일정' });
      const a = path + '/outputs/' + first.id, b = path + '/outputs/' + second.id;
      const publish = { published: true, revision: 0 };
      assert.equal((await owner.call(a, 'PUT', publish)).status, 409);
      const intro = { ...publish, content: '모두 가능한 날짜를 찾아요.' };
      await owner.ok(path + '/intro', 'PUT', intro);
      const publicPage = () => guest.ok<ProjectPublication>('/projects/' + team.id + '/intro');
      assert.deepEqual((await publicPage()).outputs, []);
      const my = '/me/portfolio', mine = () => member.ok<MyPortfolio>(my);
      const record = { requestId: randomUUID(), taskId: null, work: '날짜 선택 화면을 설계했습니다.' };
      assert.equal((await member.call(a + '/contributions', 'POST', record)).status, 404);
      assert.equal((await owner.call(a + '/contributions', 'POST', record)).status, 403);
      await member.ok(path + '/join', 'POST', { via: 'intro' });
      assert.equal((await member.call(a, 'PUT', publish)).status, 403);
      const who = (await member.ok<ProjectDetail>(path)).work!.members.find(m => m.self)!.id;
      const task = await member.ok<{ id: string }>(path + '/tasks', 'POST',
        { title: '팀 내부 제목', description: '작업 메모', requestId: randomUUID(), assigneeId: who });
      const data = { ...record, taskId: task.id };
      assert.equal((await member.call(a + '/contributions', 'POST', data)).status, 409);
      await member.ok(path + '/tasks/' + task.id, 'PUT', { state: 'done', revision: 0 });
      assert.equal((await mine()).contributions.length, 0);
      const saved = await member.ok<{ id: string }>(a + '/contributions', 'POST', data);
      assert.deepEqual(await member.ok(a + '/contributions', 'POST', data), saved);
      assert.equal((await member.call(a + '/contributions', 'POST', { ...data, work: '다른 일' })).status, 409);
      assert.equal((await member.call(a + '/contributions', 'POST', { ...record, userId: person.id })).status, 400);
      const hidden = await member.ok<{ id: string }>(b + '/contributions', 'POST',
        { ...record, requestId: randomUUID(), work: '공개 전 기능 설계' });
      const change = (id: string) => my + '/contributions/' + id;
      const select = { selected: true, revision: 0 };
      assert.equal((await member.call(change(saved.id), 'PUT', select)).status, 409);
      await owner.ok(a, 'PUT', publish);
      assert.deepEqual((await publicPage()).outputs, [{ id: first.id, title: result.title, description: result.description, url: result.url }]);
      const feedback = { gameId: null, outputId: first.id, message: '제작자만 읽을 의견', requestId: randomUUID(), revision: 1 };
      await alice.ok(path + '/feedback', 'POST', feedback);
      assert.equal((await owner.ok<FeedbackInbox>(path + '/feedback')).items[0]?.result, result.title);
      assert.equal((await alice.call(path + '/feedback', 'POST', { ...feedback, outputId: second.id })).status, 409);
      assert.equal((await member.call(change(hidden.id), 'PUT', select)).status, 409);
      assert.equal((await owner.call(change(saved.id), 'PUT', select)).status, 404);
      const profile = '/members/' + (await mine()).memberId;
      assert.equal((await guest.call(profile)).status, 401);
      assert.deepEqual((await alice.ok<PortfolioView>(profile)).items, []);
      await member.ok(change(saved.id), 'PUT', select);
      assert.equal((await mine()).shareId, null);
      assert.equal((await guest.call('/portfolios/' + (await mine()).memberId)).status, 404);
      const sharing = (enabled: boolean, revision: number) => member.ok<{ shareId: string | null }>(my + '/sharing', 'PUT', { enabled, revision });
      const link = '/portfolios/' + (await sharing(true, 0)).shareId;
      const visitor = () => guest.ok<PortfolioView>(link);
      const view = await visitor();
      assert.deepEqual(view, await alice.ok<PortfolioView>(profile));
      const secondTeam = await owner.ok<ProjectSummary>('/me/projects', 'POST',
        { owner: 'personal', name: '동료를 찾는 팀', kind: 'web', requestId: randomUUID() });
      const candidates = async () => (await owner.ok<Candidates>('/me/projects/' + secondTeam.id + '/candidates')).items;
      const preference = { work: '화면 설계', enabled: true, revision: 0 };
      assert.deepEqual(await candidates(), []);
      await member.ok('/me/collaboration', 'PUT', preference);
      const people = await candidates();
      assert.equal(people[0]?.memberId, (await mine()).memberId);
      assert.deepEqual(await visitor(), view);
      assert.deepEqual(view.items, [{ projectId: team.id, projectName: team.name, kind: 'web', studioName: studio.name,
        outputId: first.id, output: result.title, work: record.work }]);
      assert.doesNotMatch(JSON.stringify(view), /userId|taskId|팀 내부|작업 메모|공개 전|반복 일정/);
      await owner.ok(a, 'PUT', { published: false, revision: 1 });
      assert.equal((await alice.call(path + '/feedback', 'POST', { ...feedback, requestId: randomUUID() })).status, 409);
      assert.deepEqual((await visitor()).items, []);
      assert.deepEqual((await alice.ok<PortfolioView>(profile)).items, []);
      assert.equal((await mine()).contributions.length, 2);
      await member.ok(change(saved.id), 'PUT', { selected: false, revision: 1 });
      assert.deepEqual(await candidates(), people);
      await owner.ok(a, 'PUT', { published: true, revision: 2 });
      assert.deepEqual((await visitor()).items, []);
      assert.equal((await member.call(change(saved.id), 'PUT', select)).status, 409);
      await member.ok(change(saved.id), 'PUT', { selected: true, revision: 2 });
      await member.ok('/me/collaboration', 'PUT', { ...preference, revision: 1, enabled: false });
      assert.deepEqual(await candidates(), []);
      assert.deepEqual(await visitor(), view);
      await owner.ok(path + '/intro', 'PUT', { ...intro, published: false, revision: 1 });
      assert.deepEqual((await visitor()).items, []);
      await owner.ok(path + '/intro', 'PUT', { ...intro, revision: 2 });
      assert.deepEqual(await visitor(), view);
      await sharing(false, 1);
      assert.equal((await guest.call(link)).status, 404);
      assert.equal((await member.call(my + '/sharing', 'PUT', { enabled: true, revision: 0 })).status, 409);
      const next = '/portfolios/' + (await sharing(true, 2)).shareId;
      assert.notEqual(next, link);
      assert.equal((await guest.call(link)).status, 404);
      const tool = await member.ok<ProjectSummary>('/me/projects', 'POST',
        { owner: 'personal', name: '미리 보기', kind: 'tool', requestId: randomUUID() });
      const solo = '/me/projects/' + tool.id;
      await member.ok(solo + '/intro', 'PUT', intro);
      const item = await member.ok<{ id: string }>(solo + '/outputs', 'POST', { ...result, title: '이름 변경', url: null });
      const output = solo + '/outputs/' + item.id;
      assert.equal((await member.call(output + '/contributions', 'POST', { ...data, requestId: randomUUID() })).status, 409);
      const credit = await member.ok<{ id: string }>(output + '/contributions', 'POST',
        { ...record, requestId: randomUUID(), work: '파일 이름 미리 보기' });
      await member.ok(output, 'PUT', publish);
      await member.ok(change(credit.id), 'PUT', select);
      assert.equal((await guest.ok<PortfolioView>(next)).items.length, 2);
      const preview = await member.ok<WithdrawalPreview>('/me/withdrawal');
      assert.equal((await withdraw(member, { ...preview })).result.status, 200);
      assert.equal((await guest.call(next)).status, 404);
      assert.equal((await alice.call(profile)).status, 404);
      assert.equal((await db.pool.query('SELECT 1 FROM project_contributions WHERE user_id=$1', [person.id])).rowCount, 0);
    });

    await t.test('협업 제안을 직접 허용한 사람만 찾고 지원·제안·승인을 각각 처리한다', async () => {
      const member = new Client(base);
      const person = await member.login('bob');
      const studio = await owner.ok<StudioView>('/me/studios', 'POST', { name: '소리 공방', requestId: randomUUID() });
      const create = (mode: 'approval' | 'invite' | null) => owner.ok<ProjectSummary>('/me/projects', 'POST',
        { owner: 'studio', studioId: studio.id, kind: 'game', requestId: randomUUID(), name: '퍼즐과 소리',
          external: mode ? { allowed: true, mode } : { allowed: false } });
      const project = await create('approval');
      const path = '/me/projects/' + project.id;
      const other = '/me/projects/' + (await create('invite')).id;
      const closed = '/me/projects/' + (await create(null)).id;
      const me = '/me/collaboration', activity = '/me/projects/activity';
      const find = async (where = path, q = '배경 음악') =>
        (await owner.ok<Candidates>(where + '/candidates?q=' + encodeURIComponent(q))).items;
      const work = '퍼즐 배경 음악 작곡';
      const save = (enabled: boolean, revision: number) => ({ enabled, work, revision });
      assert.equal((await member.ok<Collaboration>(me)).enabled, false);
      assert.equal((await guest.call(path + '/candidates')).status, 401);
      assert.equal((await alice.call(path + '/candidates')).status, 404);
      await member.ok(me, 'PUT', save(false, 0));
      assert.deepEqual(await find(), []);
      await member.ok(me, 'PUT', save(true, 1));
      assert.equal((await member.call(me, 'PUT', save(false, 1))).status, 409);
      const [first] = await find();
      assert.ok(first && first.work === work);
      assert.deepEqual(Object.keys(first).sort(), ['id', 'memberId', 'name', 'work']);
      assert.deepEqual(await find(closed), []);
      assert.deepEqual(await find(path, '%'), []);
      const message = '두 사람이 만날 때 연주할 음악을 함께 만들까요?';
      const post = (candidateId: string) => ({ candidateId, message, requestId: randomUUID() });
      const send = path + '/proposals';
      await member.ok(me, 'PUT', save(false, 2));
      assert.equal((await owner.call(send, 'POST', post(first.id))).status, 409);
      await member.ok(me, 'PUT', save(true, 3));
      const candidate = (await find())[0]!;
      assert.notEqual(first.id, candidate.id);
      assert.equal((await owner.call(send, 'POST', post(first.id))).status, 409);
      assert.equal((await owner.call(send, 'POST', post(candidate.memberId))).status, 409);
      const body = post(candidate.id);
      assert.equal((await alice.call(send, 'POST', body)).status, 404);
      const result = await owner.ok<{ id: string }>(send, 'POST', body);
      assert.deepEqual(await owner.ok(send, 'POST', body), result);
      assert.equal((await owner.call(send, 'POST', post(candidate.id))).status, 409);
      assert.deepEqual(await find(), []);
      const thread = send + '/' + result.id;
      const received = await member.ok<MyActivity>(activity);
      assert.equal(received.receivedProposals[0]?.message, message);
      assert.deepEqual(received.sentApplications, []);
      assert.deepEqual(received.projects, []);
      assert.equal((await member.call(path)).status, 404);
      assert.equal((await alice.call(thread)).status, 404);
      assert.equal((await alice.call(thread + '/replies', 'POST', { message, requestId: randomUUID() })).status, 404);
      assert.equal((await member.call(other + '/proposals/' + result.id)).status, 404);
      assert.equal((await member.call(path + '/applications/' + result.id)).status, 404);
      const invite = await owner.ok<{ id: string }>(other + '/proposals', 'POST', post(candidate.id));
      assert.equal((await member.call(other + '/join-requests', 'POST', { proposalId: invite.id })).status, 403);
      const solo = await owner.ok<ProjectSummary>('/me/projects', 'POST',
        { owner: 'personal', name: '악보 편집기', kind: 'tool', requestId: randomUUID() });
      const tool = '/me/projects/' + solo.id;
      const proposal = await owner.ok<{ id: string }>(tool + '/proposals', 'POST', post(candidate.id));
      await member.ok(me, 'PUT', save(false, 4));
      await owner.ok(path + '/recruit', 'PUT', { content: '작곡가를 찾습니다.', revision: 0, published: true });
      await member.ok(path + '/applications', 'POST', { revision: 1, message: '직접 지원합니다.' });
      const application = (await member.ok<MyActivity>(activity)).sentApplications[0]!;
      const reply = { requestId: randomUUID(), message: '먼저 한 곡을 만들어 볼게요.' };
      await member.ok(thread + '/replies', 'POST', reply);
      await member.ok(thread + '/replies', 'POST', reply);
      const view = await owner.ok<ApplicationDiscussion>(thread);
      assert.equal(view.replies.length, 1);
      assert.equal(view.lastFrom, 'recipient');
      assert.equal(view.participation?.state, 'available');
      assert.equal((await owner.ok<ApplicationDiscussion>(path + '/applications/' + application.id)).replyCount, 0);
      assert.equal((await member.ok<Collaboration>(me)).enabled, false);
      assert.equal((await owner.ok<ProjectDetail>(path)).pendingRequests?.length, 0);
      const source = { proposalId: result.id };
      assert.equal((await alice.call(path + '/join-requests', 'POST', source)).status, 404);
      const request = await member.ok<{ id: string }>(path + '/join-requests', 'POST', source);
      assert.equal((await owner.ok<ProjectDetail>(path)).pendingRequests?.[0]?.proposalId, result.id);
      assert.equal((await member.call(path)).status, 404);
      await owner.ok(path + '/join-requests/' + request.id + '/approve', 'POST', {});
      assert.equal((await member.ok<ProjectDetail>(path)).participant, true);
      assert.equal((await member.call(path + '/candidates')).status, 404);
      assert.equal((await member.ok<ApplicationDiscussion>(thread)).participation?.state, 'joined');
      const privateThread = tool + '/proposals/' + proposal.id;
      await member.ok(privateThread + '/replies', 'POST', { ...reply, requestId: randomUUID() });
      assert.equal((await member.call(tool)).status, 404);
      assert.equal((await alice.call(tool + '/join-requests', 'POST', { proposalId: proposal.id })).status, 404);
      const join = await member.ok<{ id: string }>(tool + '/join-requests', 'POST', { proposalId: proposal.id });
      await owner.ok(tool + '/join-requests/' + join.id + '/approve', 'POST', {});
      assert.equal((await member.ok<ProjectDetail>(tool)).work?.members.length, 2);
      assert.equal((await member.ok<ApplicationDiscussion>(privateThread)).participation?.state, 'joined');
      assert.equal((await withdraw(member, { ...await member.ok<WithdrawalPreview>('/me/withdrawal') })).result.status, 200);
      assert.equal((await owner.ok<ProjectDetail>(tool)).participantCount, 1);
      assert.equal((await owner.call(thread)).status, 404);
      assert.equal((await db.pool.query('SELECT 1 FROM project_proposals WHERE user_id=$1', [person.id])).rowCount, 0);
    });

    await t.test('개인 프로젝트는 대화 상대의 신청과 운영자 승인으로만 함께 작업하고 운영자가 탈퇴하면 접근이 끝난다', async () => {
      const maker = new Client(base);
      await maker.login('bob');
      const member = owner;
      const list = '/me/projects';
      const studios = await member.ok<MyStudios>('/me/studios');
      const create = (kind: 'game' | 'tool') => maker.ok<ProjectSummary>(list, 'POST',
        { owner: 'personal', name: '산책 지도', kind, requestId: randomUUID() });
      const project = await create('game');
      const path = list + '/' + project.id, other = list + '/' + (await create('tool')).id;
      const requests = path + '/join-requests';
      const publish = { content: '산책길을 그려 주세요.', published: true, revision: 0 };
      await maker.ok(path + '/recruit', 'PUT', publish);
      const apply = async (person: Client) => {
        await person.ok(path + '/applications', 'POST', { message: '길을 그리겠습니다.', revision: 1 });
        return (await person.ok<MyProjects>(list)).sentApplications.find(a => a.projectId === project.id)!.id;
      };
      const applicationId = await apply(member);
      const second = await apply(alice);
      const thread = path + '/applications/' + applicationId;
      await maker.ok(thread + '/replies', 'POST', { message: '함께해요.', requestId: randomUUID() });
      assert.equal((await member.ok<ApplicationDiscussion>(thread)).participation?.state, 'available');
      assert.equal((await member.call(path)).status, 404);
      for (const source of [{}, { via: 'recruit' }, { applicationId: second }])
        assert.equal((await member.call(requests, 'POST', source)).status, 404);
      assert.equal((await member.call(other + '/join-requests', 'POST', { applicationId })).status, 404);
      assert.equal((await member.call(path + '/join', 'POST', { via: 'recruit' })).status, 403);
      await maker.ok(path + '/recruit', 'PUT', { ...publish, published: false, revision: 1 });
      const send = () => member.ok<{ id: string }>(requests, 'POST', { applicationId });
      const decide = (id: string, action = 'approve') => requests + '/' + id + '/' + action;
      const first = await send();
      assert.equal((await member.call(requests, 'POST', { applicationId })).status, 409);
      assert.equal((await member.ok<MyProjects>(list)).joinRequests.find(r => r.id === first.id)?.studioName, null);
      assert.equal((await member.call(decide(first.id), 'POST', {})).status, 404);
      assert.equal((await alice.call(decide(first.id), 'POST', {})).status, 404);
      await member.ok(decide(first.id, 'cancel'), 'POST', {});
      assert.equal((await maker.call(decide(first.id), 'POST', {})).status, 404);
      await maker.ok(decide((await send()).id, 'decline'), 'POST', {});
      assert.equal((await member.ok<ApplicationDiscussion>(thread)).participation?.state, 'declined');
      const retry = await send();
      assert.equal((await maker.ok<ProjectDetail>(path)).pendingRequests?.[0]?.applicationId, applicationId);
      assert.equal((await member.call(path)).status, 404);
      await maker.ok(decide(retry.id), 'POST', {});
      assert.equal((await maker.call(decide(retry.id), 'POST', {})).status, 404);
      assert.equal((await member.ok<ApplicationDiscussion>(thread)).participation?.state, 'joined');
      const joined = await member.ok<ProjectDetail>(path);
      assert.equal(joined.participantCount, 2);
      assert.equal(joined.canManage, false);
      assert.equal(joined.pendingRequests, undefined);
      assert.equal(joined.pages, undefined);
      assert.deepEqual(await member.ok<MyStudios>('/me/studios'), studios);
      assert.equal((await member.call(path + '/intro', 'PUT', publish)).status, 403);
      assert.equal((await member.call(path + '/game', 'PUT', { gameId: randomUUID(), revision: 0 })).status, 403);
      const assigneeId = joined.work!.members.find(m => m.self)!.id;
      const task = await maker.ok<{ id: string }>(path + '/tasks', 'POST',
        { title: '나무 그리기', description: '산책길', assigneeId, requestId: randomUUID() });
      const url = path + '/tasks/' + task.id;
      await member.ok(url + '/replies', 'POST', { message: '소나무를 그렸습니다.', requestId: randomUUID() });
      assert.equal((await maker.ok<TaskDiscussion>(url)).task.replyCount, 1);
      const pending = await alice.ok<{ id: string }>(requests, 'POST', { applicationId: second });
      assert.equal((await alice.call(url)).status, 404);
      assert.equal((await member.call(decide(pending.id), 'POST', {})).status, 404);
      assert.equal((await withdraw(maker, { ...await maker.ok<WithdrawalPreview>('/me/withdrawal') })).result.status, 200);
      assert.equal((await member.call(url)).status, 404);
      assert.equal((await alice.ok<MyProjects>(list)).joinRequests.some(r => r.id === pending.id), false);
      for (const table of ['project_join_requests', 'project_participants'])
        assert.equal((await db.pool.query('SELECT 1 FROM ' + table + ' WHERE project_id=$1', [project.id])).rowCount, 0);
    });

    await t.test('공개 게임의 연결된 소개에서만 게임에 의견을 보내고 연결이 끊기면 예전 화면에서도 보낼 수 없다', async () => {
      const puzzle = await game(owner, '두 개의 열쇠', true, '밤의 작업실');
      const project = await owner.ok<ProjectSummary>('/me/projects', 'POST',
        { owner: 'personal', name: '열쇠 만들기', kind: 'game', requestId: randomUUID() });
      const url = '/me/projects/' + project.id;
      const getGame = () => guest.ok('/games/' + puzzle.id);
      const post = { requestId: randomUUID(), revision: 1, gameId: puzzle.id, message: '방 번호를 찾기 어려워요.' };
      await owner.ok(url + '/game', 'PUT', { gameId: puzzle.id, revision: 0 });
      assert.equal((await getGame()).projectId, undefined);
      assert.equal((await alice.call(url + '/feedback', 'POST', post)).status, 404);
      await owner.ok(url + '/intro', 'PUT', { content: '친구와 탈출하기', published: true, revision: 0 });
      assert.equal((await getGame()).projectId, project.id);
      await alice.ok(url + '/feedback', 'POST', post);
      assert.equal(JSON.stringify(await getGame()).includes(post.message), false);
      await owner.ok(url + '/game', 'PUT', { gameId: null, revision: 1 });
      assert.equal((await getGame()).projectId, undefined);
      assert.equal((await alice.call(url + '/feedback', 'POST', { ...post, requestId: randomUUID() })).status, 409);
      const items = (await owner.ok<FeedbackInbox>(url + '/feedback')).items;
      assert.equal(items.length, 1);
      assert.equal(items[0]?.result, '두 개의 열쇠');
    });

    await t.test('게임 프로젝트를 전환해도 개인 원작의 버전·주소·관리자는 바뀌지 않는다', async () => {
      const studio = await alice.ok<StudioView>('/me/studios','POST',{name:'별밤',requestId:randomUUID()});
      const project = await owner.ok<ProjectSummary>('/me/projects','POST',
        { owner:'personal', name:'달빛 작업실', kind:'game', requestId:randomUUID() });
      const original = await game(owner,'달빛의 길',true);
      const p='/me/projects/'+project.id, x=p+'/transfer', people='/me/studios/'+studio.id+'/people';
      const ask=()=>owner.ok<{id:string}>(x,'POST',{action:'request',studioId:studio.id,name:studio.name});
      const reply=(id:string,accept=true)=>({action:'transfer',id,accept});
      const before=await guest.ok('/games/'+original.id);
      const stale=await ask();
      await owner.ok(p+'/game','PUT',{gameId:original.id,revision:0});
      assert.equal((await alice.call(people,'POST',reply(stale.id))).status,409);
      await alice.ok(people,'POST',reply(stale.id,false));
      const games=()=>alice.ok<unknown[]>('/developer/apps');
      const previous=await games();
      await alice.ok(people,'POST',reply((await ask()).id));
      assert.deepEqual(await games(),previous);
      assert.deepEqual(await guest.ok('/games/'+original.id),before);
      const versions='/developer/apps/'+original.id+'/versions';
      assert.equal((await alice.call(versions)).status,403);
      assert.deepEqual((await owner.ok<{id:string}[]>(versions)).map(v=>v.id),[original.version]);
      assert.equal((await alice.ok<ProjectDetail>(p)).gameLink,undefined);
      assert.equal((await owner.ok<ProjectDetail>(p)).canManage,false);
      await alice.ok(people,'POST',{action:'end',revision:studio.revision,name:studio.name});
      assert.deepEqual(await guest.ok('/games/'+original.id),before);
    });

    await t.test('웹 서비스 주소는 공개를 선택한 소개에서만 보인다. 모집 글과 검색은 주소를 반환하지 않는다', async () => {
      const project = await owner.ok<ProjectSummary>('/me/projects', 'POST',
        { owner: 'personal', name: '여럿이 고르는 날짜', kind: 'web', requestId: randomUUID() });
      const manage = '/me/projects/' + project.id;
      const pub = '/projects/' + project.id;
      const intro = manage + '/intro';
      const page = { content: '모임 날짜를 맞춰 보세요.', published: true, revision: 0 };
      const save = (revision: number, url: string, published: boolean) =>
        ({ ...page, revision, externalLink: { url, published } });
      const address = 'https://dates.example.test/calendar?group=weekend#start';
      const search = (q: string) => guest.ok<ProjectSearchItem[]>('/projects?' + new URLSearchParams({ q }));
      assert.equal((await guest.call(intro, 'PUT', save(0, address, true))).status, 401);
      assert.equal((await alice.call(intro, 'PUT', save(0, address, true))).status, 404);
      for (const url of [' ', 'http://dates.example.test', 'javascript:void(0)', '//dates.example.test',
        'https:///dates.example.test', 'https://user@dates.example.test', 'https://a b.test', 'https://a\nb.test',
        'https://dates.example.test/' + '가'.repeat(501)])
        assert.equal((await owner.call(intro, 'PUT', save(0, url, true))).status, 400);
      assert.equal((await owner.call(manage + '/recruit', 'PUT', save(0, address, true))).status, 400);
      await owner.ok(manage + '/recruit', 'PUT', { ...page, content: '달력 그림 모집' });
      await owner.ok(intro, 'PUT', save(0, address, false));
      assert.equal((await owner.ok<ProjectDetail>(manage)).pages?.intro.externalLink?.url, address);
      assert.equal((await guest.ok(pub + '/intro')).externalUrl, null);
      assert.equal((await search('여럿이 고르는'))[0]?.hasExternalLink, false);
      await owner.ok(intro, 'PUT', save(1, address, true));
      assert.equal((await guest.ok(pub + '/intro')).externalUrl, address);
      assert.equal((await guest.ok(pub + '/recruit')).externalUrl, null);
      const results = await search('여럿이 고르는');
      assert.equal(results[0]?.hasExternalLink, true);
      assert.ok(!JSON.stringify(results).includes(address));
      assert.deepEqual(await search('dates.example.test'), []);
      assert.equal((await owner.call(intro, 'PUT', save(1, address, false))).status, 409);
      await owner.ok(intro, 'PUT', { ...page, published: false, revision: 2 });
      assert.equal((await guest.call(pub + '/intro')).status, 404);
      assert.deepEqual(await search('여럿이 고르는'), []);
      assert.equal((await guest.ok(pub + '/recruit')).linked, false);
      await owner.ok(intro, 'PUT', { ...page, revision: 3 });
      assert.equal((await guest.ok(pub + '/intro')).externalUrl, address);
      await owner.ok(intro, 'PUT', save(4, address, false));
      assert.equal((await guest.ok(pub + '/intro')).externalUrl, null);
      assert.equal((await search('여럿이 고르는'))[0]?.hasExternalLink, false);
      await owner.ok(intro, 'PUT', { ...page, revision: 5, externalLink: null });
      assert.equal((await owner.ok<ProjectDetail>(manage)).pages?.intro.externalLink, null);
    });
    await t.test('개인·스튜디오 운영, 참여, 두 공개 글과 지원은 프로젝트마다 독립적이다', async () => {
      const person = await alice.ok<UserView>('/me');
      const other = await owner.ok<UserView>('/me');
      const endpoint = '/me/projects';
      const input = { name: '  열쇠와 문  ', kind: 'game', owner: 'personal', requestId: randomUUID() };
      assert.equal((await guest.call(endpoint, 'POST', input)).status, 401);
      for (const extra of [{ ownerId: other.id }, { memberMode: 'automatic' }, { name: ' ' }, { name: '가'.repeat(61) }])
        assert.equal((await alice.call(endpoint, 'POST', { ...input, ...extra })).status, 400);
      const [p, retry] = await Promise.all([alice.ok<ProjectSummary>(endpoint, 'POST', input),
        alice.ok<ProjectSummary>(endpoint, 'POST', input)]);
      assert.equal(p.id, retry.id);
      assert.equal(p.studio, null);
      assert.equal(p.name, '열쇠와 문');
      assert.equal(p.participant, true);
      assert.equal((await alice.call(endpoint, 'POST', { ...input, name: '다른 일' })).status, 409);
      assert.equal((await alice.ok<MyStudios>('/me/studios')).studios.length, 0);
      const privatePath = endpoint + '/' + p.id;
      const pub = '/projects/' + p.id;
      assert.equal((await owner.call(privatePath)).status, 404);
      const publish = { content: '함께 그릴 분을 찾습니다.', published: true, revision: 0 };
      await alice.ok(privatePath + '/intro', 'PUT', { ...publish, published: false, content: '내부 메모' });
      await alice.ok(privatePath + '/recruit', 'PUT', publish);
      assert.equal((await guest.call(pub + '/intro')).status, 404);
      const ad = await guest.ok(pub + '/recruit');
      assert.equal(ad.linked, false);
      assert.equal(ad.content, publish.content);
      const apply = { message: '배경을 그리겠습니다.', revision: 1 };
      assert.equal((await guest.call(privatePath + '/applications', 'POST', apply)).status, 401);
      await owner.ok(privatePath + '/applications', 'POST', apply);
      assert.equal((await owner.call(privatePath + '/applications', 'POST', apply)).status, 409);
      assert.deepEqual(await guest.ok(pub + '/recruit'), ad);
      const own = await alice.ok<ProjectDetail>(privatePath);
      assert.equal(own.applications?.[0]?.message, apply.message);
      const thread = privatePath + '/applications/' + own.applications![0]!.id;
      await alice.ok(thread + '/replies', 'POST', { message: '어떤 배경을 그릴까요?', requestId: randomUUID() });
      assert.equal((await owner.ok<ApplicationDiscussion>(thread)).replyCount, 1);
      assert.equal(own.participantCount, 1);
      const search = async (q: string, section = 'intro') =>
        guest.ok<{id:string}[]>('/projects?' + new URLSearchParams({ q, section }));
      assert.deepEqual(await search('함께 그릴'), []);
      assert.equal((await search('함께 그릴', 'recruit'))[0]?.id, p.id);
      assert.deepEqual(await search('내부 메모'), []);
      assert.deepEqual(await search('배경을 그리겠습니다.', 'recruit'), []);
      assert.deepEqual(await search('배경을 그리겠습니다.'), []);
      assert.equal((await owner.call(privatePath)).status, 404);
      assert.equal((await owner.call(privatePath + '/join', 'POST', { via: 'recruit' })).status, 403);
      assert.equal((await alice.call(privatePath + '/intro', 'PUT', publish)).status, 409);
      await alice.ok(privatePath + '/intro', 'PUT', { ...publish, revision: 1, content: '두 사람이 푸는 퍼즐' });
      assert.equal((await guest.ok(pub + '/intro')).linked, true);
      await alice.ok(privatePath + '/recruit', 'PUT', { ...publish, revision: 1, published: false });
      assert.equal((await guest.ok(pub + '/intro')).linked, false);
      assert.equal((await guest.call(pub + '/recruit')).status, 404);
      assert.deepEqual(await search('함께 그릴', 'recruit'), []);
      assert.equal((await search('두 사람이'))[0]?.id, p.id);
      assert.equal((await owner.call(privatePath + '/applications', 'POST', apply)).status, 404);

      const studio = await alice.ok<StudioView>('/me/studios', 'POST', { name: '작업실', requestId: randomUUID() });
      const team = { ...input, requestId: randomUUID(), owner: 'studio', studioId: studio.id };
      assert.equal((await owner.call(endpoint, 'POST', team)).status, 403);
      for (const external of [{ allowed: true }, { allowed: true, mode: 'automatic' }, { allowed: false, mode: 'free' }])
        assert.equal((await alice.call(endpoint, 'POST', { ...team, external })).status, 400);
      const first = await alice.ok<ProjectSummary>(endpoint, 'POST', team);
      const site = await alice.ok<ProjectSummary>(endpoint, 'POST', {
        ...team, kind: 'web', name: '모임 달력', requestId: randomUUID(),
      });
      const website = { ...publish, content: '달력으로 가능한 날짜 찾기',
        externalLink: { url: 'https://CALENDAR.example.test', published: true } };
      await alice.ok(endpoint + '/' + site.id + '/intro', 'PUT', website);
      assert.equal(first.studio?.memberMode, 'free');
      assert.equal(first.studio?.externalMode, null);
      assert.equal(first.participantCount, 0);
      const teamPath = endpoint + '/' + first.id;
      await alice.ok(teamPath + '/recruit', 'PUT', publish);
      assert.equal((await guest.ok(pub + '/intro')).linked, false);
      assert.equal((await owner.call(teamPath + '/join', 'POST', { via: 'recruit' })).status, 403);
      const auto = await alice.ok<ProjectSummary>(endpoint, 'POST', { ...team, requestId: randomUUID(), memberMode: 'automatic' });
      assert.equal(auto.participantCount, 1);
      const open = await alice.ok<ProjectSummary>(endpoint, 'POST', {
        ...team, requestId: randomUUID(), memberMode: 'invite', external: { allowed: true, mode: 'free' },
      });
      await alice.ok(endpoint + '/' + open.id + '/intro', 'PUT', publish);
      await owner.ok(endpoint + '/' + open.id + '/join', 'POST', { via: 'intro' });
      assert.equal((await owner.ok<ProjectDetail>(endpoint + '/' + open.id)).member, false);
      assert.equal((await owner.ok<MyStudios>('/me/studios')).studios.some(t => t.id === studio.id), false);
      await db.pool.query("INSERT INTO studio_members(studio_id,user_id,role) VALUES($1,$2,'member')", [studio.id, other.id]);
      assert.equal((await owner.call(endpoint, 'POST', team)).status, 403);
      assert.equal((await owner.call(teamPath + '/recruit', 'PUT', publish)).status, 403);
      assert.equal((await owner.call(endpoint + '/' + site.id + '/intro', 'PUT', { ...website, revision: 1 })).status, 403);
      assert.equal((await owner.ok<ProjectDetail>(teamPath)).pages, undefined);
      const projects = (await owner.ok<MyProjects>(endpoint)).projects;
      assert.equal(projects.find(t => t.id === first.id)?.participant, false);
      assert.equal(projects.find(t => t.id === auto.id)?.participant, true);
      await owner.ok(teamPath + '/join', 'POST', {});
      assert.equal((await owner.ok<ProjectDetail>(teamPath)).participant, true);
      assert.equal((await alice.ok<ProjectDetail>(teamPath)).participant, false);

      await db.pool.query('DELETE FROM studio_members WHERE studio_id=$1 AND user_id=$2', [studio.id, other.id]);
      const preview = await alice.ok<WithdrawalPreview>('/me/withdrawal');
      assert.equal(preview.personalProjects, 1);
      assert.equal((await withdraw(alice, { studios: preview.studios })).result.data.code, 'WITHDRAWAL_PROJECTS_CHANGED');
      assert.equal((await withdraw(alice, { ...preview })).result.status, 200);
      assert.equal((await owner.call(thread)).status, 404);
      assert.deepEqual((await owner.ok<MyProjects>(endpoint)).sentApplications, []);
      assert.equal((await guest.call(pub + '/intro')).status, 404);
      assert.equal((await guest.call('/projects/' + first.id + '/recruit')).status, 404);
      assert.deepEqual(await search('두 사람이'), []);
      assert.equal((await guest.ok('/projects/' + open.id + '/intro')).ended, true);
      const kept = await guest.ok('/projects/' + site.id + '/intro');
      assert.equal(kept.ended, true);
      assert.equal(kept.externalUrl, 'https://calendar.example.test/');
      assert.equal(kept.game, null);
      assert.equal((await owner.call(teamPath)).status, 404);
      assert.equal((await db.pool.query('SELECT 1 FROM project_participants WHERE user_id=$1', [person.id])).rowCount, 0);
    });
  }finally{
    child.kill('SIGTERM');await new Promise<void>(resolve=>{if(child.exitCode!==null)resolve();else{child.once('exit',()=>resolve());setTimeout(()=>{child.kill('SIGKILL');resolve();},3000).unref();}});
    await db.close();await admin.query(`DROP DATABASE ${name} WITH (FORCE)`);await admin.end();await rm(files,{recursive:true,force:true});
  }
});
