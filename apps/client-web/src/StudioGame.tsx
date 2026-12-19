import { useState } from "react";
import { api } from "@zm/api-client";
import type { TeamGame } from "@zm/platform-contracts";
import type { RunAction } from "@zm/ui/types";
import { Link, navigate, paths } from "@zm/ui/router";
import "./StudioGame.css";

export function StudioGame({ game, project, studio, run, busy }: {
  game: TeamGame; project: string; studio: string; run: RunAction; busy: boolean;
}) {
  const [name,setName]=useState("");
  const [original,setOriginal]=useState("");
  return <section className="sg-project">
    <h2>스튜디오 게임</h2>
    {game.game ? <>
      <p><strong>{game.game.name}</strong> · {studio}</p>
      <div className="pr-actions"><Link to={paths.myGames()} className="button">
        {game.canPublish ? "내 게임에서 관리" : "내 게임에서 시험하기"}</Link></div>
    </> : game.canPublish ? <details className="pr-transfer">
      <summary>팀 게임 등록</summary>
      <p>{studio} 명의로 게임을 만듭니다. 개인 게임의 주소와 버전은 그대로 둡니다.</p>
      <form onSubmit={e=>{
        e.preventDefault();
        void run(async()=>{
          const app=await api<{id:string}>("/developer/apps","POST",{
            studioProjectId:project,name:name.trim(),originalGameId:original.trim() || undefined,
          });
          navigate(paths.newVersion(app.id));
        },"팀 게임을 등록했습니다. 첫 버전의 파일을 올려 주세요.");
      }}>
        <label>팀 게임 이름<input type="text" value={name} required maxLength={60} onChange={e=>setName(e.target.value)}/></label>
        {game.original ? <p>개인 원작 <strong>{game.original.name}</strong>과 연결합니다.</p> :
          <label>개인 원작 번호 (선택)<input type="text" maxLength={36} value={original}
            placeholder="게임 공유 주소 끝의 번호" onChange={e=>setOriginal(e.target.value)} /></label>}
        <button className="primary" disabled={busy || !name.trim()}>등록하고 파일 올리기</button>
      </form>
    </details> : <p>게임을 등록하면 이곳에서 시험할 수 있습니다.</p>}
    {game.candidates && <details className="pr-transfer">
      <summary>공개 담당자 {game.candidates.filter(c=>c.publisher).length}명</summary>
      <p>관리자는 직접 공개할 수 있습니다. 내부 참여자를 지정하면 이 게임의 등록과 공개, 소개 수정을 맡길 수 있습니다.</p>
      {!game.candidates.length && <p>지정할 수 있는 내부 참여자가 없습니다.</p>}
      {game.candidates.map(c=><div className="sg-candidate" key={c.id}>
        <span>{c.name??"활동명 미설정"} <small>{c.id.slice(0,8)}</small></span>
        <button disabled={busy} onClick={()=>void run(async()=>{
          await api(`/me/projects/${project}/publisher`,"PUT",{id:c.id,enabled:!c.publisher});
        },c.publisher?"공개 담당자 지정을 해제했습니다.":"이 프로젝트의 공개 담당자로 지정했습니다.")}>
          {c.publisher?"지정 해제":"담당자 지정"}</button>
      </div>)}
    </details>}
  </section>;
}
