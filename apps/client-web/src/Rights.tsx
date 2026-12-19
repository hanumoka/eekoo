import { useEffect, useState } from "react";
import { api,errorMessage } from "@zm/api-client";
import type { MakerReview } from "@zm/platform-contracts";
import { Link,paths } from "@zm/ui/router";
import type { RunAction } from "@zm/ui/types";

export function RightsForm() {
  const [token]=useState(()=>new URLSearchParams(location.hash.slice(1)).get("verify"));
  const [initial]=useState(()=>new URLSearchParams(location.search).get("game"));
  const [named,setNamed]=useState(false);
  const [status,setStatus]=useState(token?"checking":"form");
  const [error,fail]=useState("");
  useEffect(()=>{
    if(!token) return;
    history.replaceState(null,"",location.pathname);
    let active=true;
    void api("/rights/confirm","POST",{token}).then(()=>{if(active)setStatus("confirmed");},e=>{
      if(active){fail(errorMessage(e));setStatus("form");}
    });
    return ()=>{active=false;};
  },[token]);
  return <section className="rights rights-intake">
    <Link to={paths.explore()}>탐색으로</Link>
    <h1>게임 배포 권한 이의 제기</h1>
    {status==="checking"?<p role="status">회신 주소를 확인하고 있어요.</p>:
      status==="confirmed"?<div role="status"><h2>접수 완료</h2>
        <p>운영자가 검토한 뒤 추가 자료가 필요하면 이메일로 요청합니다. 요청 메일에 답장해 주세요.</p></div>:
      status==="pending"?<div role="status"><h2>이메일 확인 대기</h2>
        <p>15분 안에 회신 주소로 보낸 확인 링크를 누르면 접수됩니다. 시험 환경에서는 개발용 메일함에서 확인해 주세요.</p></div>:<>
      <p>내 작업이 허락한 범위를 벗어나 쓰였다면 로그인 없이 검토를 요청할 수 있어요. 운영자가 먼저 검토하며, 접수만으로 게임을 중지하지 않습니다.</p>
      <form className="rights-form" onSubmit={async e=>{
        e.preventDefault();
        const fields=Object.fromEntries(new FormData(e.currentTarget));
        setStatus("sending");fail("");
        try{await api("/rights","POST",fields);setStatus("pending");}
        catch(err){fail(errorMessage(err));setStatus("form");}
      }}>
        <label>회신 이메일<input type="email" name="email" autoComplete="email" maxLength={254} required/>
          <small>운영자만 확인합니다. 시험에는 가상 주소를 사용해 주세요.</small></label>
        <fieldset><legend>대상 게임</legend>
          <label className="rights-check"><input type="checkbox" checked={named} onChange={e=>setNamed(e.target.checked)}/>공유 주소를 모릅니다</label>
          {named?<><label>게임 이름<input name="game" required maxLength={160}/></label>
            <label>제작자 또는 스튜디오 이름<input name="creator" required maxLength={160}/></label></>:
            <label>게임 공유 주소<input name="url" type="url" required maxLength={512}
              defaultValue={initial?new URL(paths.game(initial),location.origin).href:""}/></label>}
        </fieldset>
        <label>문제가 된 작업<textarea name="work" maxLength={2000} required rows={2} placeholder="예) 두 번째 스테이지의 배경 그림"/></label>
        <label>이의 사유<textarea name="reason" maxLength={2000} required rows={3}
          placeholder="허락한 범위와 실제로 사용된 부분이 어떻게 다른지 알려 주세요."/></label>
        {error && <p role="alert">{error}</p>}
        <button className="primary" disabled={status==="sending"}>확인 이메일 받기</button>
      </form>
    </>}
  </section>;
}

const titles:Record<string,string>={ask:"운영자의 설명 요청",answer:"보낸 답변",additional:"보낸 추가 자료",missing:"자료 부족",insufficient:"중지 근거 부족"};
export function MakerRights({app,run,busy,revision}:{app:string;run:RunAction;busy:boolean;revision:number}) {
  const url="/developer/apps/"+app+"/rights";
  const [reviews,setReviews]=useState<MakerReview[]>([]);
  const [error,fail]=useState("");
  const [refresh,reload]=useState(0);
  useEffect(()=>{
    let active=true;
    void api<MakerReview[]>(url).then(rows=>{if(active){setReviews(rows);fail("");}},
      e=>{if(active){setReviews([]);fail(errorMessage(e));}});
    const update=()=>reload(n=>n+1);
    window.addEventListener("focus",update);
    return ()=>{active=false;window.removeEventListener("focus",update);};
  },[url,revision,refresh]);
  if(error)return <p role="alert">{error} <button onClick={()=>reload(n=>n+1)}>다시 확인</button></p>;
  if(!reviews.length)return null;
  return <section className="rights rights-maker">
    <h3>배포 권한 검토</h3>
    {reviews.map(c=>{
      const more=c.history.some(h=>h.kind==="insufficient");
      const answer=!c.outcome && c.askedAt && !c.history.some(h=>h.kind==="answer"||h.kind==="additional");
      return <details key={c.id}>
        <summary>버전 {c.version} · {c.outcome?"검토 종료":answer?"설명 요청":"검토 중"}</summary>
        {c.due && <p>답변 기한 <time>{new Date(c.due).toLocaleString("ko-KR")}</time></p>}
        {c.history.map((h,i)=><p className="preserve-lines" key={i}><strong>{titles[h.kind]}</strong> · {h.content}</p>)}
        {c.outcome!=="missing" && (answer||more) &&
          <form className="rights-form" key={c.revision} onSubmit={e=>{
            e.preventDefault();
            const content=new FormData(e.currentTarget).get("content");
            void run(async()=>{
              await api(url+"/"+c.id,"POST",{action:answer?"answer":"additional",content,revision:c.revision});
              reload(n=>n+1);
            },"운영자에게 전달했습니다.");
          }}>
            <label>{answer?"제작자 설명":"추가 자료"}<textarea name="content" maxLength={2000} required rows={3}/></label>
            <button className="primary" disabled={busy}>{answer?"답변 보내기":"자료 보내기"}</button>
          </form>}
      </details>;
    })}
  </section>;
}
