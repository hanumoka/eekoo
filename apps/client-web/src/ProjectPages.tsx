import { useState, type ReactNode } from "react";
import { IconCheck, IconDeviceGamepad2, IconExternalLink, IconLink, IconWorld } from "@tabler/icons-react";
import { api } from "@zm/api-client";
import {
  externalUrlSchema, maxRecruitmentRoles, projectApplicationSchema, projectPageSchema, projectSections, type ProjectAccess, type ProjectDetail,
  type ProjectPage, type ProjectPublication, type ProjectSection, type RoleChoice,
} from "@zm/platform-contracts";
import { Link, paths } from "@zm/ui/router";
import type { RunAction } from "@zm/ui/types";
import { ParticipationControl } from "./Participation";
import { FeedbackComposer } from "./ProjectFeedback";
import { Subscribe } from "./ProjectNews";
import { PublishedOutputs } from "./ProjectOutputs";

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
    value.externalLink?.url !== page.externalLink?.url || value.externalLink?.published !== page.externalLink?.published ||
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
      <p aria-live="polite">{roles.length > 0 && <>{selected.size}개 선택 · 최대 {maxRecruitmentRoles}개. </>}
        {selected.size >= maxRecruitmentRoles ? "다른 역할을 고르려면 먼저 선택을 해제해 주세요." : "역할을 고르지 않아도 설명으로 찾을 수 있습니다."}</p>
      <div>{roles.map(role => <label key={role.id}>
        <input type="checkbox" checked={selected.has(role.id)}
          disabled={selected.size >= maxRecruitmentRoles && !selected.has(role.id)}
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
    {section === "intro" && <ExternalLinkEditor page={value} edit={edit} busy={busy} />}
    {!parsed.success && parsed.error.issues[0]?.path[0] !== "externalLink" && <p role="alert">{parsed.error.issues[0]?.message}</p>}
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

function ExternalLinkEditor({ page, edit, busy }: { page: ProjectPage; edit: (value: ProjectPage) => void; busy: boolean }) {
  const link = page.externalLink;
  const parsed = link && externalUrlSchema.safeParse(link.url);
  return <fieldset className="pr-external" disabled={busy}>
    <label htmlFor="pr-destination">외부 링크 <small>선택 사항</small></label>
    <input id="pr-destination" type="text" inputMode="url" autoCapitalize="none" autoComplete="off" spellCheck={false}
      placeholder="https://example.com" value={link?.url ?? ""} aria-describedby="pr-url-help"
      aria-invalid={!!parsed && !parsed.success} onChange={e => {
        const url = e.target.value;
        edit({ ...page, externalLink: url.trim() ? { url, published: false } : null });
      }} />
    <div id="pr-url-help">
      {parsed && !parsed.success ? <p role="alert">{parsed.error.issues[0]?.message}</p>
        : !link ? <p>방문자가 이용할 사이트 주소를 입력하세요. 주소만 저장하면 공개되지 않습니다.</p>
        : <p>개인용 초대 주소나 비밀번호가 포함된 링크는 올리지 마세요.</p>}
    </div>
    {link && <label className="pr-check">
      <input type="checkbox" checked={link.published} disabled={!parsed?.success}
        onChange={e => edit({ ...page, externalLink: { ...link, published: e.target.checked } })} />
      소개에 링크 표시
    </label>}
    {link && parsed?.success && <p>{link.published
      ? page.published ? `저장하면 방문자가 ${new URL(parsed.data).host} 사이트로 이동할 수 있습니다.`
        : "소개를 공개할 때 링크도 함께 표시됩니다."
      : "저장하면 프로젝트를 관리하는 사람만 주소를 볼 수 있습니다."}</p>}
  </fieldset>;
}

function ExternalDestination({ address, web }: { address: string; web: boolean }) {
  const parsed = externalUrlSchema.safeParse(address);
  if (!parsed.success) return null;
  return <div className="pr-output pr-destination">
    <IconWorld aria-hidden="true" size={26} />
    <div><strong dir="ltr">{new URL(parsed.data).host}</strong><small>외부 사이트가 새 탭에서 열립니다.</small></div>
    <a className="button primary" href={parsed.data} target="_blank" rel="noopener noreferrer ugc" referrerPolicy="no-referrer">
      {web ? "웹 서비스 열기" : "외부 사이트 열기"}<IconExternalLink aria-hidden="true" size={18} />
    </a>
  </div>;
}

export function Publication({ page, kind, access, fallback, busy, run, readerId, revision }: Controls & {
  page: ProjectPublication; kind: string; access?: ProjectAccess; fallback: ReactNode;
  readerId: string | undefined; revision: number;
}) {
  const other = page.section === "intro" ? "recruit" : "intro";
  const requested = page.section === "intro" ? new URLSearchParams(location.search).get("output") : null;
  const selected = page.outputs?.find(o => o.id === requested);
  const hasResult = !!(page.game || page.externalUrl || page.outputs?.length);
  const [message, setMessage] = useState("");
  const parsed = projectApplicationSchema.safeParse({ message, revision: page.revision });
  return <article className="pr pr-public">
    <p>{kind} · {page.studioName ?? "개인 프로젝트"}{page.ended && " · 팀 활동 종료"}</p>
    <h1>{page.name}</h1>
    {page.section === "intro" && <Subscribe projectId={page.id} userId={readerId} revision={revision} busy={busy} run={run} />}
    <section className="pr-panel">
      <div className="pr-title"><h2>{titles[page.section]}</h2>
        {page.linked && <Link to={paths.publication(page.id, other)}>{titles[other]} 보기</Link>}</div>
      {page.roles && page.roles.length > 0 && <div className="pr-role-links" aria-label="필요한 역할">
        {page.roles.map(role => <Link key={role.id} to={`${paths.recruit()}?roleId=${role.id}`}
          aria-label={`${role.name} 모집 글 찾기`}>{role.name}</Link>)}
      </div>}
      <div className="pr-body">{page.content}</div>
      {requested && !selected && <p role="status">요청한 결과물은 지금 볼 수 없습니다.</p>}
      {page.section === "intro" && !!page.outputs?.length && <PublishedOutputs outputs={page.outputs} selected={selected?.id} />}
      {page.section === "intro" && page.externalUrl && <ExternalDestination address={page.externalUrl} web={page.kind === "web"} />}
      {page.game && <div className="pr-output">
        <IconDeviceGamepad2 aria-hidden="true" /><strong>{page.game.name}</strong>
        <Link className="button primary" to={paths.game(page.game.id)}>게임 보기</Link>
      </div>}
    </section>
    {page.ended && hasResult && <p>제작 팀이 활동을 마쳐 의견을 보낼 수 없습니다.</p>}
    {!page.ended && (!access ? fallback : <>
      {page.section === "intro" && hasResult && <FeedbackComposer key={page.revision + ":" + (page.game?.id ?? "")}
        page={page} outputId={selected?.id} busy={busy} run={run} />}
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
      <ParticipationControl participation={access.participation} source={{ via: page.section }}
        projectId={page.id} busy={busy} run={run} />
    </>)}
  </article>;
}
