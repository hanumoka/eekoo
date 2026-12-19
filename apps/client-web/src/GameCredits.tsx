import { useEffect, useState } from "react";
import { IconDeviceGamepad2 } from "@tabler/icons-react";
import { api, errorMessage } from "@zm/api-client";
import { creditTasks, type CreditRoster, type MyGameContribution } from "@zm/platform-contracts";
import type { RunAction } from "@zm/ui/types";
import "./GameCredits.css";

type Controls = { busy:boolean; run:RunAction };
type RecordWithAccount = Extract<CreditRoster["records"][number], {id:string}>;

export function CreditList({url, ...controls}:Controls & {url:string}) {
  const [open,setOpen]=useState(false);
  const [data,setData]=useState<CreditRoster>();
  const [error,setError]=useState("");
  const [refresh,reload]=useState(0);
  useEffect(()=>{
    if(!open) return;
    let active=true;
    setData(undefined); setError("");
    void api<CreditRoster>(url).then(d=>{if(active) setData(d);},e=>{if(active) setError(errorMessage(e));});
    return ()=>{active=false;};
  },[open,url,refresh]);
  const props={...controls,url,refresh:()=>reload(v=>v+1)};
  return <details className="gc-list" onToggle={e=>setOpen(e.currentTarget.open)}>
    <summary>버전 기여자 관리</summary>
    {error && <p role="alert">{error} <button onClick={props.refresh}>다시 확인</button></p>}
    {open && !error && (!data ? <p role="status">명단을 확인하고 있어요.</p> : <>
      <p>팀 내부 기록입니다. 기여자가 이 버전의 이름과 맡은 일 공개에 동의하면 게임 소개에도 표시됩니다.</p>
      {data.records.map((r,i)=>"id" in r ?
        <details className="gc-line" key={r.id}>
          <summary>{r.name??"활동명 미설정"} · {r.work} <span>수정</span></summary>
          <CreditForm {...props} record={r} periods={[]}/>
        </details> : <p key={i}>{r.work}</p>)}
      {data.periods.length ? <CreditForm {...props} periods={data.periods}/> :
        <p>파일을 올리기 전에 참여한 사람이 없습니다.</p>}
    </>)}
  </details>;
}

function CreditForm({url,record,periods,busy,run,refresh}:Controls & {
  url:string;record?:RecordWithAccount;periods:CreditRoster["periods"];refresh:()=>void;
}) {
  const [selected,select]=useState("");
  const period=periods.find(p=>p.id===selected);
  const [checked,check]=useState(false);
  return <form className="gc-form" onChange={e=>{if(e.target.getAttribute("name")!=="confirmed") check(false);}}
    onSubmit={e=>{
      e.preventDefault();
      const data=new FormData(e.currentTarget);
      const retained=data.get("retained");
      const body={work:period?.withdrawn?retained:data.get("work"),retained,newWorkConfirmed:checked};
      void run(async()=>{
        if(record) await api(url+"/"+record.id,"PUT",{...body,revision:record.revision});
        else await api(url,"POST",{...body,period:selected,workedOn:data.get("day")});
        refresh();
      },record?"기여 기록을 수정했습니다.":"이번 버전에 기여 기록을 추가했습니다.");
    }}>
    {record?<p>맡은 일을 바꾸면 기여자가 다시 동의할 때까지 작품과 프로필에서 숨깁니다.</p>:<>
      <label>작업한 사람<select required value={selected} onChange={e=>select(e.target.value)}>
        <option value="">참여 이력 선택</option>
        {periods.map(p=><option key={p.id} value={p.id}>{p.withdrawn?"탈퇴한 회원":p.name??"활동명 미설정"} · {p.id.slice(0,6)} · {p.from} ~ {p.until}</option>)}
      </select></label>
      {period && <label>작업 날짜 · 한국 시간<input key={selected} required type="date" name="day"
        min={period.from} max={period.until} defaultValue={period.until}/></label>}
    </>}
    {!period?.withdrawn && <label>이 버전에서 맡은 일<input name="work" required maxLength={240}
      placeholder="예) 정원의 낮과 밤 배경을 그렸어요." defaultValue={record?.work}/></label>}
    <label>{period?.withdrawn?"이름 없이 기록할 작업":"계정 탈퇴 후에도 남길 작업"}
      <select name="retained" required defaultValue={record?.retained??""}>
        <option value="">작업 선택</option>
        {creditTasks.map(t=><option key={t}>{t}</option>)}
      </select>
    </label>
    <label className="gc-check"><input name="confirmed" type="checkbox" checked={checked}
      onChange={e=>check(e.target.checked)}/>이번 버전에서 실제로 새로 한 일임을 확인했습니다.</label>
    <button className="primary" disabled={!checked||busy}>{record?"작업 설명 저장":"기여자 등록"}</button>
  </form>;
}

export function CreditChoice({item:c,busy,run}:Controls & {item:MyGameContribution}) {
  const [name,rename]=useState(c.name);
  const accepted=c.choice==="accepted";
  const save=(change:object,message:string)=>void run(async()=>{
    await api("/me/portfolio/games/"+c.id,"PUT",{revision:c.revision,...change});
  },message);
  return <article className="pf-choice gc-choice" aria-label={c.game+" 버전 "+c.version}>
    <div className="pf-label"><IconDeviceGamepad2 size={19} aria-hidden="true"/>팀 게임 · 버전 {c.version}</div>
    <h3>{c.game}</h3>
    <div className="pf-work">{c.work}</div>
    <div className="gc-form">
      <label>이 버전에서 쓸 이름<input value={name} onChange={e=>rename(e.target.value)} maxLength={40}/></label>
      <small>{accepted?"‘"+c.name+"’ 이름과 맡은 일 공개에 동의했어요.":"이름과 맡은 일을 작품과 프로필에서 숨기고 있어요."}
        {" "}프로필 활동명은 바뀌지 않아요.</small>
      <div className="actions">
        <button className="primary" disabled={busy||!name.trim()||(accepted&&c.name===name.trim())}
          onClick={()=>save({action:"accept",name,work:c.work},"이 버전의 이름과 맡은 일 공개에 동의했습니다.")}>
          {accepted?"새 이름으로 공개 동의":"이름과 맡은 일 공개 동의"}</button>
        {c.choice!=="hidden" && <button disabled={busy} onClick={()=>save({action:"hide"},"작품과 프로필에서 숨겼습니다.")}>
          {accepted?"공개 동의 철회":"공개하지 않기"}</button>}
      </div>
    </div>
    {accepted && <div className="pr-title">
      <small>{!c.released?"버전 공개 후 선택 가능":!c.available?
        (c.selected?"공개 중단으로 숨김 · 표시 선택 유지":"게임과 프로젝트 소개 공개 시 표시"):
        c.selected?"프로필에 표시 중":"게임 이름과 버전, 맡은 일만 표시해요."}</small>
      <button disabled={busy||!c.released} onClick={()=>save({action:"profile",selected:!c.selected},
        c.selected?"프로필에서 숨겼습니다.":"프로필에 표시할 기여로 선택했습니다.")}>
        {c.selected?"표시 해제":"프로필에 표시"}</button>
    </div>}
  </article>;
}
