import { useState, type ReactNode } from "react";
import { IconCheck, IconDeviceGamepad2, IconLink } from "@tabler/icons-react";
import { api } from "@zm/api-client";
import {
  projectApplicationSchema, projectPageSchema, projectSections, type ProjectAccess, type ProjectDetail,
  type ProjectPage, type ProjectPublication, type ProjectSection, type RoleChoice,
} from "@zm/platform-contracts";
import { Link, paths } from "@zm/ui/router";
import type { RunAction } from "@zm/ui/types";

interface Controls { busy: boolean; run: RunAction }
const titles = { intro: "프로젝트 소개", recruit: "모집 글" };

export function ProjectPages({ project, pages, ...controls }: Controls & {
  project: ProjectDetail; pages: Record<ProjectSection, ProjectPage>;
}) {
  const [selected, select] = useState<ProjectSection>("intro");
  return <section className="pr-panel">
    <div className="pr-tabs">
      {projectSections.map(key => <button key={key} aria-pressed={selected === key} onClick={() => select(key)}>
        {titles[key]}<small>{pages[key].published ? "공개" : "비공개"}</small>
      </button>)}
    </div>
    {projectSections.map(key => <div key={key} hidden={selected !== key}>
      <Editor id={project.id} section={key} page={pages[key]} roles={project.roleChoices ?? []} {...controls} />
    </div>)}
  </section>;
}

function Editor({ id, section, page, roles, run, busy }: Controls & {
  id: string; section: ProjectSection; page: ProjectPage; roles: RoleChoice[];
}) {
  const [draft, edit] = useState<ProjectPage | null>(null);
  const value = draft ?? page;
  const name = titles[section];
  const parsed = projectPageSchema.safeParse(value);
  const selected = new Set(value.roleIds);
  const original = new Set(page.roleIds);
  const missing = [...selected].filter(id => !roles.some(role => role.id === id && (role.active || original.has(id))));
  const changed = value.content.trim() !== page.content || value.published !== page.published ||
    selected.size !== original.size || [...selected].some(id => !original.has(id));
  const stale = page.revision !== value.revision;
  const to = paths.publication(id, section);
  const [copy, setCopy] = useState("");
  const disabled = !changed || stale || busy || !parsed.success || missing.length > 0;
  return <form aria-label={name} onSubmit={event => {
    event.preventDefault();
    if (disabled || !parsed.success) return;
    void run(async () => {
      await api(`/me/projects/${id}/${section}`, "PUT", parsed.data);
      edit(null);
      setCopy("");
    }, section === "intro" ? "프로젝트 소개를 저장했습니다." : "모집 글을 저장했습니다.");
  }}>
    <div className="pr-label"><label htmlFor={section}>{section === "intro" ? "어떤 프로젝트인가요?" : "어떤 동료를 찾고 있나요?"}</label>
      <small>{[...value.content].length} / 2000</small></div>
    <textarea id={section} value={value.content} disabled={busy} rows={8}
      placeholder={section === "intro" ? "만들고 있는 것과 목표를 소개해 주세요." : "함께할 일과 필요한 경험, 작업 방식을 적어 주세요."}
      onChange={e => edit({ ...value, content: e.target.value })} />
    {section === "recruit" && <fieldset className="pr-roles" disabled={busy}>
      <legend>필요한 역할 <small>선택 사항</small></legend>
      <p>{roles.length ? "여러 개를 고를 수 있습니다. " : ""}역할을 고르지 않아도 설명으로 찾을 수 있습니다.</p>
      <div>{roles.map(role => <label key={role.id}>
        <input type="checkbox" checked={selected.has(role.id)}
          onChange={e => {
            if (e.target.checked) selected.add(role.id);
            else selected.delete(role.id);
            edit({ ...value, roleIds: [...selected] });
          }} />
        {role.name}{!role.active && " (사용 중지)"}
      </label>)}</div>
      {roles.some(role => !role.active) && <p>사용 중지한 역할은 지금 공개되지 않습니다. 선택을 유지하면 다시 사용할 때 표시됩니다.</p>}
      {missing.length > 0 && <p role="alert">선택한 역할 중 지금 사용할 수 없는 역할이 있습니다.
        <button type="button" onClick={() => edit({ ...value, roleIds: [...selected].filter(id => !missing.includes(id)) })}>
          사용할 수 없는 역할 빼기</button></p>}
    </fieldset>}
    <label className="pr-check"><input type="checkbox" disabled={busy} checked={value.published}
      onChange={e => edit({ ...value, published: e.target.checked })} />{name} 공개</label>
    <p>{value.published ? "저장하면 누구나 검색하고 읽을 수 있습니다." : "저장하면 프로젝트를 관리하는 사람만 읽을 수 있습니다."}</p>
    {!parsed.success && <p role="alert">{parsed.error.issues[0]?.message}</p>}
    {stale && <div role="alert">다른 사람이 먼저 수정했습니다. 작성한 내용을 복사한 뒤 새 글을 확인하세요.
      <button type="button" onClick={() => edit(null)}>최신 글 불러오기</button></div>}
    <div className="pr-actions">
      <button className="primary" disabled={disabled}>{name} 저장</button>
      {page.published && <>
        <Link to={to} className="button">{section === "intro" ? "소개 보기" : "모집 글 보기"}</Link>
        <button type="button" onClick={async () => {
          const url = new URL(to, location.origin).href;
          try { await navigator.clipboard.writeText(url); setCopy("주소를 복사했습니다."); }
          catch { setCopy(url); }
        }}><IconLink size={18} />주소 복사</button>
      </>}
    </div>
    {copy && <p role="status">{copy}</p>}
  </form>;
}

export function Publication({ page, kind, access, fallback, busy, run }: Controls & {
  page: ProjectPublication; kind: string; access?: ProjectAccess; fallback: ReactNode;
}) {
  const other = page.section === "intro" ? "recruit" : "intro";
  const [message, setMessage] = useState("");
  const parsed = projectApplicationSchema.safeParse({ message, revision: page.revision });
  return <article className="pr pr-public">
    <p>{kind} · {page.studioName ?? "개인 프로젝트"}{page.ended && " · 활동 종료"}</p>
    <h1>{page.name}</h1>
    <section className="pr-panel">
      <div className="pr-title"><h2>{titles[page.section]}</h2>
        {page.linked && <Link to={paths.publication(page.id, other)}>{titles[other]} 보기</Link>}</div>
      {page.roles && page.roles.length > 0 && <div className="pr-role-links" aria-label="필요한 역할">
        {page.roles.map(role => <Link key={role.id} to={`/?section=recruit&roleId=${role.id}`}
          aria-label={`${role.name} 모집 글 찾기`}>{role.name}</Link>)}
      </div>}
      <div className="pr-body">{page.content}</div>
      {page.game && <div className="pr-output">
        <IconDeviceGamepad2 aria-hidden="true" /><strong>{page.game.name}</strong>
        <Link className="button primary" to={paths.game(page.game.id)}>게임 보기</Link>
      </div>}
    </section>
    {!page.ended && (!access ? fallback : <>
      <div className="pr-actions">
        {(access.canManage || access.participant) &&
          <Link className="button" to={paths.project(page.id)}>내 프로젝트에서 보기</Link>}
        {access.canJoin && <button disabled={busy} onClick={() => void run(async () => {
          await api(`/me/projects/${page.id}/join`, "POST", { via: page.section });
        }, "프로젝트에 참여했습니다.")}>참여하기</button>}
      </div>
      {page.section === "recruit" && access.applicationId && <div className="pr-actions">
        <p className="pr-sent"><IconCheck size={20} />지원을 보냈습니다.</p>
        <Link className="button" to={paths.application(page.id, access.applicationId)}>지원 대화 보기</Link>
      </div>}
      {page.section === "recruit" && !access.canManage && !access.participant && !access.applied &&
        <form className="pr-panel" onSubmit={event => {
          event.preventDefault();
          if (busy || !parsed.success) return;
          void run(async () => {
            await api(`/me/projects/${page.id}/applications`, "POST", parsed.data);
          }, "지원 내용을 전달했습니다.");
        }}>
          <div className="pr-label"><label htmlFor="pr-message">함께하고 싶은 일</label><small>{[...message].length} / 500</small></div>
          <textarea id="pr-message" required rows={4} disabled={busy} value={message} onChange={e => setMessage(e.target.value)} />
          <p>프로젝트를 관리하는 사람에게 활동명과 지원 내용을 보냅니다. 지원해도 자동으로 참여하지 않습니다.</p>
          {message && !parsed.success && <p role="alert">{parsed.error.issues[0]?.message}</p>}
          <button className="primary" disabled={busy || !parsed.success}>지원 보내기</button>
        </form>}
    </>)}
  </article>;
}
