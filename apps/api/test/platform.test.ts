import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes,randomUUID,createHash } from 'node:crypto';
import { readFile,mkdtemp,rm,readdir,writeFile,mkdir,rename,rmdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import pg,{type PoolClient} from 'pg';
import { createZip } from '@zm/cli';
import { NO_PAYMENTS_OR_ADS_TEXT_VERSION,RIGHTS_TEXT_VERSION,type AppSessionView,type GameReviewSettingView,type GameBundleLimits,type UserView } from '@zm/platform-contracts';
import { Database } from '../src/db.js';
import { workOnce } from '../src/worker.js';
import { hash,secret } from '../src/common.js';
import { GAME_LIMIT_ENV,type Config } from '../src/config.js';

interface Result {status:number;data:Record<string,unknown>;response:Response;}
class Client {
  cookie='';csrf='';
  constructor(readonly base:string){}
  async call(path:string,method='GET',body?:unknown,headers:Record<string,string>={}):Promise<Result>{
    const result=await fetch(`${this.base}${path}`,{method,headers:{...(this.cookie?{cookie:this.cookie}:{}),...(this.csrf?{'x-csrf-token':this.csrf}:{}),...(body!==undefined?{'content-type':Buffer.isBuffer(body)?'application/zip':'application/json'}:{}),...headers},body:body===undefined?undefined:Buffer.isBuffer(body)?new Uint8Array(body):JSON.stringify(body),redirect:'manual'});
    for(const set of result.headers.getSetCookie()){if(set.startsWith('zm_session='))this.cookie=set.split(';')[0]??'';}
    const data:unknown=await result.json().catch(()=>({}));return {status:result.status,data:data as Record<string,unknown>,response:result};
  }
  async ok<T=Record<string,unknown>>(path:string,method='GET',body?:unknown,headers:Record<string,string>={}):Promise<T>{const result=await this.call(path,method,body,headers);assert.equal(result.status,200,`${method} ${path}: ${JSON.stringify(result.data)}`);return result.data as T;}
  async login(subject:'owner'|'alice'|'bob',provider='google'):Promise<UserView>{await this.ok('/test/login','POST',{subject,provider,ageConfirmed:true});const me=await this.ok<UserView>('/me');this.csrf=me.csrf;return me;}
}

test('PostgreSQL + 실제 HTTP 정책 및 실패 경계 (실제 OAuth 네트워크·Android 기기 시험 아님)', {timeout:180000}, async t=>{
  const local:Record<string,string>=JSON.parse(await readFile(new URL('../../../.trial/config.json',import.meta.url),'utf8'));
  const admin=new pg.Pool({connectionString:local.DATABASE_URL});const databaseName=`zmtest_${randomBytes(5).toString('hex')}`;
  await admin.query(`CREATE DATABASE ${databaseName}`);const url=new URL(local.DATABASE_URL!);url.pathname=`/${databaseName}`;
  const files=await mkdtemp(join(tmpdir(),'zm-os-api-test-'));
  // Small operational limits so each DEC-0263 boundary can be crossed with tiny fixtures.
  const testLimits:GameBundleLimits={zipBytes:64*1024,expandedBytes:256*1024,fileBytes:128*1024,files:20,pathLength:120};
  const limitEnv=Object.fromEntries(Object.entries(GAME_LIMIT_ENV).map(([key,name])=>[name,String(testLimits[key as keyof GameBundleLimits])]));
  const cfg:Config={databaseUrl:url.toString(),files,port:14410,assetPort:14411,webOrigin:'http://localhost:4300',assetOrigin:'http://127.0.0.1:14411',testAuth:true,sessionSeconds:3600,codeSeconds:60,statusSeconds:86400,assetSecret:secret(),gameLimits:testLimits};
  const db=new Database(cfg.databaseUrl);await db.migrate();
  const child=spawn(process.execPath,['--import','tsx','src/main.ts'],{cwd:new URL('..',import.meta.url),env:{...process.env,ZM_MODE:'local-test',ZM_TEST_AUTH:'1',DATABASE_URL:cfg.databaseUrl,ZM_FILES:files,PORT:String(cfg.port),ASSET_PORT:String(cfg.assetPort),WEB_ORIGIN:cfg.webOrigin,ASSET_ORIGIN:cfg.assetOrigin,ZM_ASSET_SECRET:cfg.assetSecret,...limitEnv,GOOGLE_CLIENT_ID:'test-only-'+secret(),GOOGLE_CLIENT_SECRET:secret(),GITHUB_CLIENT_ID:'test-only-'+secret(),GITHUB_CLIENT_SECRET:secret()},stdio:['ignore','pipe','pipe'],windowsHide:true});
  let logs='';child.stdout.on('data',b=>{logs+=String(b);});child.stderr.on('data',b=>{logs+=String(b);});
  const base=`http://127.0.0.1:${cfg.port}/v1`;const guest=new Client(base),owner=new Client(base),alice=new Client(base),bob=new Client(base);
  try{
    let ready=false;for(let n=0;n<60;n++){try{if((await guest.call('/health')).status===200){ready=true;break;}}catch{/* The owned HTTP process is still starting. */}await new Promise(r=>setTimeout(r,200));}assert.ok(ready,logs);
    const ownerUser=await owner.login('owner'),aliceUser=await alice.login('alice'),bobUser=await bob.login('bob');
    await t.test('회원의 활동명 변경은 본인 프로필과 운영자 검색에 함께 반영된다', async () => {
      const search = (name: string) => owner.ok<Array<{ id: string; profileName: string | null }>>(
        '/operator/members?q=' + encodeURIComponent(name),
      );
      assert.equal(aliceUser.profileName, null);
      assert.equal((await guest.call('/me/profile', 'PUT', { profileName: '새 이름' })).status, 401);
      assert.equal((await alice.call('/operator/members')).status, 403);
      assert.equal((await alice.call('/me/profile', 'PUT', { profileName: '   ' })).status, 400);
      assert.equal((await alice.call('/me/profile', 'PUT', { profileName: '가'.repeat(41) })).status, 400);
      const saved = await alice.ok('/me/profile', 'PUT', { profileName: '  새싹 제작자  ' });
      assert.equal(saved.profileName, '새싹 제작자');
      assert.equal((await alice.ok<UserView>('/me')).creatorName, null);
      assert.deepEqual((await search('새싹')).map(member => member.id), [aliceUser.id]);
      await alice.ok('/me/profile', 'PUT', { profileName: '픽셀 정원' });
      assert.equal((await alice.ok<UserView>('/me')).profileName, '픽셀 정원');
      assert.equal((await bob.ok<UserView>('/me')).profileName, null);
      assert.deepEqual(await search('새싹'), []);
      assert.equal((await search(aliceUser.id))[0]?.profileName, '픽셀 정원');
      await bob.ok('/me/profile', 'PUT', { profileName: '픽셀 정원' });
      assert.deepEqual(new Set((await search('픽셀 정원')).map(member => member.id)), new Set([aliceUser.id, bobUser.id]));
    });
    await t.test('로컬 운영자 CLI의 조회·권한 부여·회수와 마지막 운영자 보호',async()=>{
      const runAdmin=async(action:string,id?:string):Promise<{exitCode:number|null;stdout:string;stderr:string}>=>{
        const command=spawn(process.execPath,['--import','tsx','src/admin.ts',action,...(id?[id]:[])],{cwd:new URL('..',import.meta.url),env:{...process.env,ZM_MODE:'local-test',ZM_TEST_AUTH:'1',DATABASE_URL:cfg.databaseUrl,ZM_FILES:files,PORT:String(cfg.port),ASSET_PORT:String(cfg.assetPort),WEB_ORIGIN:cfg.webOrigin,ASSET_ORIGIN:cfg.assetOrigin,ZM_ASSET_SECRET:cfg.assetSecret},stdio:['ignore','pipe','pipe'],windowsHide:true});
        let stdout='',stderr='';command.stdout.on('data',chunk=>{stdout+=String(chunk);});command.stderr.on('data',chunk=>{stderr+=String(chunk);});
        return new Promise((resolve,reject)=>{command.once('error',reject);command.once('close',exitCode=>resolve({exitCode,stdout,stderr}));});
      };
      const listed=await runAdmin('list');assert.equal(listed.exitCode,0,listed.stderr);const accounts=JSON.parse(listed.stdout) as Array<{id:string;operator:boolean}>;
      assert.deepEqual(accounts.map(account=>account.id).sort(),[ownerUser.id,aliceUser.id,bobUser.id].sort());assert.equal(accounts.find(account=>account.id===ownerUser.id)?.operator,true);
      const last=await runAdmin('revoke',ownerUser.id);assert.equal(last.exitCode,1);assert.match(last.stderr,/LAST_OPERATOR/);assert.equal((await owner.ok<UserView>('/me')).operator,true);
      const grant=await runAdmin('grant',bobUser.id);assert.equal(grant.exitCode,0,grant.stderr);assert.equal((await bob.ok<UserView>('/me')).operator,true);assert.equal((await bob.call('/operator/users')).status,200);
      const revoke=await runAdmin('revoke',bobUser.id);assert.equal(revoke.exitCode,0,revoke.stderr);assert.equal((await bob.ok<UserView>('/me')).operator,false);assert.equal((await bob.call('/operator/users')).status,403);
      const audit=(await db.pool.query<{action:string}>('SELECT action FROM audit_events WHERE target_id=$1 AND action LIKE \'operator.local_%\' ORDER BY created_at',[bobUser.id])).rows;assert.deepEqual(audit.map(row=>row.action),['operator.local_grant','operator.local_revoke']);
    });
    await t.test('자가 확인·CSRF·공개 Store/비공개 계정·운영자 경계',async()=>{
      assert.equal((await guest.call('/me')).status,401);assert.equal((await guest.call('/store/apps')).status,200);
      assert.equal((await guest.call('/test/login','POST',{subject:'bob',provider:'github',ageConfirmed:false})).status,409);
      assert.equal((await alice.call('/operator/users')).status,403);
      assert.equal((await alice.call('/developer/apps','POST',{name:'unauthorized'},{'x-csrf-token':'wrong'})).status,403);
      assert.equal((await guest.call('/test/login','POST',{subject:'owner',provider:'google',ageConfirmed:true},{origin:'null'})).status,403);
    });
    await t.test('가입 시 인증한 이메일을 한 회원만 사용하고 운영자는 그 주소로 조회한다', async () => {
      assert.equal(ownerUser.emailAddress, 'admin@test.com');
      assert.equal(aliceUser.emailAddress, 'alice@test.com');
      const matches = await owner.ok<Array<{id:string; emailAddress:string}>>('/operator/members?q=ALICE%40TEST.COM');
      assert.deepEqual(matches.map(member => [member.id, member.emailAddress]), [[aliceUser.id, aliceUser.emailAddress]]);
      async function enroll(subject: string, email: string | null) {
        const proof = secret();
        await db.pool.query("INSERT INTO enrollment_proofs(hash,provider,subject,verified_email,expires_at) VALUES($1,'google',$2,$3,now()+interval '1 minute')", [hash(proof),subject,email]);
        const client = new Client(base);
        client.cookie = 'zm_enrollment=' + proof;
        return client.call('/enrollment','POST',{ageConfirmed:true});
      }
      assert.equal((await enroll('missing-email', null)).data.code,'VERIFIED_EMAIL_REQUIRED');
      assert.equal((await enroll('different-identity','ALICE@TEST.COM')).data.code,'IDENTITY_IN_USE');
      assert.equal((await enroll('verified-member','Verified@Example.Test')).status,200);
      const enrolled = await owner.ok<Array<{emailAddress:string}>>('/operator/members?q=verified%40example.test');
      assert.equal(enrolled[0]?.emailAddress,'verified@example.test');
    });
    await t.test('개발자 승인 없이 정상 회원이 본인 게임 등록·버전 제출 (DEC-0180)',async()=>{
      assert.equal((await alice.ok<UserView>('/me')).developer,false);
      assert.equal((await guest.call('/developer/apps','POST',{name:'방문자 등록'})).status,401);
      // DEC-0280 1·5: not asked at signup; the first game needs a creator name.
      assert.equal((await alice.ok<UserView>('/me')).creatorName,null);
      const noName=await alice.call('/developer/apps','POST',{name:'이름 없는 등록'});assert.equal(noName.status,400);assert.equal(noName.data.code,'CREATOR_NAME_REQUIRED');
      for(const creatorName of ['','   ','가'.repeat(41),'줄\n바꿈','제어\u0007문자','방향\u202E뒤집기']){
        const refused=await alice.call('/developer/apps','POST',{name:'규칙 위반 등록',creatorName});assert.equal(refused.status,400,JSON.stringify(creatorName));assert.equal(refused.data.code,'CREATOR_NAME_INVALID');
      }
      assert.equal((await db.pool.query("SELECT count(*)::int AS n FROM apps WHERE owner_id=$1",[aliceUser.id])).rows[0]?.n,0,'거부된 등록은 게임을 만들지 않는다');
      const trial=await alice.ok<{id:string}>('/developer/apps','POST',{name:'승인 없는 등록',creatorName:'  앨리스 공방 🎮 '+'가'.repeat(31)+'  '});
      assert.equal((await alice.ok<UserView>('/me')).creatorName,'앨리스 공방 🎮 '+'가'.repeat(31),'앞뒤 공백을 지우고 40자까지 받는다');
      const secondGame=await alice.ok<{id:string}>('/developer/apps','POST',{name:'두 번째 등록',creatorName:'무시되는 이름'});
      await alice.ok(`/developer/apps/${secondGame.id}/closure-requests`,'POST',{});await owner.ok(`/operator/apps/${secondGame.id}/closure-confirmations`,'POST',{reason:'두 번째 등록 정리'});
      assert.equal((await alice.ok<UserView>('/me')).creatorName,'앨리스 공방 🎮 '+'가'.repeat(31),'이미 있으면 등록에서 바꾸지 않는다');
      await alice.ok('/me/creator-name','PUT',{creatorName:'앨리스'});
      const version=await upload(alice,trial.id);
      assert.equal((await sendVersion(bob,trial.id)).status,403);
      const ticket=await alice.ok<{uploadId:string}>(`/developer/apps/${trial.id}/version-uploads`,'POST',gameInput());
      assert.equal((await bob.call(`/developer/apps/${trial.id}/version-uploads/${ticket.uploadId}`,'PUT',await bundle())).status,403);
      assert.ok(await workOnce(db,cfg));await alice.ok(`/developer/versions/${version.id}/submit`,'POST',{});
      assert.equal((await bob.call(`/developer/versions/${version.id}/submit`,'POST',{})).status,403);
      await alice.ok(`/developer/apps/${trial.id}/closure-requests`,'POST',{});await owner.ok(`/operator/apps/${trial.id}/closure-confirmations`,'POST',{reason:'참여 시험 정리'});
    });
    await t.test('개발자 신청·사유·보완·재신청·승인',async()=>{
      const first=await alice.ok<{id:string}>('/developer/applications','POST',{displayName:'테스트 개발자',email:'developer@example.test',description:'개인 메모 앱'});
      assert.equal((await alice.call('/developer/applications','POST',{displayName:'중복',email:'developer@example.test',description:'중복 신청'})).status,409);
      await owner.ok(`/operator/developer-applications/${first.id}/decisions`,'POST',{decision:'changes_requested',reason:'앱 설명 보완'});
      const second=await alice.ok<{id:string}>('/developer/applications','POST',{displayName:'테스트 개발자',email:'developer@example.test',description:'로컬과 외부 API 예제 앱'});
      await owner.ok(`/operator/developer-applications/${second.id}/decisions`,'POST',{decision:'approved',reason:'범위 확인'});
      assert.equal((await alice.ok<UserView>('/me')).developer,true);
    });
    const memo=await alice.ok<{id:string}>('/developer/apps','POST',{name:'로컬 메모'}),external=await alice.ok<{id:string}>('/developer/apps','POST',{name:'외부 메모'});
    function gameInput(externalApi=false,description='시험 번들'):Record<string,unknown>{
      return {name:externalApi?'외부 메모':'로컬 메모',description,permissions:externalApi?['local-storage','app-identity','external-api']:['local-storage'],apiOrigins:externalApi?['http://localhost:4320']:[],privacyNotice:'시험 범위 내에 저장합니다.',rightsConfirmed:true,noPaymentsOrAdsConfirmed:true};
    }
    async function bundle(extra:Array<{path:string;data:Buffer}>=[]):Promise<Buffer>{
      return createZip([{path:'index.html',data:Buffer.from('<!doctype html><title>시험</title><p>앱 자원</p>')},{path:'한글 폴더/시험 파일.JS',data:Buffer.from('globalThis.assetBoundary = "encoded-path";')},...extra]);
    }
    /** DEC-0264 two-step upload: metadata as JSON for a ticket, then the ZIP to that ticket. */
    async function sendVersion(client:Client,appId:string,input:Record<string,unknown>=gameInput(),zip?:Buffer):Promise<Result>{
      const ticket=await client.call(`/developer/apps/${appId}/version-uploads`,'POST',input);
      if(ticket.status!==200)return ticket;
      return client.call(`/developer/apps/${appId}/version-uploads/${String(ticket.data.uploadId)}`,'PUT',zip??await bundle());
    }
    async function upload(client:Client,appId:string,input?:Record<string,unknown>,zip?:Buffer):Promise<{id:string;version:string}>{
      const result=await sendVersion(client,appId,input,zip);assert.equal(result.status,200,JSON.stringify(result.data));return result.data as {id:string;version:string};
    }
    async function publish(appId:string,externalApi=false):Promise<string>{
      const ticket=await alice.ok<{uploadId:string}>(`/developer/apps/${appId}/version-uploads`,'POST',gameInput(externalApi));
      const result=await alice.ok<{id:string}>(`/developer/apps/${appId}/version-uploads/${ticket.uploadId}`,'PUT',await bundle());
      const count=(await readdir(join(files,'uploads'))).length;assert.equal((await alice.call(`/developer/apps/${appId}/version-uploads/${ticket.uploadId}`,'PUT',await bundle())).status,404);
      assert.equal((await readdir(join(files,'uploads'))).length,count);assert.deepEqual(await readdir(join(files,'incoming')),[]);assert.equal((await bob.call(`/developer/versions/${result.id}/submit`,'POST',{})).status,403);
      assert.equal((await alice.call(`/developer/apps/${appId}/releases`,'POST',{versionId:result.id,revision:0})).status,409);
      assert.ok(await workOnce(db,cfg));await alice.ok(`/developer/versions/${result.id}/submit`,'POST',{});
      await owner.ok(`/operator/versions/${result.id}/decisions`,'POST',{decision:'approved',reason:'시험 번들 확인'});
      const apps=await alice.ok<Array<{id:string;revision:number}>>('/developer/apps');const current=apps.find(a=>a.id===appId)!;
      assert.equal((await owner.call(`/developer/apps/${appId}/releases`,'POST',{versionId:result.id,revision:current.revision})).status,403);
      await alice.ok(`/developer/apps/${appId}/releases`,'POST',{versionId:result.id,revision:current.revision},{'idempotency-key':`release-${result.id}`});
      return result.id;
    }
    let memoVersion='';
    await t.test('불변 번들 검사→검수→소유자 공개·업로드 번호 재사용 거부와 파일 누수 없음',async()=>{memoVersion=await publish(memo.id);await publish(external.id,true);assert.equal((await guest.ok<unknown[]>('/store/apps')).length,2);});
    await t.test('번들 형식: 맨 위 index.html만 필수·manifest.json 무시·서버 버전 번호·엔진 파일 허용 (DEC-0264)',async()=>{
      const game=await alice.ok<{id:string}>('/developer/apps','POST',{name:'번들 형식 시험'});
      const fake=Buffer.from(JSON.stringify({name:'파일 속 이름',version:'9.9.9',apiOrigins:['https://evil.example'],permissions:['external-api']}));
      const first=await upload(alice,game.id,{...gameInput(),name:'등록 화면 이름'},await bundle([{path:'manifest.json',data:fake}]));
      const second=await upload(alice,game.id,{description:'두 번째',rightsConfirmed:true,noPaymentsOrAdsConfirmed:true},await createZip([{path:'index.html',data:Buffer.from('<!doctype html>')},{path:'index.pck',data:Buffer.from('godot')},{path:'Build/g.data',data:Buffer.from('unity')},{path:'Build/g.framework.js.gz',data:Buffer.from('gz')},{path:'music.ogg',data:Buffer.from('ogg')}]));
      assert.deepEqual([first.version,second.version],['1','2']);
      const stored=(await db.pool.query<{sequence:number;manifest:Record<string,unknown>}>('SELECT sequence,manifest FROM versions WHERE app_id=$1 ORDER BY sequence',[game.id])).rows;
      assert.deepEqual(stored.map(row=>row.sequence),[1,2]);
      assert.equal(stored[0]!.manifest.name,'등록 화면 이름');assert.deepEqual(stored[0]!.manifest.apiOrigins,[]);assert.deepEqual(stored[0]!.manifest.permissions,['local-storage']);
      assert.equal(stored[1]!.manifest.name,'번들 형식 시험');assert.equal(stored[1]!.manifest.category,'games');
      const nested=await sendVersion(alice,game.id,gameInput(),await createZip([{path:'my-game/index.html',data:Buffer.from('<!doctype html>')}]));
      assert.equal(nested.status,400);assert.match(String(nested.data.message),/폴더 안의 파일을 골라 압축하세요/);
      const missing=await sendVersion(alice,game.id,gameInput(),await createZip([{path:'main.html',data:Buffer.from('<!doctype html>')}]));
      assert.equal(missing.status,400);assert.match(String(missing.data.message),/index\.html/);
      assert.equal((await sendVersion(alice,game.id,{permissions:[],rightsConfirmed:true,noPaymentsOrAdsConfirmed:true})).status,400);
      assert.equal((await sendVersion(alice,game.id,{...gameInput(true),apiOrigins:['http://example.test']})).status,400);
      assert.equal((await sendVersion(alice,game.id,{...gameInput(),apiOrigins:['https://api.example.test']})).status,400);
      assert.equal((await alice.call(`/developer/apps/${game.id}/versions`,'POST',await bundle())).status,410);
      const third=await upload(alice,game.id);assert.equal(third.version,'3');
      while(await workOnce(db,cfg)){/* Prepare the queued versions of this test only. */}
      const prepared=(await db.pool.query<{validation_status:string}>('SELECT validation_status FROM versions WHERE app_id=$1',[game.id])).rows;
      assert.deepEqual(prepared.map(row=>row.validation_status),['passed','passed','passed']);
      await alice.ok(`/developer/apps/${game.id}/closure-requests`,'POST',{});await owner.ok(`/operator/apps/${game.id}/closure-confirmations`,'POST',{reason:'형식 시험 정리'});
    });
    await t.test('크기 한도: 운영 설정 값·넘은 한도와 파일 안내·압축 폭탄은 풀기 전에 거부 (DEC-0263)',async()=>{
      const game=await alice.ok<{id:string}>('/developer/apps','POST',{name:'크기 한도 시험'});
      const index={path:'index.html',data:Buffer.from('<!doctype html>')};
      const before=(await readdir(join(files,'uploads'))).length;
      const ticket=await alice.ok<{uploadId:string;limits:GameBundleLimits}>(`/developer/apps/${game.id}/version-uploads`,'POST',gameInput());
      assert.deepEqual(ticket.limits,testLimits);
      const big=await sendVersion(alice,game.id,gameInput(),await createZip([index,{path:'noise.data',data:randomBytes(testLimits.zipBytes)}]));
      assert.equal(big.status,413);assert.equal(big.data.limit,'zipBytes');
      const streamed=await fetch(`${base}/developer/apps/${game.id}/version-uploads/${ticket.uploadId}`,{method:'PUT',headers:{cookie:alice.cookie,'x-csrf-token':alice.csrf,'content-type':'application/zip'},body:new ReadableStream<Uint8Array>({start(controller){controller.enqueue(new Uint8Array(randomBytes(testLimits.zipBytes+1)));controller.close();}}),duplex:'half'} as RequestInit);
      assert.equal(streamed.status,413,'길이를 밝히지 않은 전송도 한도에서 멈춘다');assert.equal(((await streamed.json()) as {limit:string}).limit,'zipBytes');
      const single=await sendVersion(alice,game.id,gameInput(),await createZip([index,{path:'level.pck',data:Buffer.alloc(testLimits.fileBytes+1)}]));
      assert.equal(single.status,413);assert.deepEqual([single.data.limit,single.data.file],['fileBytes','level.pck']);assert.match(String(single.data.message),/level\.pck/);
      const bomb=await createZip([index,...Array.from({length:3},(_,n)=>({path:`part${n}.data`,data:Buffer.alloc(testLimits.fileBytes)}))]);
      assert.ok(bomb.length<testLimits.zipBytes);
      const expanded=await sendVersion(alice,game.id,gameInput(),bomb);assert.equal(expanded.status,413);assert.equal(expanded.data.limit,'expandedBytes');
      const many=await sendVersion(alice,game.id,gameInput(),await createZip([index,...Array.from({length:testLimits.files},(_,n)=>({path:`f${n}.js`,data:Buffer.from('1')}))]));
      assert.equal(many.status,413);assert.equal(many.data.limit,'files');
      const longName='dir/'.repeat(30)+'x.js';assert.ok(longName.length>testLimits.pathLength);
      const long=await sendVersion(alice,game.id,gameInput(),await createZip([index,{path:longName,data:Buffer.from('1')}]));
      assert.equal(long.status,413);assert.deepEqual([long.data.limit,long.data.file],['pathLength',longName]);
      assert.equal((await db.pool.query('SELECT count(*)::int AS n FROM versions WHERE app_id=$1',[game.id])).rows[0]?.n,0);
      assert.equal((await readdir(join(files,'uploads'))).length,before);assert.deepEqual(await readdir(join(files,'incoming')),[]);
      const fits=await upload(alice,game.id,gameInput(),await createZip([index,{path:'level.pck',data:Buffer.alloc(testLimits.fileBytes)}]));
      assert.equal(fits.version,'1');assert.ok(await workOnce(db,cfg));
      assert.equal((await db.pool.query('SELECT validation_status FROM versions WHERE id=$1',[fits.id])).rows[0]?.validation_status,'passed');
      await alice.ok(`/developer/apps/${game.id}/closure-requests`,'POST',{});await owner.ok(`/operator/apps/${game.id}/closure-confirmations`,'POST',{reason:'한도 시험 정리'});
    });
    await t.test('새 버전마다 권리 확인 필수·확인한 회원·시각·문구 판 기록·이전 판 보존 (DEC-0265)',async()=>{
      const game=await alice.ok<{id:string}>('/developer/apps','POST',{name:'권리 확인 시험'});
      const {rightsConfirmed:_omit,...unconfirmed}=gameInput();
      for(const input of [unconfirmed,{...unconfirmed,rightsConfirmed:false},{...unconfirmed,rightsConfirmed:'true'}]){
        const refused=await alice.call(`/developer/apps/${game.id}/version-uploads`,'POST',input);
        assert.equal(refused.status,400);assert.equal(refused.data.code,'RIGHTS_CONFIRMATION_REQUIRED');
      }
      assert.equal((await db.pool.query('SELECT count(*)::int AS n FROM version_uploads WHERE app_id=$1',[game.id])).rows[0]?.n,0);
      const startedAt=Date.now();
      const first=await upload(alice,game.id);
      const record=(await db.pool.query<{rights_confirmed_by:string;rights_confirmed_at:Date;rights_text_version:string}>('SELECT rights_confirmed_by,rights_confirmed_at,rights_text_version FROM versions WHERE id=$1',[first.id])).rows[0]!;
      assert.equal(record.rights_confirmed_by,aliceUser.id);assert.equal(record.rights_text_version,RIGHTS_TEXT_VERSION);
      assert.ok(record.rights_confirmed_at.getTime()>=startedAt-1000&&record.rights_confirmed_at.getTime()<=Date.now()+1000);
      // A version confirmed under earlier wording keeps that wording id after new uploads and migrations.
      await db.pool.query("UPDATE versions SET rights_text_version='game-rights-v0' WHERE id=$1",[first.id]);
      const second=await upload(alice,game.id);await db.migrate();
      const versions=(await db.pool.query<{id:string;rights_text_version:string}>('SELECT id,rights_text_version FROM versions WHERE app_id=$1',[game.id])).rows;
      assert.equal(versions.find(row=>row.id===first.id)?.rights_text_version,'game-rights-v0');assert.equal(versions.find(row=>row.id===second.id)?.rights_text_version,RIGHTS_TEXT_VERSION);
      while(await workOnce(db,cfg)){/* Prepare only this test's queued versions. */}
      await alice.ok(`/developer/apps/${game.id}/closure-requests`,'POST',{});await owner.ok(`/operator/apps/${game.id}/closure-confirmations`,'POST',{reason:'권리 시험 정리'});
    });
    await t.test('검수 꺼짐 기본값·소유자 직접 공개·유료 판매·광고 없음 확인·운영자 전용 설정 (DEC-0252)',async()=>{
      // 1) First-release default is off, and only operators read or change the setting.
      assert.equal((await owner.ok<GameReviewSettingView>('/operator/settings/game-version-review')).enabled,false);
      assert.equal((await alice.ok<GameReviewSettingView>('/developer/game-version-review')).enabled,false);
      assert.equal((await alice.call('/operator/settings/game-version-review')).status,403);
      assert.equal((await alice.call('/operator/settings/game-version-review','PUT',{enabled:true,reason:'회원의 변경 시도'})).status,403);
      assert.equal((await guest.call('/developer/game-version-review')).status,401);
      assert.equal((await owner.call('/operator/settings/game-version-review','PUT',{enabled:true})).status,400);
      const setReview=async(enabled:boolean,reason:string):Promise<void>=>{assert.equal((await owner.ok<GameReviewSettingView>('/operator/settings/game-version-review','PUT',{enabled,reason})).enabled,enabled);};
      const game=await alice.ok<{id:string}>('/developer/apps','POST',{name:'검수 꺼짐 시험'});
      const appState=async():Promise<{revision:number;published:boolean;current_version_id:string|null}>=>(await db.pool.query('SELECT revision,published,current_version_id FROM apps WHERE id=$1',[game.id])).rows[0];
      const release=(client:Client,versionId:string,revision:number):Promise<Result>=>client.call(`/developer/apps/${game.id}/releases`,'POST',{versionId,revision});
      // 2) While off, the upload needs the owner's no paid sale/ads confirmation besides the rights check.
      const {noPaymentsOrAdsConfirmed:_omit,...unconfirmed}=gameInput();
      for(const input of [unconfirmed,{...unconfirmed,noPaymentsOrAdsConfirmed:false}]){
        const refused=await alice.call(`/developer/apps/${game.id}/version-uploads`,'POST',input);
        assert.equal(refused.status,400);assert.equal(refused.data.code,'NO_PAYMENTS_OR_ADS_CONFIRMATION_REQUIRED');
      }
      const {rightsConfirmed:_rights,...noRights}=gameInput();
      assert.equal((await alice.call(`/developer/apps/${game.id}/version-uploads`,'POST',noRights)).data.code,'RIGHTS_CONFIRMATION_REQUIRED');
      const first=await upload(alice,game.id);assert.ok(await workOnce(db,cfg));
      const record=(await db.pool.query<{no_payments_ads_confirmed_by:string;no_payments_ads_confirmed_at:Date|null;no_payments_ads_text_version:string}>('SELECT no_payments_ads_confirmed_by,no_payments_ads_confirmed_at,no_payments_ads_text_version FROM versions WHERE id=$1',[first.id])).rows[0]!;
      assert.equal(record.no_payments_ads_confirmed_by,aliceUser.id);assert.ok(record.no_payments_ads_confirmed_at);assert.equal(record.no_payments_ads_text_version,NO_PAYMENTS_OR_ADS_TEXT_VERSION);
      // 3) Uploading does not publish; before publication only the owner can run the version.
      assert.equal((await appState()).current_version_id,null);assert.equal((await guest.call(`/store/apps/${game.id}`)).status,404);
      assert.equal((await bob.call('/preview-sessions','POST',{versionId:first.id,confirmed:true})).status,404);
      assert.equal((await owner.call('/preview-sessions','POST',{versionId:first.id,confirmed:true})).status,404);
      assert.notEqual((await bob.call('/app-sessions','POST',{appId:game.id})).status,200);
      assert.equal((await alice.ok<AppSessionView>('/preview-sessions','POST',{versionId:first.id,confirmed:true})).isPreview,true);
      // 4) Another member cannot publish; the owner publishes without any operator approval.
      assert.equal((await release(bob,first.id,(await appState()).revision)).status,403);
      await alice.ok(`/developer/apps/${game.id}/releases`,'POST',{versionId:first.id,revision:(await appState()).revision});
      const released=(await db.pool.query<{review_status:string;published_without_review_at:Date|null}>('SELECT review_status,published_without_review_at FROM versions WHERE id=$1',[first.id])).rows[0]!;
      assert.equal(released.review_status,'not_submitted');assert.ok(released.published_without_review_at);
      assert.equal((await guest.call(`/store/apps/${game.id}`)).status,200);
      await consent(bob,game.id);assert.equal((await bob.call('/app-sessions','POST',{appId:game.id})).status,200);
      const releaseAudit=(await db.pool.query<{detail:{versionId:string;review:string}}>("SELECT detail FROM audit_events WHERE action='app.released' AND target_id=$1",[game.id])).rows;
      assert.deepEqual(releaseAudit.map(row=>row.detail),[{versionId:first.id,review:'off'}]);
      // 5) A new version does not change the public version until the owner publishes it.
      const second=await upload(alice,game.id);assert.ok(await workOnce(db,cfg));
      assert.equal((await appState()).current_version_id,first.id);assert.equal((await guest.ok<{version:string}>(`/store/apps/${game.id}`)).version,'1');
      // 6) Operator stop still blocks publication.
      await owner.ok(`/operator/apps/${game.id}/availability`,'PUT',{status:'stopped',reason:'공개 차단 확인',revision:(await appState()).revision});
      const stopped=await release(alice,second.id,(await appState()).revision);assert.equal(stopped.status,409);assert.equal(stopped.data.code,'PUBLICATION_BLOCKED');
      await owner.ok(`/operator/apps/${game.id}/availability`,'PUT',{status:'allowed',reason:'차단 해제',revision:(await appState()).revision});
      // 7) Review on: a version needs approval; a version uploaded without the confirmation is accepted.
      await setReview(true,'검수 켜짐 동작 확인');
      assert.equal((await alice.ok<GameReviewSettingView>('/developer/game-version-review')).enabled,true);
      const notApproved=await release(alice,second.id,(await appState()).revision);assert.equal(notApproved.status,409);assert.equal(notApproved.data.code,'VERSION_NOT_APPROVED');
      // Publishing again is a new publication request, so the self-published current version needs approval now.
      assert.equal((await guest.call(`/store/apps/${game.id}`)).status,200,'turning review on keeps already published versions');
      await alice.ok(`/developer/apps/${game.id}/publication`,'PUT',{published:false,revision:(await appState()).revision});
      const republish=await alice.call(`/developer/apps/${game.id}/publication`,'PUT',{published:true,revision:(await appState()).revision});assert.equal(republish.status,409);assert.equal(republish.data.code,'VERSION_NOT_APPROVED');
      const unconfirmedVersion=await upload(alice,game.id,unconfirmed);assert.ok(await workOnce(db,cfg));
      const rejected=await upload(alice,game.id);assert.ok(await workOnce(db,cfg));
      await alice.ok(`/developer/versions/${rejected.id}/submit`,'POST',{});await owner.ok(`/operator/versions/${rejected.id}/decisions`,'POST',{decision:'rejected',reason:'반려 확인'});
      await alice.ok(`/developer/versions/${second.id}/submit`,'POST',{});await owner.ok(`/operator/versions/${second.id}/decisions`,'POST',{decision:'approved',reason:'승인 확인'});
      await alice.ok(`/developer/apps/${game.id}/releases`,'POST',{versionId:second.id,revision:(await appState()).revision});
      assert.equal((await guest.ok<{version:string}>(`/store/apps/${game.id}`)).version,'2');
      // 8) Review off again: no confirmation or an operator rejection keeps a version unpublished.
      await setReview(false,'첫 버전 기본값으로 복귀');
      const missing=await release(alice,unconfirmedVersion.id,(await appState()).revision);assert.equal(missing.status,409);assert.equal(missing.data.code,'NO_PAYMENTS_OR_ADS_CONFIRMATION_REQUIRED');
      const refused=await release(alice,rejected.id,(await appState()).revision);assert.equal(refused.status,409);assert.equal(refused.data.code,'VERSION_REJECTED');
      const settingAudit=(await db.pool.query<{actor_id:string;detail:{enabled:boolean;previous:boolean;reason:string}}>("SELECT actor_id,detail FROM audit_events WHERE action='setting.game_version_review' ORDER BY created_at DESC LIMIT 2")).rows;
      assert.deepEqual(settingAudit.map(row=>[row.actor_id,row.detail.enabled,row.detail.previous]),[[ownerUser.id,false,true],[ownerUser.id,true,false]]);
      await alice.ok(`/developer/apps/${game.id}/closure-requests`,'POST',{});await owner.ok(`/operator/apps/${game.id}/closure-confirmations`,'POST',{reason:'검수 꺼짐 시험 정리'});
    });
    await t.test('공개 게임 목록·소개: 비회원 열람·이름·소개 검색·최근 공개순·공개 필드만·이용할 수 없는 게임은 한 가지 답 (DEC-0234·0380·0254)',async()=>{
      // Fixtures: two member games published one after the other while review is off.
      const make=async(name:string):Promise<{id:string;version:string}>=>{
        const game=await alice.ok<{id:string}>('/developer/apps','POST',{name});
        const version=await upload(alice,game.id,{...gameInput(),name,description:'설명 속 낱말 zzdesc'});assert.ok(await workOnce(db,cfg));
        return {id:game.id,version:version.id};
      };
      const revision=async(id:string):Promise<number>=>(await db.pool.query<{revision:number}>('SELECT revision FROM apps WHERE id=$1',[id])).rows[0]!.revision;
      const older=await make('목록 시험 가'),newer=await make('목록 시험 나');
      const unavailableBody=async(id:string):Promise<Record<string,unknown>>=>{const result=await guest.call(`/games/${id}`);assert.equal(result.status,404,id);return result.data;};
      const hidden=await unavailableBody(older.id);assert.deepEqual(hidden,{code:'GAME_UNAVAILABLE',message:'이용할 수 없는 게임입니다.'});
      await alice.ok(`/developer/apps/${older.id}/releases`,'POST',{versionId:older.version,revision:await revision(older.id)});
      await alice.ok(`/developer/apps/${newer.id}/releases`,'POST',{versionId:newer.version,revision:await revision(newer.id)});
      type Summary={id:string;name:string;version:string;publishedAt:string;creatorName:string|null};
      const listed=async(q=''):Promise<string[]>=>(await guest.ok<Summary[]>(`/games?${new URLSearchParams({q})}`)).map(item=>item.id).filter(id=>[older.id,newer.id].includes(id));
      // 1) Non-members read the list; newest publication first; only public fields.
      assert.deepEqual(await listed(),[newer.id,older.id]);
      const all=await guest.ok<Summary[]>('/games');
      for(const item of all)assert.deepEqual(Object.keys(item).sort(),['coverUrl','creatorName','id','name','publishedAt','version']);
      const page=await guest.ok<Record<string,unknown>>(`/games/${older.id}`);
      assert.deepEqual(Object.keys(page).sort(),['controls','coverUrl','creatorName','description','id','name','publishedAt','screenshots','updateNotes','version']);
      // DEC-0280 3·4: non-members see the creator name; a rename shows on every game of the member.
      assert.equal(page.creatorName,'앨리스');assert.ok(all.filter(item=>[older.id,newer.id].includes(item.id)).every(item=>item.creatorName==='앨리스'));
      assert.equal((await guest.call('/me/creator-name','PUT',{creatorName:'방문자'})).status,401);
      const badRename=await alice.call('/me/creator-name','PUT',{creatorName:' '});assert.equal(badRename.status,400);assert.equal(badRename.data.code,'CREATOR_NAME_INVALID');
      assert.equal((await alice.ok<{creatorName:string}>('/me/creator-name','PUT',{creatorName:' 새 이름 공방 '})).creatorName,'새 이름 공방');
      assert.deepEqual((await guest.ok<Summary[]>('/games')).filter(item=>[older.id,newer.id].includes(item.id)).map(item=>item.creatorName),['새 이름 공방','새 이름 공방']);
      assert.equal((await guest.ok<{creatorName:string}>(`/games/${older.id}`)).creatorName,'새 이름 공방');
      await alice.ok('/me/creator-name','PUT',{creatorName:'앨리스'});
      assert.equal(page.name,'목록 시험 가');assert.equal(page.version,'1');assert.equal(page.description,'설명 속 낱말 zzdesc');
      // Only the public version's name and description, never the creator name or unpublished files.
      assert.deepEqual(await listed('시험 가'),[older.id]);assert.deepEqual(await listed('목록 시험'),[newer.id,older.id]);
      assert.deepEqual(await listed('ZZDESC'),[newer.id,older.id]);
      assert.deepEqual(await listed('앨리스'),[]);assert.deepEqual(await listed('%'),[]);
      const project = await alice.ok<{id:string}>('/me/projects','POST',{owner:'personal',name:'첫 번째 방',kind:'game',requestId:randomUUID()});
      const path='/me/projects/'+project.id;
      const other = await bob.ok<{id:string}>('/me/projects','POST',{owner:'personal',name:'두 번째 방',kind:'game',requestId:randomUUID()});
      const draft = {content:'두 사람이 푸는 퍼즐',published:false,revision:0};
      await alice.ok(path+'/intro','PUT',draft);
      const search=async(q:string)=>guest.ok<Array<{id:string;game:{id:string;name:string}|null}>>('/projects?'+new URLSearchParams({q}));
      assert.deepEqual(await search('두 사람'),[]);
      assert.equal((await bob.call('/me/projects/'+other.id+'/game','PUT',{gameId:older.id,revision:0})).status,409);
      assert.equal((await guest.call(path+'/game','PUT',{gameId:older.id,revision:0})).status,401);
      await alice.ok(path+'/game','PUT',{gameId:older.id,revision:0});
      assert.equal((await alice.call(path+'/game','PUT',{gameId:null,revision:0})).status,409);
      await alice.ok(path+'/intro','PUT',{...draft,published:true,revision:1});
      const gameLink=async()=> (await guest.ok<{game:{id:string;name:string}|null}>('/projects/'+project.id+'/intro')).game;
      const hits=await search('두 사람');
      assert.equal(hits.length,1);assert.equal(hits[0]?.id,project.id);
      assert.deepEqual(Object.keys(hits[0]!).sort(),['content','ended','game','hasExternalLink','id','kind','name','studioName']);
      assert.equal(hits[0]?.hasExternalLink, false);
      assert.deepEqual(hits[0]?.game,{id:older.id,name:'목록 시험 가'});
      assert.deepEqual(await gameLink(),hits[0]?.game);
      // 3) A new version keeps the publication time; publishing again after a stop moves the game to the top.
      const second=await upload(alice,older.id,{...gameInput(),name:'목록 시험 가'});assert.ok(await workOnce(db,cfg));
      await alice.ok(`/developer/apps/${older.id}/releases`,'POST',{versionId:second.id,revision:await revision(older.id)});
      assert.deepEqual(await listed(),[newer.id,older.id]);assert.equal((await guest.ok<Summary>(`/games/${older.id}`)).version,'2');
      assert.deepEqual(await listed('zzdesc'),[newer.id]);
      await alice.ok(`/developer/apps/${older.id}/publication`,'PUT',{published:false,revision:await revision(older.id)});
      assert.deepEqual(await listed(),[newer.id]);assert.deepEqual(await unavailableBody(older.id),hidden);
      assert.equal(await gameLink(),null);assert.equal((await search('두 사람'))[0]?.game,null);
      assert.equal((await alice.call(path+'/game','PUT',{gameId:older.id,revision:1})).status,409);
      await alice.ok(`/developer/apps/${older.id}/publication`,'PUT',{published:true,revision:await revision(older.id)});
      assert.deepEqual(await listed(),[older.id,newer.id]);
      assert.equal((await gameLink())?.id,older.id);
      await alice.ok(path+'/game','PUT',{gameId:newer.id,revision:1});
      // 4) Operator stop, missing, malformed and closed games all get the same answer and stay out of the list.
      await owner.ok(`/operator/apps/${newer.id}/availability`,'PUT',{status:'stopped',reason:'목록 숨김 확인',revision:await revision(newer.id)});
      assert.deepEqual(await listed(),[older.id]);assert.deepEqual(await listed('목록 시험 나'),[]);
      assert.equal(await gameLink(),null);
      await alice.ok(path+'/game','PUT',{gameId:null,revision:2});
      await alice.ok(path+'/intro','PUT',{...draft,revision:2});
      assert.deepEqual(await search('두 사람'),[]);
      assert.equal((await guest.call('/projects/'+project.id+'/intro')).status,404);
      for(const id of [newer.id,'00000000-0000-4000-8000-000000000000','not-a-game'])assert.deepEqual(await unavailableBody(id),hidden);
      // 5) Reading the page grants nothing: a non-member cannot start a play.
      assert.equal((await guest.call('/app-sessions','POST',{appId:older.id})).status,401);
      for(const id of [older.id,newer.id]){await alice.ok(`/developer/apps/${id}/closure-requests`,'POST',{});await owner.ok(`/operator/apps/${id}/closure-confirmations`,'POST',{reason:'목록 시험 정리'});}
      assert.deepEqual(await listed(),[]);assert.deepEqual(await unavailableBody(older.id),hidden);
    });
    await t.test('내 게임 관리: 공개 중단은 하던 판을 두고 새 실행만 막음·다시 공개와 버전 고르기·확인 실패면 중단 유지 (DEC-0257·0259)',async()=>{
      const game=await alice.ok<{id:string}>('/developer/apps','POST',{name:'관리 시험'});
      const revision=async():Promise<number>=>(await db.pool.query<{revision:number}>('SELECT revision FROM apps WHERE id=$1',[game.id])).rows[0]!.revision;
      const publication=(client:Client,data:Record<string,unknown>):Promise<Result>=>client.call(`/developer/apps/${game.id}/publication`,'PUT',data);
      const v1=await upload(alice,game.id,{...gameInput(),name:'관리 시험',description:'첫 소개'});assert.ok(await workOnce(db,cfg));
      await alice.ok(`/developer/apps/${game.id}/releases`,'POST',{versionId:v1.id,revision:await revision()});
      await consent(bob,game.id);const running=await bob.ok<AppSessionView>('/app-sessions','POST',{appId:game.id});
      const hidden={code:'GAME_UNAVAILABLE',message:'이용할 수 없는 게임입니다.'};
      const listed=async():Promise<boolean>=>(await guest.ok<Array<{id:string}>>('/games')).some(item=>item.id===game.id);
      assert.equal(await listed(),true);
      // 1) Only the owner, logged in and active, stops publication. Others change nothing.
      assert.equal((await publication(guest,{published:false,revision:await revision()})).status,401);
      assert.equal((await publication(bob,{published:false,revision:await revision()})).status,403);
      assert.equal((await publication(owner,{published:false,revision:await revision()})).status,403,'운영자도 남의 게임의 공개를 중단하지 못한다');
      assert.equal(await listed(),true);
      await alice.ok(`/developer/apps/${game.id}/publication`,'PUT',{published:false,revision:await revision()});
      // 2) Unpublished: out of the list, the share URL answers like a missing game, no new launch.
      assert.equal(await listed(),false);const page=await guest.call(`/games/${game.id}`);assert.equal(page.status,404);assert.deepEqual(page.data,hidden);
      assert.equal((await bob.call('/app-sessions','POST',{appId:game.id})).status,403);
      // 3) The running play is not closed (DEC-0257 4), and nothing is deleted (DEC-0257 8).
      assert.equal((await bob.call(`/app-sessions/${running.id}`)).status,200);assert.equal((await fetch(running.documentUrl)).status,200);
      assert.equal((await db.pool.query('SELECT count(*)::int AS n FROM versions WHERE app_id=$1',[game.id])).rows[0]?.n,1);
      // 4) While unpublished the owner edits the game info, uploads and previews; nothing becomes public (DEC-0259 1·4).
      assert.equal((await guest.call(`/developer/apps/${game.id}/info`,'PUT',{name:'남의 수정',description:'x',revision:await revision()})).status,401);
      assert.equal((await bob.call(`/developer/apps/${game.id}/info`,'PUT',{name:'남의 수정',description:'x',revision:await revision()})).status,403);
      assert.equal((await alice.call(`/developer/apps/${game.id}/info`,'PUT',{name:' ',description:'x',revision:await revision()})).status,400);
      await alice.ok(`/developer/apps/${game.id}/info`,'PUT',{name:'관리 시험 새 이름',description:'고친 소개',revision:await revision()});
      const v2=await upload(alice,game.id,{...gameInput(),name:'관리 시험 새 이름',description:'고친 소개'});assert.ok(await workOnce(db,cfg));
      assert.equal((await alice.ok<AppSessionView>('/preview-sessions','POST',{versionId:v2.id,confirmed:true})).isPreview,true);
      assert.equal((await guest.call(`/games/${game.id}`)).status,404);assert.equal(await listed(),false);
      // 5) A failed check keeps it unpublished: a version of another game, or not yet checked.
      const pendingVersion=await upload(alice,game.id);
      for(const versionId of [memoVersion,pendingVersion.id]){
        const refused=await publication(alice,{published:true,versionId,revision:await revision()});assert.equal(refused.status,409,versionId);
        assert.equal(await listed(),false);assert.equal((await db.pool.query('SELECT published FROM apps WHERE id=$1',[game.id])).rows[0]?.published,false);
      }
      assert.ok(await workOnce(db,cfg));
      assert.equal((await publication(alice,{published:false,versionId:v2.id,revision:await revision()})).status,400);
      // 6) Publishing again defaults to the version public before the stop; the edit shows only now.
      assert.equal((await publication(bob,{published:true,revision:await revision()})).status,403);
      await alice.ok(`/developer/apps/${game.id}/publication`,'PUT',{published:true,revision:await revision()});
      let shown=await guest.ok<{name:string;version:string;description:string}>(`/games/${game.id}`);
      assert.deepEqual([shown.name,shown.version,shown.description],['관리 시험 새 이름','1','고친 소개']);assert.equal(await listed(),true);
      // 7) Or the owner picks another eligible version when publishing again (DEC-0259 2).
      await alice.ok(`/developer/apps/${game.id}/publication`,'PUT',{published:false,revision:await revision()});
      await alice.ok(`/developer/apps/${game.id}/publication`,'PUT',{published:true,versionId:v2.id,revision:await revision()});
      shown=await guest.ok(`/games/${game.id}`);assert.equal(shown.version,'2');
      const audit=(await db.pool.query<{detail:{published:boolean;versionId?:string}}>("SELECT detail FROM audit_events WHERE action='app.publication' AND target_id=$1 ORDER BY created_at",[game.id])).rows.map(row=>[row.detail.published,row.detail.versionId??null]);
      assert.deepEqual(audit,[[false,null],[true,v1.id],[false,null],[true,v2.id]]);
      // 8) Operator stop and owner unpublish are separate: the owner may unpublish a stopped game, may not
      // publish it again while stopped, sees the reason, and lifting the stop keeps the owner's unpublish (DEC-0257 7, DEC-0255).
      await owner.ok(`/operator/apps/${game.id}/availability`,'PUT',{status:'stopped',reason:'관리 시험 중지 사유',revision:await revision()});
      type Managed={id:string;availability:string;published:boolean;stopReason:string|null};
      assert.equal((await alice.ok<Managed[]>('/developer/apps')).find(item=>item.id===game.id)?.stopReason,'관리 시험 중지 사유');
      assert.equal((await bob.ok<Managed[]>('/developer/apps')).some(item=>item.id===game.id),false);
      assert.equal(JSON.stringify(await guest.call(`/games/${game.id}`)).includes('관리 시험 중지 사유'),false);
      await alice.ok(`/developer/apps/${game.id}/publication`,'PUT',{published:false,revision:await revision()});
      const blocked=await publication(alice,{published:true,revision:await revision()});assert.equal(blocked.status,409);assert.equal(blocked.data.code,'PUBLICATION_BLOCKED');
      await alice.ok(`/developer/apps/${game.id}/info`,'PUT',{name:'관리 시험 새 이름',description:'중지 중 고친 소개',revision:await revision()});
      await owner.ok(`/operator/apps/${game.id}/availability`,'PUT',{status:'allowed',reason:'해제',revision:await revision()});
      const lifted=(await alice.ok<Managed[]>('/developer/apps')).find(item=>item.id===game.id)!;assert.equal(lifted.published,false);assert.equal(lifted.stopReason,null);
      assert.equal(await listed(),false);
      await alice.ok(`/developer/apps/${game.id}/publication`,'PUT',{published:true,revision:await revision()});
      assert.equal((await guest.ok<{description:string}>(`/games/${game.id}`)).description,'중지 중 고친 소개');
      await alice.ok(`/developer/apps/${game.id}/closure-requests`,'POST',{});await owner.ok(`/operator/apps/${game.id}/closure-confirmations`,'POST',{reason:'관리 시험 정리'});
    });
    await t.test('내 게임 바로 삭제: 확인 필수·소유자만·플레이 중 실행 권한 종료·공개 응답 차단·번들 파일만 정리·실패 시 재시도 (DEC-0258)',async()=>{
      const game=await alice.ok<{id:string}>('/developer/apps','POST',{name:'삭제 시험'});
      const revision=async():Promise<number>=>(await db.pool.query<{revision:number}>('SELECT revision FROM apps WHERE id=$1',[game.id])).rows[0]!.revision;
      const v1=await upload(alice,game.id,{...gameInput(),name:'삭제 시험'});assert.ok(await workOnce(db,cfg));
      const v2=await upload(alice,game.id,{...gameInput(),name:'삭제 시험'});assert.ok(await workOnce(db,cfg));
      await alice.ok(`/developer/apps/${game.id}/releases`,'POST',{versionId:v1.id,revision:await revision()});
      // An operator stop record that the deletion must keep (DEC-0258 7). The stop ends earlier plays, so the play starts after it.
      await owner.ok(`/operator/apps/${game.id}/availability`,'PUT',{status:'stopped',reason:'삭제 전 중지',revision:await revision()});
      await owner.ok(`/operator/apps/${game.id}/availability`,'PUT',{status:'allowed',reason:'삭제 전 해제',revision:await revision()});
      await consent(bob,game.id);const running=await bob.ok<AppSessionView>('/app-sessions','POST',{appId:game.id});
      assert.equal((await fetch(running.documentUrl)).status,200);
      const remove=(client:Client,data:unknown):Promise<Result>=>client.call(`/developer/apps/${game.id}`,'DELETE',data);
      // 1) Confirmation is required; non-owners, operators and visitors change nothing.
      assert.equal((await remove(alice,{revision:await revision()})).status,400);
      assert.equal((await remove(alice,{confirmed:false,revision:await revision()})).status,400);
      assert.equal((await remove(guest,{confirmed:true,revision:await revision()})).status,401);
      assert.equal((await remove(bob,{confirmed:true,revision:await revision()})).status,403);
      assert.equal((await remove(owner,{confirmed:true,revision:await revision()})).status,403);
      assert.equal((await remove(alice,{confirmed:true,revision:(await revision())-1})).status,409);
      assert.equal((await guest.call(`/games/${game.id}`)).status,200);assert.equal((await bob.call(`/app-sessions/${running.id}`)).status,200);
      // A suspended owner cannot delete either.
      await owner.ok(`/operator/users/${aliceUser.id}/availability`,'PUT',{status:'suspended',reason:'삭제 권한 확인'});
      assert.equal((await remove(alice,{confirmed:true,revision:await revision()})).status,403);
      await owner.ok(`/operator/users/${aliceUser.id}/availability`,'PUT',{status:'active',reason:'해제'});await alice.login('alice');
      assert.equal((await guest.call(`/games/${game.id}`)).status,200);
      const zips=[v1.id,v2.id].map(id=>join(files,'uploads',`${id}.zip`));const prepared=async():Promise<string[]>=>(await readdir(join(files,'prepared'))).filter(name=>name.startsWith(v1.id)||name.startsWith(v2.id));
      for(const zip of zips)await readFile(zip);assert.equal((await prepared()).length,2);
      const otherFiles=(await readdir(join(files,'uploads'))).filter(name=>!name.startsWith(v1.id)&&!name.startsWith(v2.id));
      // 2) The owner deletes the public game at once.
      await alice.ok(`/developer/apps/${game.id}`,'DELETE',{confirmed:true,revision:await revision()});
      // 3) Gone from the list and the owner's games; every public read answers like a missing game.
      assert.deepEqual((await guest.call(`/games/${game.id}`)).data,{code:'GAME_UNAVAILABLE',message:'이용할 수 없는 게임입니다.'});
      assert.equal((await guest.ok<Array<{id:string}>>('/games')).some(item=>item.id===game.id),false);
      assert.equal((await alice.ok<Array<{id:string}>>('/developer/apps')).some(item=>item.id===game.id),false);
      assert.equal((await guest.call(`/store/apps/${game.id}`)).status,404);
      // 4) Issued run grants end: the open play screen's check fails and its files are refused.
      assert.equal((await bob.call(`/app-sessions/${running.id}`)).status,403);assert.equal((await fetch(running.documentUrl)).status,403);
      assert.notEqual((await bob.call('/app-sessions','POST',{appId:game.id})).status,200);
      assert.equal((await alice.call('/preview-sessions','POST',{versionId:v2.id,confirmed:true})).status,404);
      // Publishing again, editing, uploading, operator stop changes and a second delete cannot undo it (DEC-0258 7, DEC-0259 6).
      for(const [client,path,method,data] of [
        [alice,`/developer/apps/${game.id}/publication`,'PUT',{published:true,revision:await revision()}],
        [alice,`/developer/apps/${game.id}/releases`,'POST',{versionId:v2.id,revision:await revision()}],
        [alice,`/developer/apps/${game.id}/info`,'PUT',{name:'되살리기',description:'x',revision:await revision()}],
        [alice,`/developer/apps/${game.id}/version-uploads`,'POST',gameInput()],
        [alice,`/developer/apps/${game.id}`,'DELETE',{confirmed:true,revision:await revision()}],
        [owner,`/operator/apps/${game.id}/availability`,'PUT',{status:'stopped',reason:'삭제 뒤 중지',revision:await revision()}],
      ] as Array<[Client,string,string,unknown]>)assert.equal((await client.call(path,method,data)).status,404,`${method} ${path}`);
      assert.equal((await guest.call(`/games/${game.id}`)).status,404);
      // 5) Cleanup starts without waiting: one job per version with its targets. A failed removal is
      // recorded and retried, and the game stays deleted meanwhile.
      const jobs=async():Promise<Array<{version_id:string;status:string;attempts:number;targets:string[];removed:string[];error:string}>>=>(await db.pool.query('SELECT version_id,status,attempts,targets,removed,error FROM game_file_cleanups WHERE app_id=$1 ORDER BY version_id',[game.id])).rows;
      assert.deepEqual((await jobs()).map(job=>[job.status,job.targets.length]),[['queued',2],['queued',2]]);
      // A directory at a ZIP path makes a file-only removal fail on Windows and Unix, including as root.
      const blockedZip = zips[0]!;
      const savedZip = blockedZip + '.saved';
      await rename(blockedZip, savedZip);
      await mkdir(blockedZip);
      try {
        while (await workOnce(db, cfg)) { /* Run every due cleanup once. */ }
      } finally {
        await rmdir(blockedZip);
        await rename(savedZip, blockedZip);
      }
      const failed=(await jobs()).find(job=>job.version_id===v1.id)!;
      assert.equal(failed.status,'retry_wait');assert.equal(failed.attempts,1);assert.ok(failed.error);
      assert.equal((await guest.call(`/games/${game.id}`)).status,404);
      await db.pool.query("UPDATE game_file_cleanups SET next_attempt_at=now() WHERE app_id=$1",[game.id]);
      while(await workOnce(db,cfg)){/* Retry the due cleanup. */}
      const done=await jobs();assert.deepEqual(done.map(job=>job.status),['completed','completed']);
      for(const job of done)assert.ok(job.removed.length>=1,JSON.stringify(job));
      for(const zip of zips)await assert.rejects(readFile(zip));assert.deepEqual(await prepared(),[]);
      // 6) Only this game's bundle files: other games' files, versions rows and other members' data stay.
      assert.deepEqual((await readdir(join(files,'uploads'))).filter(name=>!name.startsWith(v1.id)&&!name.startsWith(v2.id)).sort(),otherFiles.sort());
      assert.equal((await db.pool.query('SELECT count(*)::int AS n FROM consents WHERE app_id=$1',[game.id])).rows[0]?.n,1);
      // 7) Operator stop records stay.
      assert.equal((await db.pool.query("SELECT count(*)::int AS n FROM audit_events WHERE action='app.availability' AND target_id=$1",[game.id])).rows[0]?.n,2);
      assert.equal((await db.pool.query("SELECT count(*)::int AS n FROM audit_events WHERE action='app.deleted' AND target_id=$1 AND actor_id=$2",[game.id,aliceUser.id])).rows[0]?.n,1);
    });
    await t.test('파일 기록 뒤 DB INSERT 실패 시 업로드 원문과 행을 함께 정리',async()=>{
      const before=(await readdir(join(files,'uploads'))).sort();
      await db.pool.query("CREATE FUNCTION reject_trial_version() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.manifest->>'description'='DB 실패 주입' THEN PERFORM pg_sleep(1); RAISE EXCEPTION 'injected version insert failure'; END IF; RETURN NEW; END $$");
      await db.pool.query('CREATE TRIGGER reject_trial_version BEFORE INSERT ON versions FOR EACH ROW EXECUTE FUNCTION reject_trial_version()');
      try{
        const response=sendVersion(alice,memo.id,gameInput(false,'DB 실패 주입'));
        let observedFile=false;
        for(let n=0;n<100;n++){if((await readdir(join(files,'uploads'))).some(name=>!before.includes(name))){observedFile=true;break;}await new Promise(resolve=>setTimeout(resolve,20));}
        assert.equal(observedFile,true,'DB 실패 전에 실제 업로드 파일 기록을 관찰해야 한다');
        assert.equal((await response).status,500);assert.deepEqual((await readdir(join(files,'uploads'))).sort(),before);assert.deepEqual(await readdir(join(files,'incoming')),[]);
        assert.equal((await db.pool.query("SELECT count(*)::int AS count FROM versions WHERE manifest->>'description'='DB 실패 주입'")).rows[0]?.count,0);
      }finally{await db.pool.query('DROP TRIGGER reject_trial_version ON versions');await db.pool.query('DROP FUNCTION reject_trial_version()');}
    });
    await t.test('파일 준비 뒤 멈춘 worker의 lease 만료·재시도와 이전 revision 결과 차단',async()=>{
      const version=await upload(alice,memo.id);
      let reachedCommit:()=>void=()=>undefined,resumeCommit:()=>void=()=>undefined;
      const reached=new Promise<void>(resolve=>{reachedCommit=resolve;});const resume=new Promise<void>(resolve=>{resumeCommit=resolve;});
      class PausedDatabase extends Database {
        calls=0;
        override async transaction<T>(fn:(client:PoolClient)=>Promise<T>):Promise<T>{if(++this.calls===2){reachedCommit();await resume;}return super.transaction(fn);}
      }
      const delayed=new PausedDatabase(cfg.databaseUrl);const oldWorker=workOnce(delayed,cfg);
      try{
        await Promise.race([reached,new Promise<never>((_,reject)=>setTimeout(()=>reject(new Error('worker did not prepare files')),10000).unref())]);
        assert.ok((await readdir(join(files,'prepared',`${version.id}-1`))).includes('index.html'));
        assert.equal((await db.pool.query('SELECT asset_revision FROM versions WHERE id=$1',[version.id])).rows[0]?.asset_revision,null);
        await db.pool.query("UPDATE bundle_jobs SET lease_until=now()-interval '1 second' WHERE version_id=$1",[version.id]);
        assert.equal(await workOnce(db,cfg),true);
        const prepared=await db.pool.query('SELECT validation_status,asset_revision FROM versions WHERE id=$1',[version.id]);assert.equal(prepared.rows[0]?.validation_status,'passed');assert.equal(prepared.rows[0]?.asset_revision,2);
        // An obsolete worker's files can differ, but it must never select its old directory after losing the lease.
        await writeFile(join(files,'prepared',`${version.id}-1`,'index.html'),'obsolete worker output');resumeCommit();await oldWorker;
        assert.equal((await db.pool.query('SELECT asset_revision FROM versions WHERE id=$1',[version.id])).rows[0]?.asset_revision,2);
        assert.notEqual(await readFile(join(files,'prepared',`${version.id}-2`,'index.html'),'utf8'),'obsolete worker output');
        assert.equal((await db.pool.query('SELECT current_version_id FROM apps WHERE id=$1',[memo.id])).rows[0]?.current_version_id,memoVersion);
      }finally{resumeCommit();await oldWorker;await delayed.close();}
    });
    let externalPreviewUserId='',externalLiveUserId='';
    await t.test('비공개 미리보기는 소유자(검수 켜짐이면 운영자도)와 검사 통과 판에 한정',async()=>{
      const draft=await alice.ok<{id:string}>('/developer/apps','POST',{name:'비공개 미리보기 시험'});
      const version=await upload(alice,draft.id);
      assert.equal((await alice.call('/preview-sessions','POST',{versionId:version.id,confirmed:true})).status,409);
      assert.equal((await bob.call('/preview-sessions','POST',{versionId:version.id,confirmed:true})).status,404);
      await workOnce(db,cfg);
      assert.equal((await guest.call(`/store/apps/${draft.id}`)).status,404);
      const preview=await alice.ok<AppSessionView>('/preview-sessions','POST',{versionId:version.id,confirmed:true});assert.equal(preview.isPreview,true);assert.equal(preview.versionId,version.id);
      // DEC-0252 3: with review off only the owner previews; operators preview others' drafts only to review.
      assert.equal((await owner.call('/preview-sessions','POST',{versionId:version.id,confirmed:true})).status,404);
      await owner.ok('/operator/settings/game-version-review','PUT',{enabled:true,reason:'운영자 검수 미리보기 확인'});
      assert.equal((await owner.ok<AppSessionView>('/preview-sessions','POST',{versionId:version.id,confirmed:true})).isPreview,true);
      await owner.ok('/operator/settings/game-version-review','PUT',{enabled:false,reason:'첫 버전 기본값으로 복귀'});
      assert.equal((await bob.call(`/app-sessions/${preview.id}`)).status,403);assert.equal((await fetch(preview.documentUrl)).status,200);
      const record=(await db.pool.query('SELECT review_status FROM versions WHERE id=$1',[version.id])).rows[0];assert.equal(record?.review_status,'not_submitted');assert.equal((await guest.call(`/store/apps/${draft.id}`)).status,404);
      await consent(alice,memo.id);const published=await alice.ok<AppSessionView>('/app-sessions','POST',{appId:memo.id});const sameAppPreview=await alice.ok<AppSessionView>('/preview-sessions','POST',{versionId:memoVersion,confirmed:true});assert.notEqual(sameAppPreview.appUserId,published.appUserId);
      await consent(alice,external.id);const externalLive=await alice.ok<AppSessionView>('/app-sessions','POST',{appId:external.id});
      const externalVersion=(await db.pool.query('SELECT current_version_id FROM apps WHERE id=$1',[external.id])).rows[0]?.current_version_id as string;
      const externalPreview=await alice.ok<AppSessionView>('/preview-sessions','POST',{versionId:externalVersion,confirmed:true});externalLiveUserId=externalLive.appUserId;externalPreviewUserId=externalPreview.appUserId;assert.notEqual(externalPreviewUserId,externalLiveUserId);
      await alice.ok(`/developer/apps/${draft.id}/closure-requests`,'POST',{});await owner.ok(`/operator/apps/${draft.id}/closure-confirmations`,'POST',{reason:'미리보기 시험 정리'});assert.equal((await alice.call(`/app-sessions/${preview.id}`)).status,403);
    });
    async function consent(client:Client,id:string):Promise<void>{const info=await client.ok<{fingerprint:string}>(`/apps/${id}/consent`);await client.ok(`/me/app-consents/${id}`,'PUT',{fingerprint:info.fingerprint});}
    let memoSession:AppSessionView,externalSession:AppSessionView;
    await t.test('동의 전 실행 거부·실행별 자원·계정 격리',async()=>{
      assert.equal((await bob.call('/app-sessions','POST',{appId:memo.id})).status,409);await consent(bob,memo.id);await consent(bob,external.id);
      memoSession=await bob.ok<AppSessionView>('/app-sessions','POST',{appId:memo.id});externalSession=await bob.ok<AppSessionView>('/app-sessions','POST',{appId:external.id});
      assert.notEqual(memoSession.appUserId,externalSession.appUserId);assert.notEqual(memoSession.appUserId,bobUser.id);
      // connect-src: the declared external origins plus only this session's own asset folder, so
      // engines can fetch their .pck/.wasm/.data files; no other session, version or game.
      const connectSrc=async(session:AppSessionView):Promise<string>=>/connect-src ([^;]*);/.exec((await fetch(session.documentUrl)).headers.get('content-security-policy')??'')?.[1]??'';
      const ownFolder=(session:AppSessionView):string=>new URL('./',session.documentUrl).toString();
      assert.equal(await connectSrc(externalSession),`${ownFolder(externalSession)} http://localhost:4320`);
      assert.equal(await connectSrc(memoSession),ownFolder(memoSession));
      assert.match(ownFolder(memoSession),new RegExp(`/apps/${memoSession.id}/${memoSession.versionId}/[^/]+/$`));
      assert.equal((await alice.call(`/app-sessions/${memoSession.id}`)).status,403);
      const asset=await fetch(memoSession.documentUrl);assert.equal(asset.status,200);assert.match(asset.headers.get('content-security-policy')??'',/sandbox allow-scripts/);
      // DEC-0266 2: no scheme-only or ws(s) source that would let a game open a WebSocket; WebRTC block for browsers that support it.
      const runCsp=(await fetch(externalSession.documentUrl)).headers.get('content-security-policy')??'';assert.match(runCsp,/; webrtc 'block';/);assert.doesNotMatch(runCsp,/wss?:|'self'|\*/);
      const encodedAsset=new URL('./'+encodeURIComponent('한글 폴더')+'/'+encodeURIComponent('시험 파일.JS'),memoSession.documentUrl);const script=await fetch(encodedAsset);assert.equal(script.status,200);assert.match(script.headers.get('content-type')??'',/^text\/javascript/);assert.equal(await script.text(),'globalThis.assetBoundary = "encoded-path";');
      assert.equal((await fetch(memoSession.documentUrl.replace(/\/\d+\.[A-Za-z0-9_-]+\//,'/bad/'))).status,403);
      await bob.ok(`/me/apps/${memo.id}`,'PUT',{});
    });
    let serverSecret='';
    await t.test('서버 자격·PKCE·단회 코드·다른 앱 권한 거부',async()=>{
      const credentials=await alice.ok<{secret:string}>(`/developer/apps/${external.id}/credentials`,'POST',{});serverSecret=credentials.secret;
      const verifier=secret(),challenge=createHash('sha256').update(verifier).digest('base64url');const code=await bob.ok<{code:string}>(`/app-sessions/${externalSession!.id}/authorization-codes`,'POST',{challenge});
      const basic={Authorization:`Basic ${Buffer.from(`${external.id}:${serverSecret}`).toString('base64')}`};
      assert.equal((await guest.call('/app-auth/exchange','POST',{code:code.code,verifier:secret()},basic)).status,401);
      const token=await guest.ok<{token:string;appUserId:string}>('/app-auth/exchange','POST',{code:code.code,verifier},basic);assert.equal(token.appUserId,externalSession!.appUserId);
      assert.equal((await guest.call('/app-auth/exchange','POST',{code:code.code,verifier},basic)).status,401);
      assert.equal((await guest.ok<{active:boolean}>('/app-auth/introspect','POST',{token:token.token},basic)).active,true);
      await bob.ok(`/me/app-consents/${external.id}`,'DELETE');assert.equal((await guest.ok<{active:boolean}>('/app-auth/introspect','POST',{token:token.token},basic)).active,false);
      await consent(bob,external.id);assert.equal((await bob.call(`/app-sessions/${externalSession!.id}`)).status,403);
      externalSession=await bob.ok<AppSessionView>('/app-sessions','POST',{appId:external.id});
    });
    async function appState(appId:string,status:string):Promise<void>{const all=await owner.ok<Array<{id:string;revision:number}>>('/operator/apps');await owner.ok(`/operator/apps/${appId}/availability`,'PUT',{status,reason:'정책 시험',revision:all.find(a=>a.id===appId)!.revision});}
    await t.test('운영자 게임 중지는 한 종류: 운영자만·사유 필수·새 실행과 먼저 플레이 거부·발급한 실행 권한 종료·공개 응답은 없는 게임과 같음·해제는 공개 조건 재확인 (DEC-0253·0254·0255·0259)',async()=>{
      type Stop={status:string;reason?:string;revision:number};
      const revision=async(id:string):Promise<number>=>(await db.pool.query<{revision:number}>('SELECT revision FROM apps WHERE id=$1',[id])).rows[0]!.revision;
      const availability=async(id:string):Promise<string>=>(await db.pool.query<{availability:string}>('SELECT availability FROM apps WHERE id=$1',[id])).rows[0]!.availability;
      const stop=async(client:Client,id:string,data:Partial<Stop>):Promise<Result>=>client.call(`/operator/apps/${id}/availability`,'PUT',{revision:await revision(id),...data});
      const missing='00000000-0000-4000-8000-000000000000';
      const answer=async(path:string):Promise<[number,Record<string,unknown>]>=>{const result=await guest.call(path);return [result.status,result.data];};
      assert.equal((await guest.call(`/games/${memo.id}`)).status,200);
      // 1) Only operators stop or unstop; the owner and other members are refused and nothing changes (DEC-0253 5, DEC-0255 5).
      assert.equal((await stop(guest,memo.id,{status:'stopped',reason:'방문자 중지'})).status,401);
      for(const client of [alice,bob]){const refused=await stop(client,memo.id,{status:'stopped',reason:'권한 없는 중지'});assert.equal(refused.status,403);assert.equal(refused.data.code,'OPERATOR_REQUIRED');}
      // 2) The former two kinds are refused, not mapped; a stop without a reason is refused (DEC-0255 1).
      for(const status of ['normal_suspended','emergency_suspended']){const old=await stop(owner,memo.id,{status,reason:'예전 중지 종류'});assert.equal(old.status,400);assert.equal(old.data.code,'STOP_KIND_REMOVED');}
      for(const reason of [undefined,'','   '])assert.equal((await stop(owner,memo.id,{status:'stopped',...(reason===undefined?{}:{reason})})).status,400,JSON.stringify(reason));
      assert.equal(await availability(memo.id),'allowed');assert.equal((await bob.call(`/app-sessions/${memoSession!.id}`)).status,200);
      // Issued grants to end: Bob's open play of memo and an exchanged token of the external game.
      const verifier=secret(),code=await bob.ok<{code:string}>(`/app-sessions/${externalSession!.id}/authorization-codes`,'POST',{challenge:createHash('sha256').update(verifier).digest('base64url')});
      const basic={Authorization:`Basic ${Buffer.from(`${external.id}:${serverSecret}`).toString('base64')}`};
      const token=await guest.ok<{token:string}>('/app-auth/exchange','POST',{code:code.code,verifier},basic);
      const unusedCode=await bob.ok<{code:string}>(`/app-sessions/${externalSession!.id}/authorization-codes`,'POST',{challenge:createHash('sha256').update(secret()).digest('base64url')});
      // 3) The operator stops with a reason.
      const stopped=await owner.ok<{availability:string;public:boolean}>(`/operator/apps/${memo.id}/availability`,'PUT',{status:'stopped',reason:'운영 시험 중지 사유',revision:await revision(memo.id)});
      assert.deepEqual(stopped,{ok:true,availability:'stopped',public:false});
      await owner.ok(`/operator/apps/${external.id}/availability`,'PUT',{status:'stopped',reason:'외부 게임 중지',revision:await revision(external.id)});
      assert.equal((await stop(owner,memo.id,{status:'stopped',reason:'두 번 중지'})).data.code,'ALREADY_STOPPED');
      // 4) Issued run grants end at once: the play check, game files, app tokens and unused codes (DEC-0253 2).
      assert.equal((await bob.call(`/app-sessions/${memoSession!.id}`)).status,403);assert.equal((await fetch(memoSession!.documentUrl)).status,403);
      assert.equal((await guest.ok<{active:boolean}>('/app-auth/introspect','POST',{token:token.token},basic)).active,false);
      assert.equal((await guest.call('/app-auth/exchange','POST',{code:unusedCode.code,verifier},basic)).status,401);
      assert.equal((await db.pool.query("SELECT count(*)::int AS n FROM app_sessions WHERE app_id=ANY($1::uuid[]) AND status='active'",[[memo.id,external.id]])).rows[0]?.n,0);
      // 5) No new grant through the play button, share URL or API, and no owner preview of any version (DEC-0253 3, DEC-0259 3).
      assert.equal((await bob.call('/app-sessions','POST',{appId:memo.id})).status,403);assert.equal((await bob.call(`/apps/${memo.id}/consent`)).status,403);
      const preview=await alice.call('/preview-sessions','POST',{versionId:memoVersion,confirmed:true});assert.equal(preview.status,409);assert.equal(preview.data.code,'PREVIEW_BLOCKED');
      const mine=await bob.ok<Array<{id:string;available:boolean}>>('/me/apps');assert.equal(mine.find(a=>a.id===memo.id)?.available,false,'내 앱 목록에는 남고 실행만 막힘');
      // 6) Public reads answer exactly like a missing game; the reason never appears (DEC-0254).
      assert.deepEqual(await answer(`/games/${memo.id}`),await answer(`/games/${missing}`));
      assert.deepEqual(await answer(`/store/apps/${memo.id}`),await answer(`/store/apps/${missing}`));
      assert.equal((await guest.ok<Array<{id:string}>>('/games')).some(item=>item.id===memo.id),false);
      assert.equal((await bob.ok<Array<{id:string}>>(`/games?q=${encodeURIComponent('로컬 메모')}`)).some(item=>item.id===memo.id),false);
      for(const path of [`/games/${memo.id}`,'/games','/store/apps',`/store/apps/${memo.id}`])assert.equal(JSON.stringify((await bob.call(path)).data).includes('운영 시험 중지 사유'),false,path);
      // 7) The owner and operators see the reason; operators also see the history (DEC-0255 2-3).
      type Managed={id:string;availability:string;stopReason:string|null};
      assert.equal((await alice.ok<Managed[]>('/developer/apps')).find(item=>item.id===memo.id)?.stopReason,'운영 시험 중지 사유');
      type Found={id:string;availability:string;public:boolean;stopReason:string|null;history:Array<{status:string;reason:string;actorId:string}>};
      assert.equal((await bob.call('/operator/games')).status,403);
      const found=await owner.ok<Found[]>(`/operator/games?q=${memo.id}`);assert.equal(found.length,1);
      assert.deepEqual([found[0]!.availability,found[0]!.public,found[0]!.stopReason],['stopped',false,'운영 시험 중지 사유']);
      assert.deepEqual([found[0]!.history[0]!.status,found[0]!.history[0]!.actorId],['stopped',ownerUser.id]);
      assert.ok((await owner.ok<Found[]>('/operator/games?q=%EB%A1%9C%EC%BB%AC')).some(item=>item.id===memo.id),'이름 일부로 찾음');
      // 8) While stopped the owner may upload a version but not publish; nothing is deleted (DEC-0253 4, DEC-0259 3-4).
      const fixed=await upload(alice,memo.id);assert.ok(await workOnce(db,cfg));
      const refusedRelease=await alice.call(`/developer/apps/${memo.id}/releases`,'POST',{versionId:fixed.id,revision:await revision(memo.id)});assert.equal(refusedRelease.data.code,'PUBLICATION_BLOCKED');
      assert.equal((await db.pool.query<{current_version_id:string}>('SELECT current_version_id FROM apps WHERE id=$1',[memo.id])).rows[0]?.current_version_id,memoVersion);
      assert.equal((await db.pool.query("SELECT count(*)::int AS n FROM consents WHERE app_id=$1 AND revoked_at IS NULL",[memo.id])).rows[0]?.n,2);
      // 9) Unstopping: the owner cannot; the operator can, and the game returns because it still meets the publication conditions.
      assert.equal((await stop(alice,memo.id,{status:'allowed',reason:'소유자 해제'})).status,403);
      const lifted=await owner.ok<{public:boolean}>(`/operator/apps/${memo.id}/availability`,'PUT',{status:'allowed',reason:'문제 해결 확인',revision:await revision(memo.id)});assert.equal(lifted.public,true);
      assert.equal((await guest.ok<{version:string}>(`/games/${memo.id}`)).version,'1','중지 전 공개 버전이 돌아옴');
      assert.equal((await stop(owner,memo.id,{status:'allowed',reason:'두 번 해제'})).data.code,'NOT_STOPPED');
      assert.equal((await bob.call(`/app-sessions/${memoSession!.id}`)).status,403,'끊은 실행 권한은 되살아나지 않음');
      memoSession=await bob.ok<AppSessionView>('/app-sessions','POST',{appId:memo.id});
      // 10) If the owner stopped publishing during the stop, unstopping does not make it public (DEC-0254 5).
      await owner.ok(`/operator/apps/${memo.id}/availability`,'PUT',{status:'stopped',reason:'다시 중지',revision:await revision(memo.id)});
      await alice.ok(`/developer/apps/${memo.id}/publication`,'PUT',{published:false,revision:await revision(memo.id)});
      assert.equal((await owner.ok<{public:boolean}>(`/operator/apps/${memo.id}/availability`,'PUT',{status:'allowed',reason:'해제',revision:await revision(memo.id)})).public,false);
      assert.equal((await guest.call(`/games/${memo.id}`)).status,404);
      await alice.ok(`/developer/apps/${memo.id}/publication`,'PUT',{published:true,versionId:memoVersion,revision:await revision(memo.id)});
      assert.equal((await guest.call(`/games/${memo.id}`)).status,200);
      memoSession=await bob.ok<AppSessionView>('/app-sessions','POST',{appId:memo.id});
      // 11) Migration: a game left in a former stop kind becomes `stopped` and its open plays end; old values are refused afterwards.
      await db.pool.query('ALTER TABLE apps DROP CONSTRAINT apps_availability_check');
      await db.pool.query("UPDATE apps SET availability='normal_suspended' WHERE id=$1",[memo.id]);
      await db.migrate();await db.migrate();
      assert.equal(await availability(memo.id),'stopped');assert.equal((await bob.call(`/app-sessions/${memoSession.id}`)).status,403);
      await assert.rejects(db.pool.query("UPDATE apps SET availability='emergency_suspended' WHERE id=$1",[memo.id]));
      assert.equal((await alice.ok<Managed[]>('/developer/apps')).find(item=>item.id===memo.id)?.stopReason,'다시 중지','이전 기록의 사유를 그대로 보여 줌');
      await owner.ok(`/operator/apps/${memo.id}/availability`,'PUT',{status:'allowed',reason:'이전 중지 해제',revision:await revision(memo.id)});
      memoSession=await bob.ok<AppSessionView>('/app-sessions','POST',{appId:memo.id});
      await owner.ok(`/operator/apps/${external.id}/availability`,'PUT',{status:'allowed',reason:'외부 게임 해제',revision:await revision(external.id)});
      externalSession=await bob.ok<AppSessionView>('/app-sessions','POST',{appId:external.id});
    });
    await t.test('계정 이용 정지: 사유·이력·올리기·내 게임·플레이 차단, 그 회원의 공개 게임은 그대로, 해제해도 게임 중지는 유지 (DEC-0271)',async()=>{
      const revision=async(id:string):Promise<number>=>(await db.pool.query<{revision:number}>('SELECT revision FROM apps WHERE id=$1',[id])).rows[0]!.revision;
      const suspend=(id:string,data:Record<string,unknown>):Promise<Result>=>owner.call(`/operator/users/${id}/availability`,'PUT',data);
      assert.equal((await alice.call(`/operator/users/${bobUser.id}/availability`,'PUT',{status:'suspended',reason:'권한 없음'})).status,403);
      assert.equal((await suspend(aliceUser.id,{status:'suspended'})).status,400);assert.equal((await suspend(aliceUser.id,{status:'suspended',reason:'  '})).status,400);
      await owner.ok(`/operator/users/${aliceUser.id}/availability`,'PUT',{status:'suspended',reason:'계정 정지 사유'});
      assert.equal((await suspend(aliceUser.id,{status:'suspended',reason:'두 번'})).data.code,'ALREADY_SUSPENDED');
      // Upload, my games, preview and play are all refused.
      assert.equal((await alice.call(`/developer/apps/${memo.id}/version-uploads`,'POST',gameInput())).status,403);
      assert.equal((await alice.call('/developer/apps')).status,403);
      assert.equal((await alice.call('/preview-sessions','POST',{versionId:memoVersion,confirmed:true})).status,403);
      assert.equal((await alice.call('/app-sessions','POST',{appId:external.id})).status,403);
      // Their games stay public and playable by others; data is kept.
      assert.equal((await guest.call(`/games/${memo.id}`)).status,200);await bob.ok(`/app-sessions/${memoSession!.id}`);
      await bob.ok('/app-sessions','POST',{appId:memo.id});
      assert.equal((await db.pool.query("SELECT count(*)::int AS n FROM apps WHERE owner_id=$1 AND availability='allowed' AND deleted_at IS NULL",[aliceUser.id])).rows[0]!.n>0,true);
      // Operators see the status, the reason and the history.
      type Member={id:string;status:string;suspendReason:string|null;history:Array<{status:string;reason:string}>};
      assert.equal((await bob.call('/operator/members')).status,403);
      const found=(await owner.ok<Member[]>(`/operator/members?q=${aliceUser.id}`))[0]!;
      assert.deepEqual([found.status,found.suspendReason,found.history[0]!.status,found.history[0]!.reason],['suspended','계정 정지 사유','suspended','계정 정지 사유']);
      // A game stopped separately stays stopped after the account is unsuspended.
      await owner.ok(`/operator/apps/${memo.id}/availability`,'PUT',{status:'stopped',reason:'정지 회원의 게임 중지',revision:await revision(memo.id)});
      assert.equal((await guest.call(`/games/${external.id}`)).status,200,'그 게임만 중지');
      await owner.ok(`/operator/users/${aliceUser.id}/availability`,'PUT',{status:'active',reason:'정지 해제'});await alice.login('alice');
      await alice.ok('/developer/apps');
      assert.equal((await db.pool.query<{availability:string}>('SELECT availability FROM apps WHERE id=$1',[memo.id])).rows[0]!.availability,'stopped');
      const after=(await owner.ok<Member[]>(`/operator/members?q=${aliceUser.id}`))[0]!;
      assert.deepEqual([after.status,after.suspendReason,after.history.map(entry=>entry.status).slice(0,2)],['active',null,['active','suspended']]);
      await owner.ok(`/operator/apps/${memo.id}/availability`,'PUT',{status:'allowed',reason:'중지 해제',revision:await revision(memo.id)});
      memoSession=await bob.ok<AppSessionView>('/app-sessions','POST',{appId:memo.id});
    });
    await t.test('사용자 정지와 앱 소유자 정지 분리·이전 로그인 부활 방지',async()=>{
      await owner.ok(`/operator/users/${aliceUser.id}/availability`,'PUT',{status:'suspended',reason:'계정 정지 시험'});await bob.ok(`/app-sessions/${externalSession!.id}`);
      assert.equal((await alice.call('/developer/apps','POST',{name:'정지 중 등록'})).status,403);
      assert.equal((await alice.call('/developer/apps')).status,403);await owner.ok(`/operator/users/${aliceUser.id}/availability`,'PUT',{status:'active',reason:'해제'});
      assert.equal((await alice.call('/developer/apps')).status,403);await alice.login('alice');await alice.ok('/developer/apps');
      await owner.ok(`/operator/users/${bobUser.id}/availability`,'PUT',{status:'suspended',reason:'사용자 정지'});assert.equal((await bob.call(`/app-sessions/${externalSession!.id}`)).status,403);
      await owner.ok(`/operator/users/${bobUser.id}/availability`,'PUT',{status:'active',reason:'해제'});await bob.login('bob');assert.equal((await bob.call(`/app-sessions/${externalSession!.id}`)).status,403);
      assert.equal((await owner.call(`/operator/users/${ownerUser.id}/availability`,'PUT',{status:'suspended',reason:'마지막 운영자'})).status,409);
    });
    await t.test('공개 요청 재전송은 이후 공개 중단을 취소하지 않음',async()=>{
      const apps=await alice.ok<Array<{id:string;revision:number}>>('/developer/apps');const revision=apps.find(a=>a.id===memo.id)!.revision;
      await alice.ok(`/developer/apps/${memo.id}/releases`,'POST',{versionId:memoVersion,revision},{'idempotency-key':'retry-release-once'});
      await alice.ok(`/developer/apps/${memo.id}/publication`,'PUT',{published:false,revision:revision+1});
      await alice.ok(`/developer/apps/${memo.id}/releases`,'POST',{versionId:memoVersion,revision},{'idempotency-key':'retry-release-once'});
      assert.equal((await alice.ok<Array<{id:string;published:boolean}>>('/developer/apps')).find(a=>a.id===memo.id)?.published,false);
    });
    await t.test('서로 다른 계정 합병 금지·마지막 로그인 해제 금지',async()=>{
      await alice.ok('/test/link','POST',{provider:'github',subject:'alice'});
      assert.equal((await bob.call('/test/link','POST',{provider:'github',subject:'alice'})).status,409);
      await alice.ok('/me/login-identities/github','DELETE');assert.equal((await alice.call('/me/login-identities/google','DELETE')).status,403);
    });
    await t.test('두 로그인 수단의 동시 해제에서 하나의 수단과 성공 세션을 보존',async()=>{
      await alice.ok('/test/link','POST',{provider:'github',subject:'alice'});
      const google=new Client(base),github=new Client(base);assert.equal((await google.login('alice','google')).id,aliceUser.id);assert.equal((await github.login('alice','github')).id,aliceUser.id);
      const outcomes=await Promise.all([google.call('/me/login-identities/github','DELETE'),github.call('/me/login-identities/google','DELETE')]);
      assert.equal(outcomes.filter(result=>result.status===200).length,1);assert.equal(outcomes.filter(result=>result.status===401||result.status===403).length,1);
      const identities=(await db.pool.query<{provider:string}>('SELECT provider FROM identities WHERE user_id=$1',[aliceUser.id])).rows;assert.equal(identities.length,1);
      assert.equal((await alice.login('alice',identities[0]!.provider)).id,aliceUser.id);
    });
    await t.test('공개와 운영 중지가 같은 revision으로 경합하면 한 요청만 반영',async()=>{
      const before=(await alice.ok<Array<{id:string;revision:number}>>('/developer/apps')).find(app=>app.id===memo.id)!;
      const outcomes=await Promise.all([alice.call(`/developer/apps/${memo.id}/releases`,'POST',{versionId:memoVersion,revision:before.revision}),owner.call(`/operator/apps/${memo.id}/availability`,'PUT',{status:'stopped',reason:'공개와 중지 경합',revision:before.revision})]);
      assert.deepEqual(outcomes.map(result=>result.status).sort(),[200,409]);
      const after=(await owner.ok<Array<{id:string;revision:number;availability:string;published:boolean}>>('/operator/apps')).find(app=>app.id===memo.id)!;assert.equal(after.revision,before.revision+1);
      if(outcomes[0]!.status===200){assert.equal(after.published,true);assert.equal(after.availability,'allowed');}
      else{assert.equal(after.availability,'stopped');await appState(memo.id,'allowed');}
    });
    await t.test('게임 신고는 받지 않음: 신고 접수·내 신고·운영자 신고 처리 경로 없음 (DEC-0256)',async()=>{
      for(const [client,path,method,data] of [
        [bob,`/apps/${external.id}/reports`,'POST',{reason:'시험 신고'}],
        [bob,'/me/reports','GET',undefined],
        [owner,'/operator/reports','GET',undefined],
        [owner,`/operator/reports/${external.id}/decisions`,'POST',{status:'resolved',reason:'검토 완료'}],
      ] as Array<[Client,string,string,unknown]>){const result=await client.call(path,method,data);assert.equal(result.status,404,`${method} ${path}`);assert.equal(result.data.code,'NOT_FOUND');}
      assert.equal((await db.pool.query('SELECT count(*)::int AS n FROM reports')).rows[0]?.n,0);assert.equal((await guest.call(`/store/apps/${external.id}`)).status,200);
    });
    let lookupSecret='';
    await t.test('탈퇴·외부 삭제 처리·조회 전용 자격·새 계정 격리',async()=>{
      const ownerReceipt=await alice.ok<{receiptId:string;lookupSecret:string}>('/me/withdrawal/prepare','POST',{});
      externalSession=await bob.ok<AppSessionView>('/app-sessions','POST',{appId:external.id});
      assert.equal((await bob.call('/me/withdrawal','POST',{confirmed:true,receiptId:ownerReceipt.receiptId})).status,409);
      const receipt=await bob.ok<{receiptId:string;lookupSecret:string}>('/me/withdrawal/prepare','POST',{});lookupSecret=receipt.lookupSecret;
      assert.equal((await guest.ok<{platformStatus:string}>('/withdrawal-status','GET',undefined,{Authorization:`Bearer ${lookupSecret}`})).platformStatus,'not_requested');
      // Deliberately discard the final response body: the lookup credential was safely obtained before withdrawal.
      const preview = await bob.ok<{personalProjects: number}>('/me/withdrawal');
      assert.equal(preview.personalProjects,1);
      const finalResponse=await fetch(base+'/me/withdrawal',{method:'POST',headers:{cookie:bob.cookie,'x-csrf-token':bob.csrf,'content-type':'application/json'},body:JSON.stringify({confirmed:true,personalProjects:preview.personalProjects,receiptId:receipt.receiptId})});assert.equal(finalResponse.status,200);await finalResponse.body?.cancel();
      assert.equal((await bob.call('/me')).status,401);assert.equal((await guest.call('/me','GET',undefined,{Authorization:`Bearer ${lookupSecret}`})).status,401);
      await workOnce(db,cfg);const status=await guest.ok<{platformStatus:string;external:unknown[]}>('/withdrawal-status','GET',undefined,{Authorization:`Bearer ${lookupSecret}`});assert.equal(status.platformStatus,'completed');assert.equal(status.external.length,1);
      const requests=await alice.ok<Array<{id:string;appUserId:string}>>('/developer/deletion-requests');assert.equal(requests[0]!.appUserId,externalSession.appUserId);
      await alice.ok(`/developer/deletion-requests/${requests[0]!.id}/results`,'POST',{status:'developer_reported_completed',note:'시험 데이터 삭제 결과 등록'});
      const next=await bob.login('bob');assert.notEqual(next.id,bobUser.id);await consent(bob,external.id);const nextSession=await bob.ok<AppSessionView>('/app-sessions','POST',{appId:external.id});assert.notEqual(nextSession.appUserId,externalSession.appUserId);
      assert.equal((await alice.ok<Array<{appUserId:string}>>('/developer/deletion-requests'))[0]!.appUserId,externalSession.appUserId);
    });
    await t.test('과거 승인 취소 기록은 게임 등록·재공개를 막지 않음·종료 요청 허용 (DEC-0180)',async()=>{
      await owner.ok(`/operator/developers/${aliceUser.id}/revoke`,'POST',{reason:'시험 취소'});
      const extra=await alice.ok<{id:string}>('/developer/apps','POST',{name:'취소 뒤 등록'});
      const list=await alice.ok<Array<{id:string;revision:number}>>('/developer/apps');const current=list.find(a=>a.id===external.id)!;
      await alice.ok(`/developer/apps/${external.id}/publication`,'PUT',{published:false,revision:current.revision});await alice.ok(`/developer/apps/${external.id}/publication`,'PUT',{published:true,revision:current.revision+1});
      await alice.ok(`/developer/apps/${extra.id}/closure-requests`,'POST',{});await owner.ok(`/operator/apps/${extra.id}/closure-confirmations`,'POST',{reason:'소유자 요청 확인'});
      await alice.ok(`/developer/apps/${external.id}/closure-requests`,'POST',{});await owner.ok(`/operator/apps/${external.id}/closure-confirmations`,'POST',{reason:'소유자 요청 확인'});
      await alice.ok(`/developer/apps/${memo.id}/closure-requests`,'POST',{});await owner.ok(`/operator/apps/${memo.id}/closure-confirmations`,'POST',{reason:'소유자 요청 확인'});
      const preview = await alice.ok<{personalProjects: number}>('/me/withdrawal');
      assert.equal(preview.personalProjects,1);
      const receipt=await alice.ok<{receiptId:string;lookupSecret:string}>('/me/withdrawal/prepare','POST',{});const result=await alice.ok<{status:string;lookupSecret?:string;deletedGames:number}>('/me/withdrawal','POST',{confirmed:true,personalProjects:preview.personalProjects,receiptId:receipt.receiptId});assert.equal(result.status,'withdrawn');assert.equal(result.lookupSecret,undefined);
      // DEC-0272 2: games closed under the old rule are deleted with the withdrawal as well.
      assert.ok(result.deletedGames>0);assert.equal((await db.pool.query('SELECT count(*)::int AS n FROM apps WHERE owner_id=$1 AND deleted_at IS NULL',[aliceUser.id])).rows[0]?.n,0);
      const deletionIds=(await db.pool.query<{app_user_id:string}>('SELECT d.app_user_id FROM deletion_requests d JOIN withdrawals w ON w.id=d.withdrawal_id WHERE w.user_id=$1 AND d.app_id=$2',[aliceUser.id,external.id])).rows.map(r=>r.app_user_id).sort();assert.deepEqual(deletionIds,[externalLiveUserId,externalPreviewUserId].sort());
    });
    await t.test('만료된 삭제 조회 자격·소진된 worker lease 처리',async()=>{
      await db.pool.query("UPDATE withdrawals SET expires_at=now()-interval '1 second' WHERE secret_hash=$1",[hash(lookupSecret)]);assert.equal((await guest.call('/withdrawal-status','GET',undefined,{Authorization:`Bearer ${lookupSecret}`})).status,404);
      await db.pool.query("UPDATE bundle_jobs SET status='running',attempts=3,lease_until=now()-interval '1 second' WHERE version_id=$1",[memoVersion]);await workOnce(db,cfg);
      assert.equal((await db.pool.query('SELECT status FROM bundle_jobs WHERE version_id=$1',[memoVersion])).rows[0]?.status,'failed');
    });
    await t.test('네이티브 단회 코드·PKCE·bootstrap 재사용 차단',async()=>{
      const me=await bob.ok<UserView>('/me'),verifier=secret(),code=secret();await db.pool.query("INSERT INTO native_codes(hash,user_id,provider,provider_subject,challenge,expires_at) VALUES($1,$2,'google','trial:bob',$3,now()+interval '1 minute')",[hash(code),me.id,createHash('sha256').update(verifier).digest('base64url')]);
      assert.equal((await guest.call('/auth/native/exchange','POST',{code,verifier:secret()})).status,401);
      const value=await guest.ok<{bootstrapTicket:string}>('/auth/native/exchange','POST',{code,verifier});assert.equal((await guest.call('/auth/native/exchange','POST',{code,verifier})).status,401);
      assert.equal((await guest.call('/auth/native/bootstrap','POST',{ticket:value.bootstrapTicket})).status,303);assert.equal((await guest.call('/auth/native/bootstrap','POST',{ticket:value.bootstrapTicket})).status,401);
    });
    async function nativeCode(client:Client,provider='google',bindSource=true):Promise<{code:string;verifier:string}>{
      const me=await client.ok<UserView>('/me');const identity=(await db.pool.query<{subject:string}>('SELECT subject FROM identities WHERE user_id=$1 AND provider=$2',[me.id,provider])).rows[0]!;
      const verifier=secret(),code=secret(),source=bindSource?hash(client.cookie.slice('zm_session='.length)):null;
      await db.pool.query("INSERT INTO native_codes(hash,user_id,provider,provider_subject,source_session,challenge,expires_at) VALUES($1,$2,$3,$4,$5,$6,now()+interval '1 minute')",[hash(code),me.id,provider,identity.subject,source,createHash('sha256').update(verifier).digest('base64url')]);return {code,verifier};
    }
    await t.test('제공자 해제 후 네이티브 코드·미사용 bootstrap으로 로그인하지 못함',async()=>{
      await bob.ok('/test/link','POST',{provider:'github',subject:'bob'});
      const oldCode=await nativeCode(bob,'github'),toExchange=await nativeCode(bob,'github');
      const ticket=await guest.ok<{bootstrapTicket:string}>('/auth/native/exchange','POST',toExchange);
      await bob.ok('/me/login-identities/github','DELETE');
      assert.equal((await guest.call('/auth/native/exchange','POST',oldCode)).status,401);
      assert.equal((await guest.call('/auth/native/bootstrap','POST',{ticket:ticket.bootstrapTicket})).status,401);
      await bob.ok('/test/link','POST',{provider:'github',subject:'bob'});
      try{
        assert.equal((await guest.call('/auth/native/exchange','POST',oldCode)).status,401,'같은 제공자를 다시 연결해도 해제 전 코드를 복구하지 않는다');
        assert.equal((await guest.call('/auth/native/bootstrap','POST',{ticket:ticket.bootstrapTicket})).status,401,'다시 연결해도 해제 전 bootstrap을 복구하지 않는다');
      }finally{await bob.ok('/me/login-identities/github','DELETE');}
    });
    await t.test('원본 웹 세션 로그아웃 후 네이티브 연결 코드·bootstrap 거부',async()=>{
      await bob.login('bob');const oldCode=await nativeCode(bob),toExchange=await nativeCode(bob);
      const ticket=await guest.ok<{bootstrapTicket:string}>('/auth/native/exchange','POST',toExchange);
      await bob.ok('/logout','POST',{});
      assert.equal((await guest.call('/auth/native/exchange','POST',oldCode)).status,401);
      assert.equal((await guest.call('/auth/native/bootstrap','POST',{ticket:ticket.bootstrapTicket})).status,401);
      await bob.login('bob');
    });
    await t.test('정지 중 생성한 네이티브 세션은 해제 뒤에도 재인증 전 제한 유지',async()=>{
      const me=await bob.ok<UserView>('/me');const nativeBrowser=new Client(base);
      await owner.ok(`/operator/users/${me.id}/availability`,'PUT',{status:'suspended',reason:'네이티브 정지 경계 시험'});
      // Model a fresh provider proof received while suspended, not an old credential issued before suspension.
      const code=await nativeCode(bob,'google',false);const ticket=await guest.ok<{bootstrapTicket:string}>('/auth/native/exchange','POST',code);
      assert.equal((await nativeBrowser.call('/auth/native/bootstrap','POST',{ticket:ticket.bootstrapTicket})).status,303);
      const suspended=await nativeBrowser.ok<UserView>('/me');nativeBrowser.csrf=suspended.csrf;assert.equal(suspended.status,'suspended');assert.equal(suspended.requiresReauth,true);
      assert.equal((await nativeBrowser.call('/me/apps')).status,403);
      await owner.ok(`/operator/users/${me.id}/availability`,'PUT',{status:'active',reason:'네이티브 정지 해제 시험'});
      assert.equal((await nativeBrowser.ok<UserView>('/me')).requiresReauth,true);assert.equal((await nativeBrowser.call('/me/apps')).status,403);
      await nativeBrowser.ok('/test/reauth','POST',{provider:'google'});const reauthenticated=await nativeBrowser.ok<UserView>('/me');assert.equal(reauthenticated.requiresReauth,false);
      await bob.login('bob');
    });
    await t.test('정지 전에 발급한 미사용 네이티브 코드·티켓은 정지 해제로 부활하지 않음',async()=>{
      const me=await bob.ok<UserView>('/me');const oldCode=await nativeCode(bob),oldSigninCode=await nativeCode(bob,'google',false),toExchange=await nativeCode(bob);
      const ticket=await guest.ok<{bootstrapTicket:string}>('/auth/native/exchange','POST',toExchange);
      await owner.ok(`/operator/users/${me.id}/availability`,'PUT',{status:'suspended',reason:'미사용 네이티브 인증 철회 시험'});
      await owner.ok(`/operator/users/${me.id}/availability`,'PUT',{status:'active',reason:'정지 해제 후 새 인증 필요'});
      try{
        assert.equal((await guest.call('/auth/native/exchange','POST',oldCode)).status,401);
        assert.equal((await guest.call('/auth/native/exchange','POST',oldSigninCode)).status,401);
        assert.equal((await guest.call('/auth/native/bootstrap','POST',{ticket:ticket.bootstrapTicket})).status,401);
      }finally{await bob.login('bob');}
    });
    await t.test('네이티브 연결 시작 표의 단회 소비·원본 세션 결합 (제공자 URL은 따라가지 않음)',async()=>{
      const challenge=createHash('sha256').update(secret()).digest('base64url');
      const prepared=await bob.ok<{startUrl:string}>('/auth/native/prepare','POST',{provider:'google',intent:'reauth',challenge});
      const url=new URL(prepared.startUrl),route=url.pathname.replace(/^\/v1/,'')+url.search;
      const start=await guest.call(route);assert.equal(start.status,302);assert.equal(new URL(start.response.headers.get('location')!).origin,'https://accounts.google.com');
      assert.equal((await guest.call(route)).status,401);
      const pending=await bob.ok<{startUrl:string}>('/auth/native/prepare','POST',{provider:'google',intent:'reauth',challenge});const pendingUrl=new URL(pending.startUrl);
      await bob.ok('/logout','POST',{});assert.equal((await guest.call(pendingUrl.pathname.replace(/^\/v1/,'')+pendingUrl.search)).status,401);
      const invalidRedirect=new URLSearchParams({platform:'android',challenge,redirectUri:'https://untrusted.example.invalid/return'});
      assert.equal((await guest.call('/auth/google/start?'+invalidRedirect)).status,400);
    });
  }finally{
    child.kill('SIGTERM');await new Promise<void>(resolve=>{if(child.exitCode!==null)resolve();else{child.once('exit',()=>resolve());setTimeout(()=>{child.kill('SIGKILL');resolve();},3000).unref();}});
    await db.close();await admin.query(`DROP DATABASE ${databaseName} WITH (FORCE)`);await admin.end();await rm(files,{recursive:true,force:true});
  }
});
