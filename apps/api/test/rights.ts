import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { MakerReview,RightsInbox,AppSessionView } from "@zm/platform-contracts";
import type { Database } from "../src/db.js";
import type { Client } from "./trial-client.js";

export function rightsHarness(db:Database,admin:Client,guest:Client) {
  const operator="/operator/rights",mailbox="http://localhost:14448";
  const inbox=()=>admin.ok<RightsInbox>(operator);
  const creator=(game:string)=>"/developer/apps/"+game+"/rights";
  const form={email:"art@example.test",game:"정원 원작",creator:"정원사",work:"원화",reason:"시험판만 허락했습니다. art@example.test"};
  async function open(game:string,version:string,link=true) {
    const before=(await inbox()).reviews.length;
    if(link) {
      const {email,work,reason}=form;
      await guest.ok("/rights","POST",{email,work,reason,url:"http://localhost:4300/games/"+game});
    } else await guest.ok("/rights","POST",form);
    assert.equal((await inbox()).reviews.length,before);
    const sent=await db.pool.query<{link:string}>(`SELECT link FROM rights_mail WHERE link IS NOT NULL ORDER BY created_at DESC LIMIT 1`);
    const token=sent.rows[0]!.link.split("#verify=")[1]!;
    for(let n=0;n<2;n++)assert.deepEqual(await guest.ok("/rights/confirm","POST",{token}),{state:"confirmed"});
    const list=await inbox();
    assert.equal(list.reviews.length,before+1);
    const id=list.reviews[0]!.id;
    const state=async()=> (await inbox()).reviews.find(c=>c.id===id)!;
    const act=async(action:string,data:object={},status=200)=>{
      const revision=(await state()).revision;
      const result=await admin.call(operator+"/"+id,"POST",{action,revision,...data});
      assert.equal(result.status,status,action+" "+String(result.data.code));
    };
    const mail=async()=> (await db.pool.query<{id:string;recipient:string;content:string;can_reply:boolean}>(
      "SELECT * FROM rights_mail WHERE case_id=$1 AND link IS NULL ORDER BY created_at DESC",[id])).rows;
    const reply=async(content:string)=>{
      const message=(await mail()).find(m=>m.can_reply)!;
      const res=await fetch(mailbox+"/reply/"+message.id,{method:"POST",redirect:"manual",
        headers:{origin:mailbox,"content-type":"application/x-www-form-urlencoded"},body:new URLSearchParams({content})});
      assert.equal(res.status,303);
    };
    const attach=async()=>act("attach",{reply:(await state()).replies[0]!.id,checked:true});
    const path=creator(game);
    const maker=async(who:Client)=>(await who.ok<MakerReview[]>(path)).find(c=>c.id===id);
    const ask={content:"그림 사용 범위를 알려 주세요."};
    const answer=(who:Client,revision:number,action="answer")=>who.call(path+"/"+id,"POST",
      {action,revision,content:"원작자의 허락 범위를 확인 중입니다."});
    const ready={checked:true,content:"양쪽의 기록과 공개판을 대조했습니다."};
    await act("match",{game,version:randomUUID()},409);
    await act("match",{game,version});
    return {id,state,act,mail,reply,attach,path,maker,ask,answer,ready};
  }
  async function personal(game:string,version:string,owner:Client) {
    assert.equal((await guest.call("/rights","POST",{...form,creator:""})).status,400);
    assert.equal((await guest.call("/rights","POST",{...form,url:"https://example.com/"})).status,400);
    assert.equal((await guest.call("/rights/confirm","POST",{token:"invalid".repeat(4)})).status,400);
    assert.equal((await owner.call(operator)).status,403);
    const x=await open(game,version,false);
    await x.act("request",x.ask);
    await x.act("missing",x.ready,409);
    await db.pool.query("UPDATE rights_cases SET evidence_at=now()-interval '15 days' WHERE id=$1",[x.id]);
    assert.ok((await x.state()).overdue);
    assert.equal((await x.state()).outcome,null);
    const revision=(await x.state()).revision;
    await x.act("missing",x.ready);
    await x.act("missing",{...x.ready,revision},409);
    assert.equal((await x.mail()).length,2);
    assert.equal(await x.maker(owner),undefined);
    await x.reply("늦게 찾은 자료");
    await x.attach();
    assert.equal((await x.state()).outcome,null);
    await x.act("ask",x.ask);
    const current=(await x.maker(owner))!;
    await x.act("insufficient",x.ready,409);
    await db.pool.query("UPDATE rights_cases SET asked_at=now()-interval '15 days' WHERE id=$1",[x.id]);
    assert.ok((await x.state()).makerOverdue);
    assert.equal((await x.answer(owner,current.revision)).status,200);
    await x.act("insufficient",{...x.ready,revision:(await x.state()).revision-1},409);
    await x.act("insufficient",x.ready);
    assert.equal((await x.state()).outcome,"insufficient");
    await x.reply("공개판 허락 기록");
    await x.attach();
    assert.equal((await x.answer(owner,current.revision,"additional")).status,200);
    const history=(await x.state()).history;
    for(const kind of ["missing","insufficient","answer","additional"]) assert.ok(history.some(e=>e.kind===kind));
    assert.equal(history.filter(e=>e.kind==="attach").length,2);
  }
  async function team(game:string,version:string,person:Client,external:Client,appoint:(enabled:boolean)=>Promise<void>) {
    const x=await open(game,version);
    const play=await person.ok<AppSessionView>("/preview-sessions","POST",{versionId:version,confirmed:true});
    const session="/app-sessions/"+play.id;
    assert.equal((await external.call(x.path)).status,403);
    assert.equal(await x.maker(person),undefined);
    await x.act("ask",{content:form.reason},400);
    await x.act("ask",x.ask);
    const request=(await x.maker(person))!;
    assert.ok(!JSON.stringify(request).includes(form.email));
    assert.ok((await x.mail()).every(m=>m.recipient!==form.email&&!m.content.includes(form.email)&&!m.content.includes(x.ask.content)));
    await appoint(false);
    assert.equal((await person.call(x.path)).status,403);
    assert.equal((await x.answer(person,request.revision)).status,403);
    await appoint(true);
    assert.equal((await x.maker(person))?.due,request.due);
    await x.act("request",x.ask);
    await db.pool.query("UPDATE rights_cases SET evidence_at=now()-interval '15 days' WHERE id=$1",[x.id]);
    await x.reply("공개는 제외했습니다.");
    await x.act("missing",x.ready,409);
    await x.attach();
    await x.act("missing",x.ready,409);
    await person.ok(session);
    const action=async()=>({...x.ready,gameRevision:(await inbox()).games.find(g=>g.id===game)!.revision});
    await x.act("stop",{...await action(),content:" "},400);
    await x.act("stop",await action());
    assert.equal((await guest.call("/games/"+game)).status,404);
    assert.equal((await person.call(session)).status,403);
    assert.equal((await x.state()).due,request.due);
    assert.equal((await x.answer(person,request.revision)).status,200);
    await x.act("insufficient",x.ready,409);
    await x.act("lift",await action());
    await guest.ok("/games/"+game);
    const notices=(await x.mail()).filter(m=>m.recipient===form.email&&!m.can_reply);
    assert.equal(notices.length,2);
    for(const n of notices) assert.ok(!n.content.includes(x.ready.content));
    await x.act("insufficient",x.ready);
    const y=await open(game,version);
    await y.act("ask",y.ask);
    const early=(await y.maker(person))!.revision;
    await db.pool.query("UPDATE rights_cases SET asked_at=now()-interval '15 days' WHERE id=$1",[y.id]);
    await y.act("insufficient",y.ready);
    assert.equal((await y.answer(person,early)).status,409);
    assert.equal((await y.answer(person,early,"additional")).status,200);
    assert.equal((await x.state()).outcome,"insufficient");
  }
  return {personal,team,open};
}
