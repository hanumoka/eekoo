import { useEffect, useState } from "react";
import { api, errorMessage } from "@zm/api-client";
import type { MyStudios, StudioPeople, StudioView } from "@zm/platform-contracts";
import type { RunAction } from "@zm/ui/types";
import "./StudioPeople.css";

type Controls = { busy: boolean; run: RunAction };

export function StudioInvites({ data, busy, run, refresh }: Controls & { data: MyStudios; refresh: () => void }) {
  function issue(enabled: boolean) {
    void run(async () => {
      await api("/me/studios/contact","POST",{enabled});
    }, enabled ? "내 초대 번호를 만들었습니다." : "초대 번호를 지웠습니다.");
  }
  function reply(studio: string, id: string, accept: boolean) {
    void run(async () => {
      await api(`/me/studios/${studio}/reply`,"POST",{id,accept});
    }, accept ? "스튜디오에 가입했습니다." : "초대를 거절했습니다.");
  }
  return <div className="sp-inbox">
    <div className="sp-line">
      <h3>스튜디오 초대</h3><button disabled={busy} onClick={refresh}>초대 새로고침</button>
    </div>
    {data.invitations?.map(i=><div className="sp-entry" key={i.id}>
      <strong>{i.name}</strong>
      <p>수락하면 스튜디오에 가입하고 자동 참여가 설정된 프로젝트에도 참여합니다.</p>
      <div className="sp-buttons">
        <button className="primary" disabled={busy} onClick={()=>reply(i.studioId,i.id,true)}>가입 수락</button>
        <button disabled={busy} onClick={()=>reply(i.studioId,i.id,false)}>가입 거절</button>
      </div>
    </div>)}
    <details className="sp-details">
      <summary>내 초대 번호</summary>
      <p>가입하려는 스튜디오의 관리자에게 이 번호를 알려 주세요. 한 번 초대를 보낼 때만 쓸 수 있고, 직접 수락해야 가입됩니다.</p>
      {data.contact ? <><input readOnly aria-label="내 초대 번호" value={data.contact} onFocus={e=>e.target.select()} />
        <div className="sp-buttons">
          <button onClick={()=>void run(async()=>{await navigator.clipboard.writeText(data.contact!);},"초대 번호를 복사했습니다.")}>번호 복사</button>
          <button disabled={busy} onClick={()=>issue(false)}>번호 지우기</button>
        </div></> : <button disabled={busy} onClick={()=>issue(true)}>초대 번호 만들기</button>}
    </details>
  </div>;
}

export function PeoplePanel({ team, userId, revision, busy, run, refresh }: Controls & {
  team: StudioView; userId: string; revision: number; refresh: () => void;
}) {
  const [open,setOpen]=useState(false);
  const [data,setData]=useState<StudioPeople>();
  const [error,setError]=useState("");
  const [contact,setContact]=useState("");
  const [confirm,setConfirm]=useState<"end" | "leave" | null>(null);
  const [name,setName]=useState("");
  const path=`/me/studios/${team.id}/people`;
  useEffect(()=>{
    if (!open) return;
    let active=true;
    void api<StudioPeople>(path).then(next=>{
      if (!active) return;
      if (userId!==next.userId) throw new Error("로그인 계정을 확인해 주세요.");
      setData(next); setError("");
    }).catch(e=>{if (active) {setError(errorMessage(e)); setData(undefined);}});
    return ()=>{active=false;};
  },[open,userId,revision,path]);
  function send(body: Record<string,unknown>, message: string) {
    void run(async()=>{
      await api(path,"POST",body);
      setContact(""); setConfirm(null); setName("");
    },message);
  }
  const me=data?.members.find(m=>m.self);
  const admin=me?.role==="admin", transfer=data?.succession;
  const title=(m: StudioPeople["members"][number])=>(m.name ?? "활동명 미설정")+(m.self?" (나)":"");
  return <details className="sp-details sp-team" onToggle={e=>{setOpen(e.currentTarget.open);if(!e.currentTarget.open)setData(undefined);}}>
    <summary>구성원과 권한</summary>
    {error && <p role="alert">{error}</p>}
    {open && !error && !data && <p role="status">구성원을 확인하고 있습니다.</p>}
    {open && data && me && <>
      {transfer?.successor===me.id && <div className="sp-entry">
        <strong>관리자 후임으로 지명됐습니다</strong>
        <p>수락하면 지금부터 관리자가 됩니다. 기존 관리자는 일반 구성원으로 남습니다.</p>
        <div className="sp-buttons">
          <button className="primary" disabled={busy} onClick={()=>send({action:"succeed",id:transfer.id,accept:true},"관리자 권한을 받았습니다.")}>관리자 수락</button>
          <button disabled={busy} onClick={()=>send({action:"succeed",id:transfer.id,accept:false},"지명을 거절했습니다.")}>지명 거절</button>
        </div>
      </div>}
      {data.members.map(m=><div className="sp-line sp-member" key={m.id}>
        <div><strong>{title(m)}</strong><small>{m.role==="admin"?"관리자":"구성원"} · {m.id.slice(0,8)}</small></div>
        {admin && m.role==="member" && (!transfer
          ? <button disabled={busy} onClick={()=>send({action:"nominate",member:m.id},"수락하면 관리자 권한이 이전됩니다.")}>후임 지명</button>
          : transfer.successor===m.id && <button disabled={busy} onClick={()=>send({action:"revoke",id:transfer.id},"지명을 취소했습니다.")}>지명 취소</button>)}
      </div>)}
      {admin && <>
        {data.transfers.map(t => <div key={t.id} className="sp-entry">
          <strong>{t.name} 운영 요청</strong>
          <p>{t.owner ?? "활동명 미설정"} · 참여 {t.participants}명 · {t.project.slice(0,8)}</p>
          <p>수락하면 이 팀이 기존 프로젝트를 운영합니다. 구성원은 자유롭게 참여하고 새 외부 참여는 닫아 둡니다. 기존 참여자는 유지합니다.</p>
          <div className="sp-buttons">
            <button disabled={busy} onClick={()=>send({action:"transfer",id:t.id,accept:true},"프로젝트 운영을 맡았습니다.")}>운영 수락</button>
            <button disabled={busy} onClick={()=>send({action:"transfer",id:t.id,accept:false},"운영 요청을 거절했습니다.")}>운영 거절</button>
          </div>
        </div>)}
        <form onSubmit={e=>{e.preventDefault();send({action:"invite",address:contact.trim()},"스튜디오 초대를 보냈습니다.");}}>
          <label>동료의 초대 번호<input required value={contact} disabled={busy} placeholder="동료가 프로필에서 만든 번호"
            onChange={e=>setContact(e.target.value)} maxLength={60} /></label>
          <button disabled={busy || !contact.trim()}>스튜디오 초대 보내기</button>
        </form>
        {data.invitations.map(i=><div key={i.id} className="sp-line sp-member">
          <div>{i.name??"활동명 미설정"}<small>수락 대기 · {i.id.slice(0,8)}</small></div>
          <button disabled={busy} onClick={()=>send({action:"cancel",id:i.id},"초대를 취소했습니다.")}>초대 취소</button>
        </div>)}
        <label>프로젝트 운영 요청용 스튜디오 번호
          <input readOnly value={team.id} onFocus={e=>e.target.select()} />
        </label>
      </>}
      <div className="sp-buttons">
        <button disabled={busy} onClick={refresh}>구성원 새로고침</button>
        {(!admin || data.members.some(m=>!m.self && m.role==="admin")) &&
          <button disabled={busy} onClick={()=>setConfirm("leave")}>스튜디오 나가기</button>}
        {admin && <button disabled={busy} onClick={()=>setConfirm("end")}>스튜디오 해산</button>}
      </div>
      {admin && data.members.length>1 && !data.members.some(m=>!m.self && m.role==="admin") &&
        <p>팀을 유지하며 나가려면 다른 구성원을 후임으로 지명하고 수락을 기다려 주세요.</p>}
      {confirm==="leave" && <div className="sp-entry">
        <p>이 팀의 모든 프로젝트에서 내 참여와 공개 권한이 끝납니다. 계정과 다른 팀의 소속은 유지됩니다.</p>
        <div className="sp-buttons">
          <button disabled={busy} onClick={()=>send({action:"leave",membership:me.id},"스튜디오에서 나왔습니다.")}>나가기 확정</button>
          <button onClick={()=>setConfirm(null)}>취소</button>
        </div>
      </div>}
      {confirm==="end" && admin && <div className="sp-entry">
        <strong>{team.name}의 활동을 종료할까요?</strong>
        <p>모든 구성원이 이 팀에서 나가고 새 작업과 배포가 중단됩니다. 공개한 작품과 기여 기록, 각자의 계정과 다른 소속은 유지됩니다. 되돌릴 수 없습니다.</p>
        <label>확인할 스튜디오 이름<input value={name} onChange={e=>setName(e.target.value)}/></label>
        <div className="sp-buttons">
          <button disabled={busy || name!==team.name} onClick={()=>send({action:"end",revision:team.revision,name},"스튜디오 활동을 종료했습니다.")}>해산 확정</button>
          <button onClick={()=>{setName("");setConfirm(null);}}>취소</button>
        </div>
      </div>}
    </>}
    {error && <button onClick={refresh}>다시 불러오기</button>}
  </details>;
}
