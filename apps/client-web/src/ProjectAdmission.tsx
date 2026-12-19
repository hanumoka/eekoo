import { useState } from "react";
import { api } from "@zm/api-client";
import type { AdmissionPerson, JoinMode, MemberMode, ProjectAdmission, ProjectInvitation, ProjectSummary } from "@zm/platform-contracts";
import { Link, paths } from "@zm/ui/router";
import type { RunAction } from "@zm/ui/types";
import "./ProjectAdmission.css";

type Controls = { busy: boolean; run: RunAction };
export const modes = { free: "자유 참여", automatic: "자동 참여", approval: "승인제", invite: "초대제" };

export function AdmissionFields({ member, setMember, external, setExternal }: {
  member: MemberMode; setMember: (mode: MemberMode) => void;
  external: JoinMode | null; setExternal: (mode: JoinMode | null) => void;
}) {
  return <>
    <label>스튜디오 구성원 참여 방식<select value={member} onChange={e => setMember(e.target.value as MemberMode)}>
      {Object.entries(modes).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
    </select></label>
    <p>{member === "automatic" ? "현재 구성원과 나중에 가입하는 구성원이 모두 참여합니다."
      : "관리자도 다른 구성원처럼 참여 절차를 거쳐야 합니다."}</p>
    <label className="pr-check"><input type="checkbox" checked={!!external}
      onChange={e => setExternal(e.target.checked ? "approval" : null)} />스튜디오 외부 참여 허용</label>
    {external && <label>외부 참여 방식<select value={external} onChange={e => setExternal(e.target.value as JoinMode)}>
      <option value="approval">승인제</option><option value="free">자유 참여</option><option value="invite">초대제</option>
    </select></label>}
    {[member, external].includes("approval") && <p>승인제에서는 스튜디오 관리자가 신청을 승인해야 참여할 수 있습니다.</p>}
    {[member, external].includes("invite") && <p>초대제에서는 관리자가 초대하고 받은 사람이 내 활동에서 수락해야 참여합니다.</p>}
  </>;
}

const labels = { invite: "초대 보내기", cancel: "초대 취소", remove: "참여 해제", restore: "다시 참여시키기" };
const result = { invite: "프로젝트 초대를 보냈습니다.", cancel: "초대를 취소했습니다.",
  remove: "이 프로젝트의 참여를 해제했습니다.", restore: "다시 참여할 수 있습니다." };

function Person({ person: p, projectId, revision, busy, run }: Controls & {
  person: AdmissionPerson; projectId: string; revision: number;
}) {
  const [confirm, setConfirm] = useState(false);
  const name = (p.name ?? "활동명 미설정") + (p.self ? " (나)" : "");
  const action = p.action;
  const send = () => void run(async () => {
    await api("/me/projects/" + projectId + "/admission", "POST", { id: p.id, revision, action });
    setConfirm(false);
  }, result[action]);
  return <div className="pa-person">
    <div><strong>{name}</strong>
      <small>{p.member ? "스튜디오 구성원" : "외부 회원"} · {action === "cancel" ? "수락 대기" :
        action === "remove" ? "참여 중" : action === "restore" ? "개별 해제" : "초대 가능"} · {p.id.slice(0,8)}</small>
      <div className="pa-links">
        {p.applicationId && <Link to={paths.application(projectId, p.applicationId)}>지원 대화 보기</Link>}
        {p.proposalId && <Link to={paths.proposal(projectId, p.proposalId)}>제안 대화 보기</Link>}
      </div>
    </div>
    {confirm ? <div className="pa-confirm"><p>이 프로젝트에서 맡은 작업과 대화에 접근할 수 없게 됩니다. 다른 프로젝트와 팀 소속은 유지됩니다.</p>
      <div className="pa-buttons"><button disabled={busy} onClick={send}>해제 확정</button>
        <button onClick={() => setConfirm(false)}>돌아가기</button></div></div>
      : <button disabled={busy} className={action === "invite" ? "primary" : undefined}
        onClick={() => action === "remove" ? setConfirm(true) : send()}>{labels[action]}</button>}
  </div>;
}

export function AdmissionPanel({ data, studio, projectId, ...controls }: Controls & {
  data: ProjectAdmission; studio: NonNullable<ProjectSummary["studio"]>; projectId: string;
}) {
  const [member,setMember] = useState(studio.memberMode);
  const [external,setExternal] = useState(studio.externalMode);
  const changed = member !== studio.memberMode || external !== studio.externalMode;
  const invitations = data.people.filter(p => p.action === "invite" || p.action === "cancel");
  const others = data.people.filter(p => p.action === "remove" || p.action === "restore");
  const show = (p: AdmissionPerson) => <Person key={p.id+p.action} person={p} projectId={projectId} revision={data.revision} {...controls} />;
  return <details className="pa-manage">
    <summary>참여 관리 <span>참여 {others.filter(p=>p.action==="remove").length}명 · 초대 가능 {invitations.filter(p=>p.action==="invite").length}명 · 수락 대기 {invitations.filter(p=>p.action==="cancel").length}명</span></summary>
    <div className="pa-body">
      <h2>프로젝트 초대</h2>
      <p>구성원 초대제에서는 팀원을, 외부 초대제에서는 지원하거나 제안을 받은 사람을 초대할 수 있습니다.</p>
      {invitations.map(show)}
      {!invitations.length && <p>지금 보낼 수 있거나 응답을 기다리는 초대가 없습니다.</p>}
      {!!others.length && <><h2>참여자 관리</h2>{others.map(show)}</>}
      <h2>참여 조건</h2>
      <div className="pr-fields pa-fields">
        <AdmissionFields member={member} setMember={setMember} external={external} setExternal={setExternal} />
      </div>
      {changed && <p className="pa-warning">방식이 바뀌는 쪽의 대기 중인 신청과 초대는 종료됩니다. 기존 참여자는 유지됩니다.
        {member === "automatic" && member !== studio.memberMode && " 지금 팀 구성원 전원이 참여하게 됩니다."}</p>}
      <button disabled={controls.busy || !changed} className="primary" onClick={() => void controls.run(async () => {
        await api("/me/projects/" + projectId + "/admission", "PUT",
          { memberMode: member, externalMode: external, revision: data.revision });
      }, "참여 조건을 저장했습니다.")}>참여 조건 저장</button>
    </div>
  </details>;
}

export function InvitationInbox({ invitations, busy, run }: Controls & { invitations: ProjectInvitation[] }) {
  const reply = (i: ProjectInvitation, accept: boolean) => void run(async () => {
    await api(`/me/projects/${i.projectId}/invitations/${i.id}`,"POST",{accept});
  },accept ? "프로젝트에 참여했습니다." : "초대를 거절했습니다.");
  return <section className="pa-inbox"><h2>받은 프로젝트 초대 <span>{invitations.length}</span></h2>
    <p>수락하면 이 프로젝트에만 참여합니다. 스튜디오 소속은 바뀌지 않습니다.</p>
    {invitations.map(i => <div className="pa-person" key={i.id}>
      <div><strong>{i.projectName}</strong><small>{i.studioName} · {i.member ? "구성원" : "외부 참여"}</small></div>
      <div className="pa-buttons">
        <button className="primary" disabled={busy} onClick={()=>reply(i,true)}>초대 수락</button>
        <button disabled={busy} onClick={()=>reply(i,false)}>거절</button>
      </div>
    </div>)}
  </section>;
}
