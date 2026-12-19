import { useState } from "react";
import { api } from "@zm/api-client";
import { GAME_TEXT_MAX } from "@zm/platform-contracts";
import type { AppVersion, ManagedApp, RunAction } from "@zm/ui/types";
import "./StudioGame.css";

type Props={game:ManagedApp;version:AppVersion;run:RunAction;busy:boolean};

export function StudioRelease({game,version,run,busy,resume=false,disabled}:Props & {
  resume?:boolean; disabled:boolean;
}) {
  const [open,setOpen]=useState(false);
  const [checked,confirm]=useState(false);
  const number=version.manifest.version;
  if (!open) return <button className="primary" disabled={busy||disabled}
    onClick={()=>{confirm(false);setOpen(true);}}>{resume?`다시 공개 (버전 ${number})`:"이 버전 공개"}</button>;
  return <div className="sg-release">
    <strong>{game.studioName} · {game.name} 버전 {number}</strong>
    <label><input type="checkbox" checked={checked} disabled={busy} onChange={e=>confirm(e.target.checked)}/>
      내가 팀을 떠나거나 계정을 탈퇴한 뒤에도 스튜디오가 이 버전을 계속 배포할 수 있음을 확인합니다.</label>
    <div className="actions">
      <button className="primary" disabled={disabled||busy||!checked} onClick={()=>{
        confirm(false);
        void run(async()=>{
          const body={versionId:version.id,revision:game.revision,distributionConfirmed:true};
          const path=`/developer/apps/${game.id}`;
          if (resume) await api(path+"/publication","PUT",{...body,published:true});
          else await api(path+"/releases","POST",body);
          setOpen(false);
        },`${game.studioName} 명의로 버전 ${number}을 공개했습니다.`);
      }}>공개 확정</button>
      <button disabled={busy} onClick={()=>setOpen(false)}>취소</button>
    </div>
  </div>;
}

export function VersionNotes({game,version,busy,run}:Props) {
  const [editing,setEditing]=useState(false);
  const [message,setMessage]=useState("");
  const [draft,setDraft]=useState({notes:"",revision:0});
  const number=version.manifest.version;
  if (!editing) return <>
    <button disabled={busy} onClick={()=>{
      setDraft({notes:version.updateNotes??"",revision:version.notesRevision??0});
      setMessage("");setEditing(true);
    }}>업데이트 내용 수정</button>
    {message && <small role="status">{message}</small>}
  </>;
  return <form className="sg-notes" onSubmit={e=>{
    e.preventDefault();
    void run(async()=>{
      const {currentVersion}=await api<{currentVersion:string|null}>(
        `/developer/apps/${game.id}/versions/${version.id}/notes`,"PUT",draft);
      setMessage(`버전 ${number}에 저장했습니다. `+(currentVersion?`현재 공개 버전은 ${currentVersion}입니다.`:"현재 공개 중인 버전이 없습니다."));
      setEditing(false);
    },`버전 ${number}의 업데이트 내용을 고쳤습니다.`);
  }}>
    <label>버전 {number} 업데이트 내용<textarea maxLength={GAME_TEXT_MAX} rows={3} value={draft.notes}
      onChange={e=>setDraft({...draft,notes:e.target.value})}/></label>
    <div className="actions">
      <button className="primary" disabled={busy}>업데이트 내용 저장</button>
      <button type="button" disabled={busy} onClick={()=>setEditing(false)}>취소</button>
    </div>
  </form>;
}
