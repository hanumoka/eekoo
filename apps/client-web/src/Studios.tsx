import { useEffect, useRef, useState } from "react";
import { IconBuildingCommunity, IconPencil, IconPlus, IconUsers } from "@tabler/icons-react";
import { api, errorMessage } from "@zm/api-client";
import { studioNameSchema, type MyStudios, type StudioView } from "@zm/platform-contracts";
import type { RunAction } from "@zm/ui/types";
import studioDesk from "./studio-desk.svg";
import { PeoplePanel, StudioInvites } from "./StudioPeople";

interface Actions { busy: boolean; run: RunAction }
type Edit = { kind: "create" } | { kind: "rename"; studio: StudioView };

function StudioEditor({ edit, busy, run, close }: Actions & {
  edit: Edit; close: (saved?: StudioView) => void;
}): React.JSX.Element {
  const studio = edit.kind === "rename" ? edit.studio : null;
  const [name, setName] = useState(studio?.name ?? "");
  const request = useRef<{ name: string; requestId: string } | null>(null);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => { input.current?.focus(); }, []);
  const parsed = studioNameSchema.safeParse(name);
  const error = name && !parsed.success ? parsed.error.issues[0]?.message : null;
  const disabled = busy || !parsed.success || parsed.data === studio?.name;
  return <form className="studio-editor" aria-label={studio ? "스튜디오 이름 변경" : "스튜디오 만들기"}
    onKeyDown={event => { if (!busy && event.key === "Escape") close(); }}
    onSubmit={event => {
      event.preventDefault();
      if (disabled || !parsed.success) return;
      void run(async () => {
        if (studio) {
          close(await api<StudioView>(`/me/studios/${studio.id}`, "PUT", {
            name: parsed.data, revision: studio.revision,
          }));
        } else {
          // Retrying a timed-out request from this form must not create a second team.
          if (request.current?.name !== parsed.data)
            request.current = { name: parsed.data, requestId: crypto.randomUUID() };
          close(await api<StudioView>("/me/studios", "POST", request.current));
        }
      }, studio ? "스튜디오 이름을 변경했습니다." : "스튜디오를 만들었습니다.");
    }}>
    <h3>{studio ? "이름 변경" : "새 스튜디오"}</h3>
    <div className="profile-field">
      <label htmlFor="studio-name">스튜디오 이름</label>
      <span aria-hidden="true">{[...name.trim()].length} / 40</span>
      <input ref={input} id="studio-name" autoComplete="off" required placeholder="예) 달빛 작업실"
        value={name} disabled={busy} aria-invalid={!!error} aria-describedby="studio-hint"
        onChange={event => setName(event.target.value)} />
      <p id="studio-hint" className={error ? "profile-error" : ""} aria-live="polite">
        {error ?? (studio ? "40자 이내로 입력하세요." : "만든 사람은 이 팀의 관리자가 됩니다. 이름은 최대 40자입니다.")}
      </p>
    </div>
    <div className="studio-actions">
      <button type="button" disabled={busy} onClick={() => close()}>취소</button>
      <button type="submit" className="primary" disabled={disabled}>{studio ? "변경 사항 저장" : "만들기"}</button>
    </div>
  </form>;
}

export function Studios({ userId, revision, busy, run }: Actions & {
  userId: string; revision: number;
}): React.JSX.Element {
  const [studios, setStudios] = useState<StudioView[] | null>(null);
  const [inbox, setInbox] = useState<MyStudios>();
  const [failure, setFailure] = useState("");
  const [retry, setRetry] = useState(0);
  const [edit, setEdit] = useState<Edit | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    let active = true;
    void api<MyStudios>("/me/studios").then(result => {
      if (!active) return;
      if (result.userId !== userId) throw new Error("로그인 계정이 바뀌었습니다. 화면을 새로고침해 주세요.");
      setStudios(result.studios);
      setInbox(result);
      setEdit(current => {
        if (current?.kind !== "rename") return current;
        const team = result.studios.find(item => item.id === current.studio.id);
        return team?.role === "admin" ? current : null;
      });
      setFailure("");
    }).catch(error => {
      if (active) { setStudios(null); setFailure(errorMessage(error)); }
    });
    return () => { active = false; };
  }, [userId, revision, retry]);

  const close = (saved?: StudioView): void => {
    if (saved) setStudios(list => {
      if (!list) return null;
      return list.some(s => s.id === saved.id)
        ? list.map(s => s.id === saved.id ? saved : s) : [saved, ...list];
    });
    setEdit(null);
    heading.current?.focus();
  };
  const create = <button className="primary" type="button" disabled={busy}
    onClick={() => setEdit({ kind: "create" })}>
    <IconPlus aria-hidden="true" size={19} stroke={1.8} />스튜디오 만들기
  </button>;

  return <section className="profile-studios" aria-labelledby="my-studios">
    <div className="studio-heading">
      <h2 id="my-studios" tabIndex={-1} ref={heading}>내 스튜디오{studios && studios.length > 0 &&
        <span> {studios.length}</span>}</h2>
      {!edit && studios && studios.length > 0 && create}
    </div>
    {failure ? <div className="studio-empty"><p role="alert">{failure}</p>
      <button type="button" disabled={busy} onClick={() => { setFailure(""); setRetry(n => n + 1); }}>다시 불러오기</button>
    </div> : !studios ? <p role="status">스튜디오를 불러오는 중입니다.</p> : <>
      {edit?.kind === "create" && <StudioEditor edit={edit} busy={busy} run={run} close={close} />}
      {inbox?.userId===userId && !edit && <StudioInvites data={inbox} busy={busy} run={run} refresh={()=>setRetry(n=>n+1)} />}
      {!edit && !studios.length && <div className="studio-empty">
        <img src={studioDesk} alt="" width="280" height="140" />
        <h3>아직 소속된 스튜디오가 없습니다</h3>
        <p>동료와 함께할 팀을 만들어 보세요.</p>
        {create}
      </div>}
      {studios.length > 0 && <ul className="studio-list">
        {studios.map(team => <li key={team.id}>
          {edit?.kind === "rename" && edit.studio.id === team.id
            ? <StudioEditor edit={edit} busy={busy} run={run} close={close} />
            : <div className="studio-row">
              <span className="studio-symbol"><IconBuildingCommunity aria-hidden="true" size={25} stroke={1.65} /></span>
              <div className="studio-details">
                <h3>{team.name}</h3>
                <p><span className={team.role === "admin" ? "studio-admin" : ""}>
                  {team.role === "admin" ? "관리자" : "구성원"}
                </span><span><IconUsers size={16} stroke={1.65} aria-hidden="true" />{team.memberCount}명</span></p>
              </div>
              {team.role === "admin" && <button type="button" disabled={busy || !!edit}
                aria-label={`${team.name} 이름 변경`} onClick={() => setEdit({ kind: "rename", studio: team })}>
                <IconPencil aria-hidden="true" size={17} stroke={1.65} />이름 변경
              </button>}
            </div>}
          {!edit && <PeoplePanel team={team} revision={revision+retry} userId={userId} busy={busy} run={run}
            refresh={()=>setRetry(n=>n+1)} />}
        </li>)}
      </ul>}
    </>}
  </section>;
}
