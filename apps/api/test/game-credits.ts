import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { CreditRoster, MyPortfolio, PortfolioView, ProjectDetail, PublicGameView } from "@zm/platform-contracts";
import type { Client } from "./trial-client.js";

export async function checkCredits(admin:Client, publisher:Client, external:Client, guest:Client, app:string, path:string, version:string) {
  const v=(id:string)=>app+"/versions/"+id+"/credits";
  const list=(id=version)=>admin.ok<CreditRoster>(v(id));
  const info=(who:Client)=>who.ok<MyPortfolio>("/me/portfolio");
  const record=async(who:Client,index=0)=>(await info(who)).games![index]!;
  const endpoint=(id:string)=>"/me/portfolio/games/"+id;
  const view=()=>guest.ok<PublicGameView>(app.replace("/developer/apps/","/games/"));
  const current=async()=> (await view()).credits??[];
  const name="초록붓", work="초록붓이 그린 배경";
  await publisher.ok("/me/profile","PUT",{profileName:name});
  await external.ok("/me/profile","PUT",{profileName:"별빛"});
  const initial=await list();
  const artist=initial.periods.find(p=>p.name===name)!;
  const helper=initial.periods.find(p=>p.name==="별빛")!;
  const assignment={period:artist.id,workedOn:artist.until,work,retained:"배경 그리기",newWorkConfirmed:true};
  assert.equal((await external.call(v(version))).status,403);
  assert.equal((await admin.call(v(version),"POST",{...assignment,period:randomUUID()})).status,409);
  assert.equal((await admin.call(v(version),"POST",{...assignment,workedOn:"1970-01-01"})).status,409);
  assert.equal((await admin.call(v(version),"POST",{...assignment,newWorkConfirmed:false})).status,400);
  await admin.ok(v(version),"POST",assignment);
  assert.equal((await admin.call(v(version),"POST",assignment)).status,409);
  const panel=(await admin.ok<ProjectDetail>(path)).admission!;
  const person=panel.people.find(m=>!m.member)!;
  await admin.ok(path+"/admission","POST",{revision:panel.revision,action:"remove",id:person.id});
  await publisher.ok(v(version),"POST",{...assignment,period:helper.id,work:"빛 반사 계산",retained:"게임 프로그래밍"});
  assert.equal((await external.call(path)).status,404);
  const self=await record(external);
  assert.equal(self.name,"별빛");
  const own=endpoint(self.id);
  const accept={action:"accept",name:"은하",work:self.work,revision:self.revision};
  assert.equal((await admin.call(own,"PUT",accept)).status,404);
  assert.equal((await external.call(own,"PUT",{...accept,name:" "})).status,400);
  await external.ok(own,"PUT",accept);
  await external.ok("/me/profile","PUT",{profileName:"새벽"});
  assert.equal((await record(external)).name,"은하");
  const select=async(selected=true)=>({action:"profile",selected,revision:(await record(external)).revision});
  assert.equal((await external.call(own,"PUT",await select())).status,409);
  const portfolio=await info(external);
  const link="/portfolios/"+(portfolio.shareId??(await external.ok<{shareId:string}>("/me/portfolio/sharing","PUT",
    {enabled:true,revision:portfolio.revision})).shareId);
  const shared=async()=> (await guest.ok<PortfolioView>(link)).games??[];
  const profile=async()=> (await publisher.ok<PortfolioView>("/members/"+portfolio.memberId)).games??[];
  const artistRecord=initial.records;
  assert.equal(artistRecord.length,0);
  return {
    async firstRelease() {
      assert.deepEqual(await current(),[{name:"은하",work:self.work}]);
      assert.deepEqual(await shared(),[]);
      await external.ok(own,"PUT",await select());
      assert.deepEqual(await shared(),[{game:"달빛 정원",version:"1",work:self.work}]);
      assert.deepEqual(await shared(),await profile());
      const before=await select();
      await external.ok(own,"PUT",{action:"hide",revision:before.revision});
      assert.deepEqual(await current(),[]);
      assert.deepEqual(await shared(),[]);
      await external.ok(own,"PUT",{...accept,revision:(await record(external)).revision});
      assert.equal((await external.call(own,"PUT",before)).status,409);
      assert.deepEqual(await shared(),[]);
      await external.ok(own,"PUT",await select());
      const credit=(await list()).records.find(r=>r.work===self.work)!;
      assert.ok("id" in credit);
      const next="반사와 그림자 계산";
      const stale=(await record(external)).revision;
      await publisher.ok(v(version)+"/"+credit.id,"PUT",{revision:credit.revision,work:next,retained:"게임 프로그래밍",newWorkConfirmed:true});
      assert.deepEqual(await current(),[]);
      assert.deepEqual(await profile(),[]);
      assert.equal((await external.call(own,"PUT",{...accept,revision:stale})).status,409);
      await external.ok(own,"PUT",{...accept,work:next,revision:(await record(external)).revision});
      assert.deepEqual(await current(),[{name:"은하",work:next}]);
      assert.deepEqual(await shared(),[]);
      const artistChoice=await record(publisher);
      await publisher.ok(endpoint(artistChoice.id),"PUT",{action:"accept",revision:artistChoice.revision,name:"구름",work});
      assert.equal((await current()).length,2);
    },
    async secondRelease() {
      assert.deepEqual(await current(),[]);
      await external.ok(own,"PUT",await select());
      assert.deepEqual(await shared(),[{game:"별의 정원",version:"1",work:"반사와 그림자 계산"}]);
    },
    async stopped() {
      assert.deepEqual(await shared(),[]);
      assert.deepEqual(await profile(),[]);
      const listed=await guest.ok<{id:string}[]>("/games?q="+encodeURIComponent("별의 정원"));
      assert.ok(!listed.some(g=>app.endsWith(g.id)));
      assert.equal((await guest.call(app.replace("/developer/apps/","/games/"))).status,404);
      assert.equal((await record(external)).selected,true);
    },
    async resumed() {
      assert.equal((await shared()).length,1);
      assert.deepEqual(await shared(),await profile());
      assert.ok((await guest.ok<{id:string}[]>("/games?q="+encodeURIComponent("별의 정원"))).some(g=>app.endsWith(g.id)));
    },
    async withdrawn(v2:string) {
      const after=await list();
      assert.deepEqual(after.records.find(r=>r.work==="배경 그리기"),{work:"배경 그리기"});
      assert.doesNotMatch(JSON.stringify(after),/초록붓|구름/);
      await admin.ok(v(v2),"POST",{...assignment,work:"초록붓의 음악",retained:"음악 작곡"});
      assert.deepEqual((await list(v2)).records,[{work:"음악 작곡"}]);
      assert.deepEqual(await current(),[]);
      assert.equal((await shared()).length,1);
    },
    async deleted() { assert.deepEqual(await shared(),[]); },
  };
}
