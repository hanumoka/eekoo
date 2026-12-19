import { useState } from "react";
import { api } from "@zm/api-client";
import type { Participation, ProjectSection } from "@zm/platform-contracts";
import { Link, paths } from "@zm/ui/router";
import type { RunAction } from "@zm/ui/types";

type Controls = { projectId: string; busy: boolean; run: RunAction };
const endpoint = (id: string) => `/me/projects/${id}/join-requests`;

export function RequestNumber({ id }: { id: string }) {
  return <small className="pr-number">신청 번호 {id.slice(0, 8).toUpperCase()}</small>;
}

export function ReviewRequest({ projectId, id, busy, run }: Controls & { id: string }) {
  const [choice, setChoice] = useState<"approve" | "decline">();
  const approve = choice === "approve";
  return <div className="pr-choice">
    {choice ? <>
      <small>{approve ? "승인하면 이 프로젝트에 바로 합류합니다." : "거절해도 다시 신청할 수 있습니다."}</small>
      <button disabled={busy} className="primary" onClick={() => void run(async () => {
        await api(`${endpoint(projectId)}/${id}/${choice}`, "POST", {});
      }, approve ? "프로젝트 참여를 승인했습니다." : "참여 신청을 거절했습니다.")}>
        {approve ? "승인 확정" : "거절 확정"}</button>
      <button disabled={busy} onClick={() => setChoice(undefined)}>돌아가기</button>
    </> : <>
      <button disabled={busy} className="primary" onClick={() => setChoice("approve")}>참여 승인</button>
      <button disabled={busy} onClick={() => setChoice("decline")}>거절</button>
    </>}
  </div>;
}

export function ParticipationControl({ participation, manager, personal, source, ...controls }: Controls & {
  personal?: boolean;
  participation: Participation; manager?: boolean; source?: { applicationId: string } | { via: ProjectSection } | { proposalId: string };
}) {
  const { projectId, busy, run } = controls;
  if (!participation) return null;
  const { state } = participation;
  const person = source && "proposalId" in source ? "제안을 받은 사람이" : "지원자가";
  if (state === "joined") return source && !("via" in source) && <div className="pr-join">
    <strong>{manager ? person + " 프로젝트에 참여 중입니다." : "프로젝트에 참여 중입니다."}</strong>
    {!manager && <Link className="button" to={paths.project(projectId)}>내 프로젝트 열기</Link>}
  </div>;
  if (state === "pending") return <div className="pr-join">
    <div><strong>{manager ? person + " 참여를 신청했습니다." : "참여 승인 대기 중"}</strong>
      <RequestNumber id={participation.id} /></div>
    {manager ? <ReviewRequest key={participation.id} id={participation.id} {...controls} />
      : <button disabled={busy} onClick={() => void run(async () => {
        await api(`${endpoint(projectId)}/${participation.id}/cancel`, "POST", {});
      }, "참여 신청을 취소했습니다.")}>신청 취소</button>}
  </div>;
  if (manager) return null;
  return <div className="pr-join">
    <p>{state === "declined" ? (personal ? "개인 운영자" : "관리자") + "가 이전 참여 신청을 거절했습니다."
      : personal ? "개인 운영자가 승인하면 이 프로젝트에서 작업을 맡고 대화할 수 있습니다."
        : "관리자가 승인하면 이 프로젝트에만 참여합니다."}</p>
    <button disabled={busy} onClick={() => void run(async () => {
      await api(endpoint(projectId), "POST", source ?? {});
    }, "프로젝트 참여를 신청했습니다.")}>{state === "declined" ? "다시 신청" : "참여 신청"}</button>
  </div>;
}
