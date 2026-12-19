import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { Candidates, Collaboration, MyActivity, MyPortfolio, MyProjects, MyStudios, PortfolioView,
  ProjectDetail, ProjectPublication, ProjectSummary, StudioView } from "@zm/platform-contracts";
import type { Client } from "./trial-client.js";

// Reuse two accounts across the four combinations to catch accidental cross-project access.
export async function collaborate(maker:Client,partner:Client,visitor:Client) {
  const root="/me/projects";
  const consent="/me/collaboration";
  const profile=(who:Client)=>who.ok<MyPortfolio>("/me/portfolio");
  const work="매트릭스 도구 제작";
  const preference=await partner.ok<Collaboration>(consent);
  await partner.ok(consent,"PUT",{enabled:true,work,revision:preference.revision});
  const studio=(name:string)=>maker.ok<StudioView>("/me/studios","POST",{name,requestId:randomUUID()});
  const kept=await studio("함께 운영하는 다른 스튜디오");
  const links=async(who:Client)=>{
    const current=await profile(who);
    const sharing=current.shareId??(await who.ok<{shareId:string}>("/me/portfolio/sharing","PUT",
      {enabled:true,revision:current.revision})).shareId;
    return {url:"/portfolios/"+sharing,member:"/members/"+current.memberId};
  };
  const inspect=async(who:Client,project:string,expected:string[])=>{
    const {url,member}=await links(who);
    for(const view of [await visitor.ok<PortfolioView>(url),await maker.ok<PortfolioView>(member)]) {
      assert.deepEqual(view.items.filter(c=>c.projectId===project).map(c=>c.work),expected);
      assert.doesNotMatch(JSON.stringify(view),/비공개 검토본|내부 작업 대화/);
    }
  };
  const activity=()=>partner.ok<MyActivity>(root+"/activity");
  for(const owner of ["personal","studio"]) for(const kind of ["web","tool"]) {
    const label=(owner==="personal"?"개인":"공방")+(kind==="tool"?" 색상 도구":" 산책 지도");
    const team=owner==="studio"?await studio(label):undefined;
    const project=await maker.ok<ProjectSummary>(root,"POST",{owner,kind,name:label,requestId:randomUUID(),
      ...(team?{studioId:team.id,memberMode:"free",external:{allowed:true,mode:"approval"}}:{})});
    const p=root+"/"+project.id;
    const pub="/projects/"+project.id;
    const detail=(who:Client)=>who.ok<ProjectDetail>(p);
    if(team) await maker.ok(p+"/join","POST",{});
    const post={published:true,revision:0};
    await maker.ok(p+"/intro","PUT",{...post,content:label+" 소개"});
    const source:Record<string,string>={};
    if(kind==="web") {
      await maker.ok(p+"/recruit","PUT",{...post,content:label+" 동료를 구합니다."});
      const results=await visitor.ok<{id:string}[]>("/projects?"+new URLSearchParams({q:label,section:"recruit"}));
      assert.ok(results.some(r=>r.id===project.id));
      await partner.ok(p+"/applications","POST",{message:"지도를 함께 그리겠습니다.",revision:1});
      const application=(await partner.ok<MyProjects>(root)).sentApplications.find(a=>a.projectId===project.id)!;
      source.applicationId=application.id;
      await maker.ok(p+"/applications/"+application.id+"/replies","POST",{requestId:randomUUID(),message:"함께해요."});
    } else {
      const candidate=(await maker.ok<Candidates>(p+"/candidates?q="+encodeURIComponent(work))).items[0]!;
      const offer=await maker.ok<{id:string}>(p+"/proposals","POST",{candidateId:candidate.id,requestId:randomUUID(),message:"도구를 만들어요."});
      await partner.ok(p+"/proposals/"+offer.id+"/replies","POST",{requestId:randomUUID(),message:"좋아요."});
      source.proposalId=offer.id;
    }
    const requests=p+"/join-requests";
    const request=await partner.ok<{id:string}>(requests,"POST",team && kind==="web"?{via:"recruit"}:source);
    assert.equal((await partner.call(p)).status,404);
    await maker.ok(requests+"/"+request.id+"/approve","POST",{});
    const make=(title:string)=>maker.ok<{id:string}>(p+"/outputs","POST",{title,description:label,url:null,requestId:randomUUID()});
    const hidden=await make("비공개 검토본");
    const result=await make(label+" 공개본");
    const out=p+"/outputs/"+result.id;
    const tasks:string[]=[];
    const credits:string[]=[];
    for(const who of [maker,partner]) {
      const assigneeId=(await detail(who)).work!.members.find(m=>m.self)!.id;
      const title=who===maker?"첫 화면 구현":"결과 확인";
      const {id}=await maker.ok<{id:string}>(p+"/tasks","POST",{title,description:label,assigneeId,requestId:randomUUID()});
      const path=p+"/tasks/"+id;
      tasks.push(path);
      await partner.ok(path+"/replies","POST",{message:"내부 작업 대화",requestId:randomUUID()});
      await maker.ok(path);
      await who.ok(path,"PUT",{revision:0,state:"done"});
      const contribution=async(target:string)=>who.ok<{id:string}>(target+"/contributions","POST",
        {work:title,taskId:id,requestId:randomUUID()});
      const credit=await contribution(out);
      credits.push("/me/portfolio/contributions/"+credit.id);
      await inspect(who,project.id,[]);
    }
    assert.ok((await activity()).tasks.some(t=>p+"/tasks/"+t.id===tasks[1]));
    assert.ok((await detail(partner)).work!.tasks.length===2);
    const intro=()=>visitor.ok<ProjectPublication>(pub+"/intro");
    assert.equal((await intro()).game,null);
    assert.equal((await intro()).outputs!.length,0);
    await maker.ok(out,"PUT",post);
    assert.deepEqual((await intro()).outputs!.map(o=>o.id),[result.id]);
    assert.ok(!JSON.stringify(await intro()).includes(hidden.id));
    await maker.ok(credits[0]!,"PUT",{selected:true,revision:0});
    await partner.ok(credits[1]!,"PUT",{selected:true,revision:0});
    await inspect(maker,project.id,["첫 화면 구현"]);
    await inspect(partner,project.id,["결과 확인"]);
    await maker.ok(out,"PUT",{published:false,revision:1});
    await inspect(partner,project.id,[]);
    assert.deepEqual((await intro()).outputs,[]);
    await maker.ok(out,"PUT",{published:true,revision:2});
    await inspect(partner,project.id,["결과 확인"]);
    if(team) {
      const controls=(await detail(maker)).admission!;
      const member=controls.people.find(c=>!c.member && c.action==="remove")!;
      await maker.ok(p+"/admission","POST",{action:"remove",id:member.id,revision:controls.revision});
      assert.equal((await partner.call(tasks[1]!)).status,404);
      assert.equal((await partner.call(tasks[1]!+"/replies","POST",{requestId:randomUUID(),message:"추가"})).status,404);
      assert.equal((await partner.call(p)).status,404);
      assert.ok(!(await activity()).tasks.some(t=>t.projectId===project.id));
      const studios=()=>maker.ok<MyStudios>("/me/studios");
      const current=(await studios()).studios.find(s=>s.id===team.id)!;
      await maker.ok("/me/studios/"+team.id+"/people","POST",{action:"end",name:team.name,revision:current.revision});
      assert.ok((await studios()).studios.some(s=>s.id===kept.id && s.name===kept.name));
      assert.equal((await intro()).ended,true);
      assert.equal((await maker.call(tasks[0]!)).status,404);
      assert.equal((await visitor.call(pub+"/recruit")).status,404);
      await inspect(maker,project.id,["첫 화면 구현"]);
      await inspect(partner,project.id,["결과 확인"]);
    }
    await partner.ok(credits[1]!,"PUT",{selected:false,revision:1});
    await inspect(partner,project.id,[]);
    await inspect(maker,project.id,["첫 화면 구현"]);
  }
  const old=await links(partner);
  await partner.ok("/me/portfolio/sharing","PUT",{enabled:false,revision:(await profile(partner)).revision});
  assert.equal((await visitor.call(old.url)).status,404);
  assert.notEqual((await links(partner)).url,old.url);
  assert.equal((await visitor.call(old.url)).status,404);
}
