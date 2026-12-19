import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { readFile, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawn } from "node:child_process";
import { once } from "node:events";
import pg from "pg";
import type { MyActivity, MyStudios, StudioView, StudioPeople, ProjectDetail, ProjectSummary, MemberMode, JoinMode } from "@zm/platform-contracts";
import { secret } from "../src/common.js";
import { Client } from "./trial-client.js";

test("첫 출시 · 스튜디오와 프로젝트의 참여 권한", {timeout: 180000}, async t => {
  const config = JSON.parse(await readFile(new URL("../../../.trial/config.json", import.meta.url), "utf8"));
  const url = new URL(config.DATABASE_URL);
  const admin = new pg.Pool({ connectionString: url.href });
  const name = "zm_launch_" + randomBytes(6).toString("hex");
  await admin.query("CREATE DATABASE " + name);
  url.pathname = "/" + name;
  const db = new pg.Pool({ connectionString: url.href });
  const files = await mkdtemp(join(tmpdir(), "eekoo-launch-"));
  const child = spawn(process.execPath, ["--import","tsx","src/main.ts"], {
    cwd: new URL("..", import.meta.url), windowsHide: true, stdio: "ignore",
    env: { ...process.env, ZM_MODE: "local-test", ZM_TEST_AUTH: "1", DATABASE_URL: url.href, ZM_FILES: files,
      PORT: "14446", ASSET_PORT: "14447", WEB_ORIGIN: "http://localhost:4300", ASSET_ORIGIN: "http://127.0.0.1:14447",
      ZM_ASSET_SECRET: secret() },
  });
  t.after(async () => {
    if (child.exitCode === null && child.signalCode === null) {
      const exited = once(child, "exit"); child.kill(); await exited;
    }
    await db.end();
    await admin.query(`DROP DATABASE ${name} WITH (FORCE)`);
    await admin.end();
    await rm(files, {recursive:true, force:true});
  });
  const client = () => new Client("http://127.0.0.1:14446/v1");
  const owner = client(), inside = client(), outside = client();
  for (let n = 0; n < 100; n++) {
    if (child.exitCode !== null) assert.fail("시험 API가 종료됐습니다.");
    if (await owner.call("/health").then(r=>r.status===200,()=>false)) break;
    await new Promise(resolve=>setTimeout(resolve,200));
  }
  await owner.login("owner");
  const member = await inside.login("alice");
  await outside.login("bob");
  const team = await owner.ok<StudioView>("/me/studios","POST",{name:"바람",requestId:randomUUID()});
  await db.query("INSERT INTO studio_members(studio_id,user_id,role) VALUES($1,$2,'member')",[team.id,member.id]);
  const create = (memberMode: MemberMode, externalMode: JoinMode) =>
    owner.ok<ProjectSummary>("/me/projects","POST",{name:"바람 퍼즐",kind:"game",owner:"studio",studioId:team.id,
      memberMode,external:{allowed:true,mode:externalMode},requestId:randomUUID()});
  const project = await create("invite","invite");
  const path = "/me/projects/" + project.id, manage = path + "/admission";
  const other = "/me/projects/" + (await create("automatic","free")).id;
  const detail = () => owner.ok<ProjectDetail>(path);
  const action = async (member: boolean, action: "invite" | "remove" | "restore" | "cancel") => {
    const { revision, people } = (await detail()).admission!;
    const person = people.find(p=>p.member===member && !p.self && p.action===action);
    assert.ok(person,action);
    return { revision, id: person.id, action };
  };
  const send = async (member: boolean) => (await owner.ok<{id:string}>(manage,"POST",await action(member,"invite"))).id;
  const reply = (id:string,p=path) => p + "/invitations/" + id;
  const change = async (memberMode: MemberMode, externalMode: JoinMode|null) =>
    owner.ok(manage,"PUT",{revision:(await detail()).admission!.revision,memberMode,externalMode});
  const inbox = async (user:Client) => (await user.ok<MyActivity>("/me/projects/activity")).invitations!;
  await t.test("초대한 사람만 수락하고 대화·신청·스튜디오 가입과 구분한다", async () => {
    await owner.ok(path+"/recruit","PUT",{content:"바람을 그려요",published:true,revision:0});
    await outside.ok(path+"/applications","POST",{message:"하늘을 그릴게요",revision:1});
    const item = await action(false,"invite");
    assert.equal((await inside.call(manage,"POST",item)).status,404);
    const id = await send(false);
    assert.equal((await owner.call(manage,"POST",item)).status,409);
    assert.equal((await outside.call(path)).status,404);
    assert.equal((await inside.call(reply(id),"POST",{accept:true})).status,404);
    assert.equal((await outside.call(reply(id,other),"POST",{accept:true})).status,404);
    assert.equal((await inbox(outside))[0]?.id,id);
    await outside.ok(reply(id),"POST",{accept:false});
    assert.equal((await outside.call(reply(id),"POST",{accept:true})).status,404);
    const cancelled = await send(false);
    await owner.ok(manage,"POST",await action(false,"cancel"));
    assert.equal((await outside.call(reply(cancelled),"POST",{accept:true})).status,404);
    const live = await send(false);
    await change("invite","invite");
    await change("free","invite");
    const outcomes = await Promise.all([1,2].map(()=>outside.call(reply(live),"POST",{accept:true})));
    assert.deepEqual(outcomes.map(r=>r.status).sort(),[200,404]);
    assert.equal((await inbox(outside)).length,0);
    const joined = await outside.ok<ProjectDetail>(path);
    assert.ok(joined.participant && !joined.member && !joined.canManage && !joined.admission);
    assert.deepEqual((await outside.ok<MyStudios>("/me/studios")).studios,[]);
    assert.equal((await outside.call(other)).status,404);
  });
  await t.test("변경한 쪽만 대기를 끝내고 이전 요청은 복원하지 않는다", async () => {
    await owner.ok(manage,"POST",await action(false,"remove"));
    const expired = await send(false);
    await change("invite","invite");
    const keep = await send(true);
    await change("invite",null);
    assert.equal((await inbox(outside)).length,0);
    await change("invite","invite");
    assert.equal((await outside.call(reply(expired),"POST",{accept:true})).status,404);
    assert.equal((await inbox(inside))[0]?.id,keep);
    await change("automatic","invite");
    assert.equal((await inside.call(reply(keep),"POST",{accept:true})).status,404);
    const reason = (await db.query("SELECT status,close_reason FROM project_invitations WHERE id=$1",[keep])).rows[0];
    assert.deepEqual(reason,{status:"closed",close_reason:"automatic"});
    assert.equal((await detail()).participantCount,2);
    assert.equal((await owner.call(manage,"PUT",{revision:0,memberMode:"free",externalMode:null})).status,409);
  });
  await t.test("자동 참여 중 개별 해제를 유지하고 조건을 바꾸면 다시 신청할 수 있다", async () => {
    const remove = await action(true,"remove");
    await owner.ok(manage,"POST",remove);
    await change("automatic","approval");
    assert.equal((await inside.ok<ProjectDetail>(path)).participant,false);
    assert.equal((await inside.call(path+"/join","POST",{})).status,403);
    assert.equal((await inside.ok<ProjectDetail>(other)).participant,true);
    await owner.ok(manage,"POST",await action(true,"restore"));
    assert.equal((await inside.ok<ProjectDetail>(path)).participant,true);
    await owner.ok(manage,"POST",await action(true,"remove"));
    await change("approval","approval");
    const req=await inside.ok<{id:string}>(path+"/join-requests","POST",{});
    await change("automatic","approval");
    assert.equal((await inside.ok<ProjectDetail>(path)).participant,true);
    assert.equal((await owner.call(path+"/join-requests/"+req.id+"/approve","POST",{})).status,404);
    const reason=(await db.query("SELECT close_reason FROM project_join_requests WHERE id=$1",[req.id])).rows[0];
    assert.equal(reason.close_reason,"automatic");
    await change("free",null);
    assert.equal((await detail()).participantCount,2);
  });
  const people = "/me/studios/"+team.id+"/people";
  const roster = (who: Client) => who.ok<StudioPeople>(people);
  const studios = (who: Client) => who.ok<MyStudios>("/me/studios");
  const contact = () => outside.ok<{address:string}>("/me/studios/contact","POST",{enabled:true});
  const respond = (who: Client,id:string,accept=true) => who.call("/me/studios/"+team.id+"/reply","POST",{id,accept});
  await t.test("일회용 번호와 본인 수락으로 가입하고 자동 참여한 프로젝트만 열 수 있다", async()=>{
    const { address } = await contact();
    const invite = {action:"invite",address};
    assert.equal((await inside.call(people,"POST",invite)).status,403);
    const cancelled = await owner.ok<{id:string}>(people,"POST",invite);
    assert.equal((await owner.call(people,"POST",invite)).status,409);
    assert.equal((await respond(inside,cancelled.id)).status,404);
    await owner.ok(people,"POST",{action:"cancel",id:cancelled.id});
    assert.equal((await respond(outside,cancelled.id)).status,404);
    const declined = await owner.ok<{id:string}>(people,"POST",{action:"invite",...await contact()});
    assert.equal((await respond(outside,declined.id,false)).status,200);
    assert.equal((await outside.call(other)).status,404);
    const live = await owner.ok<{id:string}>(people,"POST",{action:"invite",...await contact()});
    assert.equal((await studios(outside)).invitations?.[0]?.id,live.id);
    assert.equal((await respond(outside,live.id)).status,200);
    assert.equal((await respond(outside,live.id)).status,404);
    assert.equal((await outside.ok<ProjectDetail>(other)).participant,true);
    assert.equal((await outside.ok<ProjectDetail>(path)).participant,false);
    assert.equal((await roster(outside)).members.length,3);
  });
  await t.test("후임 본인이 수락하기 전에는 팀을 떠날 수 없고, 후임이 나가면 지명은 끝난다",async()=>{
    const self = async (who:Client) => (await roster(who)).members.find(m=>m.self)!.id;
    const admin=await self(owner), exiting=await self(outside);
    assert.equal((await owner.call(people,"POST",{action:"nominate",member:admin})).status,409);
    const proposal=await owner.ok<{id:string}>(people,"POST",{action:"nominate",member:exiting});
    assert.equal((await owner.call(people,"POST",{action:"leave",membership:admin})).status,409);
    await outside.ok(people,"POST",{action:"leave",membership:exiting});
    assert.equal((await outside.call(other)).status,404);
    assert.equal((await roster(owner)).succession,null);
    assert.equal((await outside.call(people,"POST",{action:"succeed",id:proposal.id,accept:true})).status,404);
    const target=await self(inside);
    const {id}=await owner.ok<{id:string}>(people,"POST",{action:"nominate",member:target});
    const answer={action:"succeed",id,accept:true};
    assert.equal((await owner.call(people,"POST",answer)).status,404);
    assert.equal((await roster(inside)).succession?.id,id);
    const result=await Promise.all([1,2].map(()=>inside.call(people,"POST",answer)));
    assert.deepEqual(result.map(r=>r.status).sort(),[200,404]);
    assert.equal((await studios(inside)).studios[0]?.role,"admin");
    assert.equal((await detail()).canManage,false);
    assert.equal((await detail()).participant,true);
    assert.equal((await owner.call(people,"POST",{action:"invite",...await contact()})).status,403);
    assert.equal((await inside.ok<ProjectDetail>(path)).canManage,true);
    assert.equal((await owner.call(manage,"PUT",{revision:0,memberMode:"free",externalMode:null})).status,404);
  });
});
