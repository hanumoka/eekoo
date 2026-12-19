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
import { checkStudioGames } from "./studio-games.js";
import { collaborate } from "./non-game.js";
import type { PortfolioView, ProjectPublication, PublicStudio } from "@zm/platform-contracts";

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
  await t.test("스튜디오 관리자만 모집 글을 새로 작성하고 공개할 수 있다", async () => {
    const page = {content:"바람을 그려요",published:true,revision:0};
    assert.equal((await detail()).participant,false);
    assert.equal((await inside.call(path+"/recruit","PUT",{...page,published:false})).status,403);
    assert.equal((await inside.call(path+"/recruit","PUT",page)).status,403);
    await owner.ok(path+"/recruit","PUT",page);
  });
  await t.test("초대한 사람만 수락하고 대화·신청·스튜디오 가입과 구분한다", async () => {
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
    assert.equal((await outside.call(path+"/recruit","PUT",{content:"외부 참여자",published:true,revision:1})).status,403);
    assert.deepEqual((await outside.ok<MyStudios>("/me/studios")).studios,[]);
    assert.equal((await outside.call(other)).status,404);
    await change("free",null);
    assert.equal((await outside.ok<ProjectDetail>(path)).participant,true);
    await change("free","invite");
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
  await t.test("관리자가 바뀌면 프로젝트에 남아 있는 이전 관리자의 저장도 거절한다",async()=>{
    const url = path + "/recruit";
    const draft = {content:"배경을 그릴 동료를 찾아요", published:false, revision:1};
    assert.equal((await owner.call(url,"PUT",draft)).status,403);
    await inside.ok(url,"PUT",draft);
    const application = (await inside.ok<ProjectDetail>(path)).applications![0]!;
    const thread = path + "/applications/" + application.id;
    const answer = {message:"모집 종료 뒤에도 이어서 답합니다.",requestId:randomUUID()};
    assert.equal((await owner.call(thread)).status,404);
    assert.equal((await owner.call(thread+"/replies","POST",answer)).status,404);
    await inside.ok(thread+"/replies","POST",answer);
    assert.equal((await outside.ok<{replyCount:number}>(thread)).replyCount,1);
    const publish = {...draft, published:true, revision:2};
    assert.equal((await owner.call(url,"PUT",publish)).status,403);
    await inside.ok(url,"PUT",publish);
  });
  await t.test("도구 운영을 전환해 새 작업을 맡고 해산한 뒤에도 공개한 결과와 선택한 기여만 남는다",async()=>{
    const guest=client();
    const personal=await outside.ok<ProjectSummary>("/me/projects","POST",
      {owner:"personal",kind:"tool",name:"일정 추출기",requestId:randomUUID()});
    const p="/me/projects/"+personal.id;
    const x=p+"/transfer";
    const settings={published:true,revision:0};
    const intro={...settings,content:"파일에서 일정을 뽑습니다."};
    await outside.ok(p+"/intro","PUT",intro);
    await outside.ok(p+"/recruit","PUT",{...settings,content:"출력 형식을 다듬습니다."});
    const makeOutput=(title:string)=>outside.ok<{id:string}>(p+"/outputs","POST",
      {title,description:"날짜를 표로 정리합니다.",url:null,requestId:randomUUID()});
    const output=(await makeOutput("표로 보기")).id;
    const privateId=(await makeOutput("내부 실험")).id;
    const saved=p+"/outputs/"+output;
    const self=(await outside.ok<ProjectDetail>(p)).work!.members.find(m=>m.self)!.id;
    const task=await outside.ok<{id:string}>(p+"/tasks","POST",
      {title:"날짜 변환",description:"내부 처리 기준",requestId:randomUUID(),assigneeId:self});
    await outside.ok(p+"/tasks/"+task.id,"PUT",{state:"done",revision:0});
    const credit=await outside.ok<{id:string}>(saved+"/contributions","POST",
      {requestId:randomUUID(),taskId:task.id,work:"시간대 변환 구현"});
    await outside.ok(saved,"PUT",settings);
    await outside.ok(p+"/outputs/"+privateId,"PUT",settings);
    await outside.ok(p+"/outputs/"+privateId,"PUT",{published:false,revision:1});
    const selection="/me/portfolio/contributions/"+credit.id;
    await outside.ok(selection,"PUT",{selected:true,revision:0});
    const link="/portfolios/"+(await outside.ok<{shareId:string}>("/me/portfolio/sharing","PUT",{enabled:true,revision:0})).shareId;
    const visible=()=>guest.ok<PortfolioView>(link);
    const first=await visible();
    assert.equal(first.items.length,1);
    const ask={action:"request",studioId:team.id,name:team.name};
    const transfer=()=>outside.ok<{id:string}>(x,"POST",ask);
    assert.equal((await inside.call(x,"POST",ask)).status,404);
    assert.equal((await outside.call(x,"POST",{...ask,name:"다른 팀"})).status,404);
    const cancelled=await transfer();
    assert.equal((await outside.call(x,"POST",ask)).status,409);
    assert.equal((await inside.call(p)).status,404);
    assert.equal((await roster(owner)).transfers.length,0);
    assert.equal((await roster(inside)).transfers[0]?.id,cancelled.id);
    const action=(id:string,accept=true)=>({action:"transfer",id,accept});
    await outside.ok(x,"POST",{action:"cancel",id:cancelled.id});
    assert.equal((await inside.call(people,"POST",action(cancelled.id))).status,404);
    await inside.ok(people,"POST",action((await transfer()).id,false));
    assert.equal((await outside.ok<ProjectDetail>(p)).canManage,true);
    const final=action((await transfer()).id);
    assert.equal((await owner.call(people,"POST",final)).status,403);
    const results=await Promise.all([1,2].map(()=>inside.call(people,"POST",final)));
    assert.deepEqual(results.map(r=>r.status).sort(),[200,404]);
    const previous=await outside.ok<ProjectDetail>(p);
    assert.equal(previous.canManage,false);
    assert.equal(previous.work!.members.find(m=>m.self)?.id,self);
    assert.equal(previous.work!.tasks[0]?.id,task.id);
    assert.equal(previous.studio?.id,team.id);
    assert.equal(previous.outputs?.find(o=>o.id===output)?.contributions[0]?.taskId,task.id);
    assert.equal((await outside.call(p+"/intro","PUT",{...intro,revision:1})).status,403);
    const feedback={requestId:randomUUID(),gameId:null,outputId:output,revision:1,message:"열 이름 수정"};
    assert.equal((await owner.call(p+"/feedback","POST",feedback)).status,409);
    await inside.ok(p+"/join","POST",{});
    await inside.ok(p+"/tasks","POST",{title:"다음 기능",description:"내보내기",requestId:randomUUID(),assigneeId:self});
    assert.equal((await outside.ok<ProjectDetail>(p)).work!.tasks.length,2);
    const directory=()=>guest.ok<PublicStudio[]>("/studios?q="+encodeURIComponent(team.name));
    const listing=(await directory()).find(studio=>studio.projects.some(item=>item.id===personal.id))!;
    assert.deepEqual(Object.keys(listing).sort(),["name","projects"]);
    assert.equal(listing.name,team.name);
    assert.deepEqual(listing.projects.filter(item=>item.id===personal.id),
      [{id:personal.id,name:personal.name,kind:personal.kind,intro:true,recruit:true}]);
    assert.deepEqual(await guest.ok("/studios?q=missing-studio"),[]);
    const publicIntro=()=>guest.ok<ProjectPublication>("/projects/"+personal.id+"/intro");
    assert.equal((await publicIntro()).ended,false);
    const current=(await studios(inside)).studios.find(s=>s.id===team.id)!;
    await inside.ok(people,"POST",{action:"end",revision:current.revision,name:team.name});
    const after=await publicIntro();
    assert.equal(after.ended,true);
    assert.ok(!(await directory()).some(studio=>studio.projects.some(item=>item.id===personal.id)));
    assert.deepEqual(after.outputs!.map(o=>o.id),[output]);
    assert.equal((await guest.call("/projects/"+personal.id+"/recruit")).status,404);
    assert.equal((await owner.call(p+"/feedback","POST",{...feedback,revision:after.revision})).status,409);
    assert.equal((await inside.call(p)).status,404);
    assert.equal((await outside.call(p+"/tasks/"+task.id)).status,404);
    assert.ok(!(await outside.ok<MyActivity>("/me/projects/activity")).projects.some(r=>r.id===personal.id));
    assert.equal((await visible()).items.length,1);
    assert.doesNotMatch(JSON.stringify(await visible()),/내부 실험|내부 처리 기준/);
    await outside.ok(selection,"PUT",{selected:false,revision:1});
    assert.deepEqual((await visible()).items,[]);
    assert.deepEqual(await publicIntro(),after);
  });
  await t.test("팀 게임 등록, 공개, 시험 권한, 종료와 개인 원작의 분리",async()=>{
    await checkStudioGames(url.href,files,owner,inside,outside,client());
  });
  await t.test("개인·팀의 웹 서비스와 도구에서 각자 기여를 선택하고 참여 종료·해산 후 접근을 제한한다",async()=>{
    await collaborate(owner,outside,client());
  });
  await t.test("웹 서비스와 도구 소개를 처음 공개한 순서로 찾고 수정·재공개해도 순서를 유지한다",async()=>{
    const visitor = client();
    const createItem = (kind: "web" | "tool") => owner.ok<ProjectSummary>("/me/projects","POST",
      {owner:"personal", name:"공개순 확인", kind, requestId:randomUUID()});
    const web = await createItem("web"), tool = await createItem("tool");
    const save = (id:string, revision:number, published=true) =>
      owner.ok("/me/projects/"+id+"/intro","PUT",{content:"첫 소개 "+revision,revision,published});
    const list = async () => (await visitor.ok<{id:string}[]>("/projects?section=intro&q="+encodeURIComponent("공개순 확인"))).map(p=>p.id);
    await save(web.id,0,false);
    await save(tool.id,0);
    await save(web.id,1);
    assert.deepEqual(await list(),[web.id,tool.id]);
    await save(tool.id,1);
    assert.deepEqual(await list(),[web.id,tool.id]);
    await save(tool.id,2,false);
    assert.deepEqual(await list(),[web.id]);
    // An older database has only the save history, including a now-hidden introduction.
    await db.query("UPDATE project_pages SET first_published_at=NULL WHERE project_id=$1",[tool.id]);
    await db.query(await readFile(new URL("../src/schema.sql",import.meta.url),"utf8"));
    await save(tool.id,3);
    assert.deepEqual(await list(),[web.id,tool.id]);
  });
  await t.test("동명 스튜디오를 구분하고 소개와 모집 글의 공개 상태를 각각 확인한다",async()=>{
    const visitor = client();
    const name = "구름 정원";
    const listing = () => visitor.ok<PublicStudio[]>("/studios?q=" + encodeURIComponent(name));
    async function startProject(user: Client) {
      const studio = await user.ok<StudioView>("/me/studios", "POST", { name, requestId:randomUUID() });
      const item = await user.ok<ProjectSummary>("/me/projects", "POST", {
        name:"산책", kind:"web", owner:"studio", studioId:studio.id,
        memberMode:"invite", external:{allowed:true,mode:"invite"}, requestId:randomUUID(),
      });
      return { id:item.id, path:"/me/projects/" + item.id };
    }
    const first = await startProject(owner);
    const second = await startProject(outside);
    assert.deepEqual(await listing(), []);
    const page = { content:"주말 산책 지도", revision:0, published:true };
    await owner.ok(first.path + "/intro", "PUT", page);
    await outside.ok(second.path + "/recruit", "PUT", page);
    const teams = await listing();
    assert.equal(teams.length, 2);
    assert.ok(teams.every(s => s.name === name && s.projects.length === 1));
    const project = { name:"산책", kind:"web" };
    const recruiting = { ...project, id:second.id, intro:false, recruit:true };
    assert.deepEqual(teams.find(s => s.projects[0]?.id === first.id)?.projects,
      [{ ...project, id:first.id, intro:true, recruit:false }]);
    await owner.ok(first.path + "/intro", "PUT", { ...page, revision:1, published:false });
    assert.deepEqual(await listing(), [{ name, projects:[recruiting] }]);
    const publicPath = "/projects/" + second.id;
    const recruit = () => visitor.ok<{linked:boolean}>(publicPath + "/recruit");
    assert.equal((await recruit()).linked,false);
    await outside.ok(second.path + "/intro", "PUT", page);
    assert.equal((await recruit()).linked,true);
    await outside.ok(second.path + "/recruit", "PUT", { ...page, revision:1, published:false });
    assert.equal((await visitor.call(publicPath + "/recruit")).status,404);
    assert.equal((await visitor.ok<{linked:boolean}>(publicPath + "/intro")).linked,false);
    assert.deepEqual(await listing(), [{ name, projects:[{ ...recruiting, intro:true, recruit:false }] }]);
    await outside.ok(second.path + "/intro", "PUT", { ...page, revision:1, published:false });
    assert.deepEqual(await listing(), []);
  });
});
