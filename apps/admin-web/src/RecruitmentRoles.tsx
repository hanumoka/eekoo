import { useEffect, useState } from "react";
import { api, errorMessage } from "@zm/api-client";
import { roleNameSchema, type ManagedRole } from "@zm/platform-contracts";
import { paths } from "@zm/ui/router";
import type { RunAction } from "@zm/ui/types";
import "./RecruitmentRoles.css";

interface Controls { busy: boolean; run: RunAction }
const endpoint = "/operator/recruitment-roles";

export function RecruitmentRoles({ revision, busy, run }: Controls & { revision: number }) {
  const [list, setList] = useState<ManagedRole[]>();
  const [error, setError] = useState("");
  const [retry, retryLoad] = useState(0);
  const [name, setName] = useState("");
  const parsed = roleNameSchema.safeParse(name);
  useEffect(() => {
    let current = true;
    void api<ManagedRole[]>(endpoint).then(data => {
      if (current) { setList(data); setError(""); }
    }).catch(e => { if (current) setError(errorMessage(e)); });
    return () => { current = false; };
  }, [revision, retry]);
  return <div className="role-admin">
    <a href={paths.admin()}>운영으로 돌아가기</a>
    <h1>공통 역할 관리</h1>
    <p>모집 글을 쓰는 사람이 필요한 역할을 고르면 방문자가 그 역할로 글을 찾을 수 있습니다.</p>
    <form onSubmit={event => {
      event.preventDefault();
      if (!parsed.success || busy) return;
      void run(async () => {
        await api(endpoint, "POST", { name: parsed.data });
        setName("");
      }, "역할을 추가했습니다.");
    }}>
      <label htmlFor="new-role">새 역할 <small>최대 32자</small></label>
      <div className="role-controls">
        <input id="new-role" value={name} placeholder="예를 들어 음향, 배경 그림" disabled={busy}
          onChange={event => setName(event.target.value)} />
        <button className="primary" disabled={!parsed.success || busy}>역할 추가</button>
      </div>
      {name && !parsed.success && <p role="alert">{parsed.error.issues[0]?.message}</p>}
    </form>
    {error && <div role="alert">{error} <button onClick={() => retryLoad(retry + 1)}>다시 시도</button></div>}
    {!list && !error && <p role="status">역할을 불러오고 있습니다…</p>}
    {list && [true, false].map(active => {
      const roles = list.filter(role => role.active === active);
      const title = active ? "사용 중" : "사용 중지";
      return <section key={title}>
        <h2>{title} <span>{roles.length}</span></h2>
        <p>{active ? "이름을 바꾸면 기존 모집 글에도 새 이름이 표시됩니다." :
          "중지한 역할은 모집 글과 검색 필터에서 숨깁니다. 다시 사용하면 기존 글에도 표시됩니다."}</p>
        {roles.length > 0 ? <ul aria-label={title}>{roles.map(role =>
          <RoleRow key={role.id} role={role} busy={busy} run={run} />)}</ul> :
          <p className="role-empty">{active ? "사용 중인 역할이 없습니다. 역할 없이도 모집 글을 쓸 수 있습니다." : "사용을 중지한 역할이 없습니다."}</p>}
      </section>;
    })}
  </div>;
}

function RoleRow({ role, busy, run }: Controls & { role: ManagedRole }) {
  const [draft, edit] = useState<ManagedRole>();
  const parsed = roleNameSchema.safeParse(draft?.name);
  const stale = draft && draft.revision !== role.revision;
  function save(name: string, active: boolean, message: string) {
    void run(async () => {
      await api(endpoint + "/" + role.id, "PUT", { name, active, revision: role.revision });
      edit(undefined);
    }, message);
  }
  const toggle = role.active ? "사용 중지" : "다시 사용";
  return <li>
    {draft ? <form onSubmit={event => {
      event.preventDefault();
      if (busy || !parsed.success || stale || parsed.data === role.name) return;
      save(parsed.data, role.active, "역할 이름을 변경했습니다.");
    }}>
      <label htmlFor={role.id}>{role.name} 이름 변경</label>
      <div className="role-controls">
        <input id={role.id} value={draft.name} disabled={busy}
          onChange={event => edit({ ...draft, name: event.target.value })} />
        <button className="primary" disabled={busy || stale || !parsed.success || parsed.data === role.name}>저장</button>
        <button type="button" disabled={busy} onClick={() => edit(undefined)}>취소</button>
      </div>
      {stale ? <p role="alert">역할이 변경되었습니다. 취소한 뒤 다시 확인하세요.</p> :
        !parsed.success && <p role="alert">{parsed.error.issues[0]?.message}</p>}
    </form> : <div className="role-controls">
      <strong>{role.name}</strong>
      <button aria-label={role.name + " 이름 변경"} disabled={busy} onClick={() => edit(role)}>이름 변경</button>
      <button aria-label={role.name + " " + toggle} disabled={busy}
        onClick={() => save(role.name, !role.active, role.active ? "역할 사용을 중지했습니다." : "역할을 다시 사용합니다.")}>
        {toggle}</button>
    </div>}
  </li>;
}
