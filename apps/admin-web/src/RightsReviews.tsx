import { useEffect, useState } from "react";
import { api,errorMessage } from "@zm/api-client";
import { paths } from "@zm/ui/router";
import type { RunAction } from "@zm/ui/types";
import type { RightsGame,RightsReview,RightsInbox } from "@zm/platform-contracts";

type Props={revision:number;busy:boolean;run:RunAction};
const title:Record<string,string>={
  match:"대상 확인",request:"자료 요청",attach:"답장 연결",ask:"제작자에게 설명 요청",answer:"제작자 답변",
  stop:"게임 중지",lift:"중지 해제",missing:"자료 부족",insufficient:"중지 근거 부족",additional:"제작자 추가 자료",
};
const state=(c:RightsReview)=>c.replies.length?"새 답장":c.outcome?title[c.outcome]:
  c.overdue?"자료 기한 경과":c.makerOverdue?"설명 기한 경과":c.stopped?"중지 후 검토":c.answeredAt?"답변 도착":"검토 중";
const date=(d:string)=>new Date(d).toLocaleString("ko-KR");

export function RightsReviews(props:Props) {
  const [data,show]=useState<RightsInbox>();
  const [selected,select]=useState("");
  const [error,fail]=useState("");
  const [tick,reload]=useState(0);
  useEffect(()=>{
    let active=true;
    void api<RightsInbox>("/operator/rights").then(rows=>{
      if(active){show(rows);fail("");}
    },e=>{if(active){fail(errorMessage(e));show(undefined);}});
    return ()=>{active=false;};
  },[props.revision,tick]);
  const item=data?.reviews.find(c=>c.id===selected)??data?.reviews[0];
  return <section className="rights rights-inbox">
    <a href={paths.admin()}>운영으로</a>
    <div className="actions"><h1>배포 권한 이의 검토</h1>
      <button disabled={props.busy} onClick={()=>reload(n=>n+1)}>목록 새로고침</button></div>
    {error && <p role="alert">{error}</p>}
    {data && !item && <p>회신 이메일 확인을 마친 이의가 없습니다.</p>}
    {data && item && <>
      <label>접수 내역<select value={item.id} onChange={e=>select(e.target.value)}>
        {data.reviews.map(c=><option key={c.id} value={c.id}>{state(c)} · {c.id.slice(0,6)} · {c.work.slice(0,42)}</option>)}
      </select></label>
      <Case key={item.id+":"+item.revision} item={item} games={data.games} {...props}/>
    </>}
  </section>;
}

function Case({item:c,games,run,busy}:Props & {item:RightsReview;games:RightsGame[]}) {
  const [gameId,pick]=useState(c.gameId??"");
  const [decision,choose]=useState("");
  const game=games.find(g=>g.id===gameId);
  const act=(action:string,extra:object)=>void run(async()=>{
    await api("/operator/rights/"+c.id,"POST",{action,revision:c.revision,...extra});
  },title[action]+" 처리 결과를 기록했습니다.");
  const actions:string[]=[];
  if(!c.outcome) {
    if(!c.evidenceDue) actions.push("request");
    if(c.gameId && game && !game.ended && !c.askedAt) actions.push("ask");
    if(c.overdue && !c.replies.length) actions.push("missing");
    if(c.gameId && game && !game.stopped) {
      if(!c.replies.length && (!c.evidenceDue||c.attachedAt) && (c.answeredAt||game.ended||c.makerOverdue))
        actions.push("insufficient");
      actions.push("stop");
    }
  }
  if(c.stopped) actions.push("lift");
  const current=actions.includes(decision)?decision:"";
  const check=current==="missing"?"읽지 않은 답장이 없고 받은 자료로 판단하기 어렵습니다.":
    current==="insufficient"?"허락 범위와 실제 사용을 대조했고 다른 중지 사유도 없습니다.":
    current==="stop"?"허락 범위를 벗어난 근거를 확인했습니다. 모든 버전의 실행을 중지합니다.":
    current==="lift"?"문제가 해결됐습니다. 해제 후에도 제작자의 공개 중단은 유지합니다.":"";
  return <article className="rights-case">
    <header><strong>{state(c)}</strong> · {date(c.verifiedAt)}
      <h2>{c.work}</h2><p>{c.target}</p>
      <p className="preserve-lines">{c.reason}</p><small>운영자만 확인하는 회신 주소 · {c.email}</small>
    </header>
    {c.gameId?<p>확인한 게임 <strong>{game?.name??"관리 종료"} · 버전 {c.version}</strong>
      {game?.ended?" · 팀 활동 종료":""}{game?.stopped?" · 게임 중지 중":""}</p>:
      !c.outcome && <form className="rights-form" onSubmit={e=>{
        e.preventDefault();act("match",{game:gameId,version:new FormData(e.currentTarget).get("version")});
      }}>
        <label>대상 게임<select required value={gameId} onChange={e=>pick(e.target.value)}>
          <option value="">제출 내용과 대조해 선택</option>
          {games.map(g=><option key={g.id} value={g.id}>{g.name} · {g.creator} · {g.id}</option>)}
        </select></label>
        {game && <label>검토할 버전<select required key={game.id} name="version" defaultValue="">
          <option value="">버전 선택</option>
          {game.versions.map(v=><option value={v.id} key={v.id}>{v.label}</option>)}
        </select></label>}
        <button disabled={busy||!game}>게임과 버전 확인</button>
      </form>}
    {c.evidenceDue && <p>추가 자료 기한 · {date(c.evidenceDue)} {c.attachedAt?" · 자료 연결됨":""}</p>}
    {c.due && <p>제작자 설명 기한 · {date(c.due)} {c.answeredAt?" · 답변 도착":game?.ended?" · 대기 종료":""}</p>}
    {c.replies.map(r=><form className="rights-form" key={r.id} onSubmit={e=>{
      e.preventDefault();act("attach",{reply:r.id,checked:true});
    }}>
      <p>보낸 안내 · {r.mail}</p>
      <p className="preserve-lines">받은 답장 · {date(r.at)}<br/>{r.content}</p>
      <label className="rights-check"><input type="checkbox" required/>원래 안내와 대조해 같은 건의 새 자료임을 확인했습니다.</label>
      <button disabled={busy}>답장 연결하고 검토</button>
    </form>)}
    {c.history.length>0 && <ol>{c.history.map((h,i)=><li key={i} className="preserve-lines">
      <small>{date(h.at)}</small> <strong>{title[h.kind]}</strong> · {h.content}
    </li>)}</ol>}
    {!!actions.length && <form className="rights-form" onSubmit={e=>{
      e.preventDefault();
      const content=new FormData(e.currentTarget).get("content");
      const extra=current==="stop"||current==="lift"?{gameRevision:game?.revision}:{};
      act(current,{content,...extra,...(check?{checked:true}:{})});
    }}>
      <label>다음 조치<select required value={current} onChange={e=>choose(e.target.value)}>
        <option value="">검토 후 선택</option>
        {actions.map(a=><option value={a} key={a}>{title[a]}{a==="missing"||a==="insufficient"?"으로 종료":""}</option>)}
      </select></label>
      {current && <div key={current}>
        <label>{current==="ask"?"제작자에게 전달할 내용":current==="request"?"요청할 자료":"판단 사유"}
          <textarea name="content" required maxLength={2000} rows={3}/>
          <small>회신 주소를 포함하지 마세요. {current==="ask"?"운영자가 작성한 내용만 전달합니다.":""}</small></label>
        {check && <label className="rights-check"><input type="checkbox" required/>{check}</label>}
        <button className="primary" disabled={busy}>{title[current]} 확정</button>
      </div>}
    </form>}
  </article>;
}
