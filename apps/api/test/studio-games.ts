import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createZip } from "@zm/cli";
import { GAME_BUNDLE_LIMITS, type AppSessionView, type ProjectDetail, type ProjectSummary,
  type PublicGameView, type StudioView, type WithdrawalPreview, type StudioPeople } from "@zm/platform-contracts";
import { secret } from "../src/common.js";
import { Database } from "../src/db.js";
import { workOnce } from "../src/worker.js";
import type { Config } from "../src/config.js";
import type { Client } from "./trial-client.js";
import { rightsHarness } from "./rights.js";
import { checkCredits } from "./game-credits.js";
import type { CreditRoster, MyPortfolio, PortfolioView } from "@zm/platform-contracts";

export async function checkStudioGames(databaseUrl:string,files:string,admin:Client,publisher:Client,external:Client,guest:Client) {
  const db=new Database(databaseUrl);
  const cfg:Config={databaseUrl,files,port:14446,assetPort:14447,webOrigin:"http://localhost:4300",
    assetOrigin:"http://127.0.0.1:14447",testAuth:true,sessionSeconds:3600,codeSeconds:60,
    statusSeconds:86400,assetSecret:secret(),gameLimits:GAME_BUNDLE_LIMITS};
  try {
    await db.migrate();
    const team=await admin.ok<StudioView>("/me/studios","POST",{name:"유리 정원",requestId:randomUUID()});
    const people="/me/studios/"+team.id+"/people";
    const joinStudio=async()=>{
      const contact=await publisher.ok<{address:string}>("/me/studios/contact","POST",{enabled:true});
      const invite=await admin.ok<{id:string}>(people,"POST",{action:"invite",address:contact.address});
      await publisher.ok("/me/studios/"+team.id+"/reply","POST",{id:invite.id,accept:true});
    };
    await joinStudio();
    const project=await admin.ok<ProjectSummary>("/me/projects","POST",{name:"빛과 물",kind:"game",owner:"studio",
      studioId:team.id,memberMode:"free",external:{allowed:true,mode:"free"},requestId:randomUUID()});
    const path="/me/projects/"+project.id;
    const detail=()=>admin.ok<ProjectDetail>(path);
    await admin.ok(path+"/intro","PUT",{published:true,revision:0,content:"작은 정원을 가꿔요."});
    await external.ok(path+"/join","POST",{via:"intro"});
    const ext=(await external.ok<ProjectDetail>(path)).work!.members.find(x=>x.self)!.id;
    const appoint=async(enabled:boolean)=>{
      const {id}= (await detail()).teamGame!.candidates![0]!;
      await admin.ok(path+"/publisher","PUT",{id,enabled});
    };
    assert.equal((await admin.call(path+"/publisher","PUT",{id:ext,enabled:true})).status,409);
    assert.deepEqual((await detail()).teamGame?.candidates,[]);
    const register="/developer/apps";
    const title="별을 모으는 정원";
    const info={studioProjectId:project.id,name:title};
    assert.equal((await external.call(register,"POST",info)).status,403);
    await publisher.ok(path+"/join","POST",{});
    assert.equal((await publisher.call(register,"POST",info)).status,403);
    await appoint(true);
    const original=await publisher.ok<{id:string}>(register,"POST",{name:"정원 원작",creatorName:"정원사"});
    const ticket=(who:Client,id:string,name:string,updateNotes:string)=>who.ok<{uploadId:string}>(register+"/"+id+"/version-uploads","POST",
      {name,description:"별을 모아요",updateNotes,permissions:["local-storage"],apiOrigins:[],privacyNotice:"이 기기에만 저장합니다.",
        rightsConfirmed:true,noPaymentsOrAdsConfirmed:true});
    const zip=await createZip([{path:"index.html",data:Buffer.from("<!doctype html><title>정원 시험</title>")}]);
    const upload=async(who:Client,id:string,name:string,notes:string)=>{
      const file=await ticket(who,id,name,notes);
      const result=await who.ok<{id:string}>(register+"/"+id+"/version-uploads/"+file.uploadId,"PUT",zip);
      while(await workOnce(db,cfg)) { /* Run the real validator. */ }
      return result.id;
    };
    const revision=async(id:string):Promise<number>=>(await db.pool.query("SELECT revision FROM apps WHERE id=$1",[id])).rows[0].revision;
    const first=await upload(publisher,original.id,"정원 원작","원본");
    await publisher.ok(register+"/"+original.id+"/releases","POST",{versionId:first,revision:await revision(original.id)});
    const game=await publisher.ok<{id:string}>(register,"POST",{...info,originalGameId:original.id});
    assert.notEqual(game.id,original.id);
    const app=register+"/"+game.id;
    assert.equal((await admin.call(register,"POST",info)).status,409);
    assert.equal((await external.call(app+"/versions")).status,403);
    assert.equal((await guest.call("/games/"+game.id)).status,404);
    const version=await upload(publisher,game.id,title,"첫 버전");
    const credits=await checkCredits(admin,publisher,external,guest,app,path,version);
    const preview=(who:Client)=>who.ok<AppSessionView>("/preview-sessions","POST",{versionId:version,confirmed:true});
    assert.equal((await external.call("/preview-sessions","POST",{versionId:version,confirmed:true})).status,404);
    const running=await preview(publisher), manager=await preview(admin);
    const session="/app-sessions/"+running.id;
    const waiting=await ticket(publisher,game.id,title,"이전 권한");
    await appoint(false);
    await publisher.ok(session);
    const testerView=await publisher.ok<Record<string,unknown>[]>(app+"/versions");
    assert.equal(testerView[0]?.rightsConfirmedBy,undefined);
    assert.equal((await publisher.call(app+"/version-uploads/"+waiting.uploadId,"PUT",zip)).status,403);
    const release=async(who:Client,versionId:string,confirmed=true)=>who.call(app+"/releases","POST",
      {versionId,revision:await revision(game.id),...(confirmed?{distributionConfirmed:true}:{})});
    assert.equal((await release(publisher,version)).status,403);
    const panel=(await detail()).admission!;
    await admin.ok(path+"/admission","POST",{revision:panel.revision,id:panel.people.find(v=>v.member)!.id,action:"remove"});
    assert.equal((await publisher.call(session)).status,403);
    assert.notEqual((await fetch(running.documentUrl)).status,200);
    await admin.ok("/app-sessions/"+manager.id);
    await publisher.ok(path+"/join","POST",{});
    assert.equal((await publisher.call(session)).status,403);
    await appoint(true);
    const edit=async(who:Client,name:string)=>who.call(app+"/info","PUT",{
      name,description:"별 모으기",controls:"방향키",revision:await revision(game.id)});
    assert.equal((await edit(publisher,"달빛 정원")).status,200);
    assert.equal((await release(publisher,version,false)).status,400);
    assert.equal((await guest.call("/games/"+game.id)).status,404);
    assert.equal((await release(publisher,version)).status,200);
    const view=()=>guest.ok<PublicGameView>("/games/"+game.id);
    const page=await view();
    assert.equal(page.name,"달빛 정원");
    await credits.firstRelease();
    assert.equal(page.version,"1");
    assert.equal(page.creatorName,team.name);
    assert.equal(page.projectId,project.id);
    assert.equal(page.original?.id,original.id);
    assert.equal((await guest.ok<PublicGameView>("/games/"+original.id)).studioGames?.[0]?.id,game.id);
    assert.equal((await edit(publisher,"이름 변경")).status,403);
    assert.equal((await edit(admin,"별의 정원")).status,200);
    assert.equal((await guest.ok<unknown[]>("/games?q="+encodeURIComponent("달빛 정원"))).length,0);
    const v2=await upload(publisher,game.id,"임의 이름","두 번째");
    assert.equal((await release(publisher,v2,false)).status,400);
    assert.equal((await view()).version,"1");
    assert.equal((await release(publisher,v2)).status,200);
    await credits.secondRelease();
    assert.equal((await view()).name,"별의 정원");
    const notes=(id:string)=>app+"/versions/"+id+"/notes";
    assert.deepEqual(await admin.ok(notes(version),"PUT",{notes:"첫 설명",revision:0}),{currentVersion:"2"});
    assert.equal((await view()).updateNotes,"두 번째");
    await publisher.ok(notes(v2),"PUT",{notes:"변경된 설명",revision:0});
    assert.equal((await view()).updateNotes,"변경된 설명");
    assert.equal((await admin.call(notes(v2),"PUT",{notes:"늦은 저장",revision:0})).status,409);
    const stop=async(who:Client,published:boolean,confirm=false)=>who.call(app+"/publication","PUT",
      {published,revision:await revision(game.id),...(confirm?{distributionConfirmed:true}:{})});
    assert.equal((await stop(admin,false)).status,200);
    await credits.stopped();
    assert.equal((await stop(publisher,true)).status,400);
    assert.equal((await guest.call("/games/"+game.id)).status,404);
    assert.equal((await stop(publisher,true,true)).status,200);
    const operator=async(status:string)=>admin.ok("/operator/apps/"+game.id+"/availability","PUT",
      {status,reason:"운영 시험",revision:await revision(game.id)});
    await operator("stopped");
    await credits.stopped();
    assert.equal((await publisher.call("/preview-sessions","POST",{versionId:v2,confirmed:true})).status,409);
    assert.equal((await stop(publisher,true,true)).status,409);
    assert.equal((await guest.call("/games/"+game.id)).status,404);
    await operator("allowed");
    await credits.resumed();
    const disputes=rightsHarness(db,admin,guest);
    await disputes.personal(original.id,first,publisher);
    await disputes.team(game.id,v2,publisher,external,appoint);
    assert.equal((await view()).version,"2");
    const remove=async(who:Client)=>who.call(app,"DELETE",{confirmed:true,revision:await revision(game.id)});
    assert.equal((await remove(publisher)).status,403);
    const membership=(await publisher.ok<StudioPeople>(people)).members.find(m=>m.self)!.id;
    await publisher.ok(people,"POST",{action:"leave",membership});
    await joinStudio();
    await publisher.ok(path+"/join","POST",{});
    assert.equal((await release(publisher,version)).status,403);
    assert.equal((await view()).version,"2");
    await appoint(true);
    const account=await publisher.ok<WithdrawalPreview>("/me/withdrawal");
    assert.equal(account.studioGamesToKeep,1);
    assert.equal(account.gamesToDelete,1);
    const receipt=await publisher.ok<{receiptId:string}>("/me/withdrawal/prepare","POST",{});
    await publisher.ok("/me/withdrawal","POST",{confirmed:true,receiptId:receipt.receiptId,...account});
    assert.equal((await guest.call("/games/"+original.id)).status,404);
    assert.equal((await view()).original,undefined);
    await credits.withdrawn(v2);
    assert.equal((await view()).version,"2");
    assert.equal((await remove(admin)).status,200);
    await credits.deleted();
    assert.equal((await guest.call("/games/"+game.id)).status,404);
    assert.equal((await detail()).teamGame!.game,null);
    await admin.ok("/me/profile","PUT",{profileName:"제작팀장"});
    await external.ok("/me/profile","PUT",{profileName:"별빛"});
    await admin.ok(path+"/join","POST",{});
    await external.ok(path+"/join","POST",{via:"intro"});
    const last=await admin.ok<{id:string}>(register,"POST",info);
    const final=await upload(admin,last.id,title,"팀의 마지막 버전");
    const manage=register+"/"+last.id;
    await admin.ok(manage+"/releases","POST",{versionId:final,revision:await revision(last.id),distributionConfirmed:true});
    const testing=await admin.ok<AppSessionView>("/preview-sessions","POST",{versionId:final,confirmed:true});
    const publicPage=()=>guest.ok<PublicGameView>("/games/"+last.id);
    const roster=manage+"/versions/"+final+"/credits";
    const periods=(await admin.ok<CreditRoster>(roster)).periods;
    for(const name of ["별빛","제작팀장"]) {
      const period=periods.find(p=>p.name===name)!;
      await admin.ok(roster,"POST",{period:period.id,workedOn:period.until,newWorkConfirmed:true,
        retained:"게임 기획",work:name==="별빛"?"배경 구성":"내부 제작 기록"});
    }
    const mine=()=>external.ok<MyPortfolio>("/me/portfolio");
    const self=(await mine()).games![0]!;
    const choice="/me/portfolio/games/"+self.id;
    await external.ok(choice,"PUT",{action:"accept",revision:self.revision,name:"달",work:self.work});
    await external.ok(choice,"PUT",{action:"profile",selected:true,revision:(await mine()).games![0]!.revision});
    const link="/portfolios/"+(await mine()).shareId;
    const visible=async()=>{
      assert.deepEqual((await publicPage()).credits,[{name:"달",work:"배경 구성"}]);
      assert.deepEqual((await guest.ok<PortfolioView>(link)).games,[{game:title,version:"1",work:"배경 구성"}]);
    };
    await visible();
    const posted={revision:1,gameId:last.id,message:"새 배경이 좋습니다",requestId:randomUUID()};
    await external.ok(path+"/feedback","POST",posted);
    const current=await admin.ok<{studios:StudioView[]}>("/me/studios");
    const pending=await disputes.open(last.id,final);
    await pending.act("ask",pending.ask);
    const leaving=current.studios.find(s=>s.id===team.id)!;
    await admin.ok(people,"POST",{action:"end",name:leaving.name,revision:leaving.revision});
    assert.equal((await admin.call("/app-sessions/"+testing.id)).status,403);
    assert.equal((await admin.call(manage+"/versions")).status,403);
    assert.equal((await admin.call(path+"/feedback")).status,404);
    assert.equal((await external.call(path+"/feedback","POST",{...posted,requestId:randomUUID()})).status,409);
    assert.equal((await publicPage()).studioEnded,true);
    await visible();
    assert.equal((await admin.call(manage+"/releases","POST",{versionId:final,revision:await revision(last.id),distributionConfirmed:true})).status,403);
    await external.ok(choice,"PUT",{action:"hide",revision:(await mine()).games![0]!.revision});
    assert.deepEqual((await publicPage()).credits??[],[]);
    assert.deepEqual((await guest.ok<PortfolioView>(link)).games??[],[]);
    await pending.act("insufficient",pending.ready);
    const after=await disputes.open(last.id,final);
    await after.act("ask",after.ask,409);
    await after.act("insufficient",after.ready);
    assert.equal((await publicPage()).version,"1");
    const consent=await external.ok<{fingerprint:string}>("/apps/"+last.id+"/consent");
    await external.ok("/me/app-consents/"+last.id,"PUT",{fingerprint:consent.fingerprint});
    const playing=await external.ok<AppSessionView>("/app-sessions","POST",{appId:last.id});
    assert.equal((await fetch(playing.documentUrl)).status,200);
  } finally {
    await db.close();
  }
}
