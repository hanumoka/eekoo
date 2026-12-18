import { useState } from "react";
import { IconExternalLink, IconLock, IconPlus } from "@tabler/icons-react";
import { api } from "@zm/api-client";
import { contributionSchema, createOutputSchema, externalUrlSchema, type OutputSummary, type ProjectDetail,
  type ProjectOutput } from "@zm/platform-contracts";
import { Link, paths } from "@zm/ui/router";
import type { RunAction } from "@zm/ui/types";
import "./ProjectOutputs.css";

type Controls = { busy: boolean; run: RunAction };
const path = (id: string) => "/me/projects/" + id + "/outputs";

function OutputText({ output }: { output: OutputSummary }) {
  const link = output.url && externalUrlSchema.safeParse(output.url);
  return <>
    <h3>{output.title}</h3>
    <p className="pr-body">{output.description}</p>
    {link && link.success && <a className="po-url" href={link.data} rel="noopener noreferrer ugc" target="_blank" referrerPolicy="no-referrer">
      {new URL(link.data).host}에서 보기 <IconExternalLink size={16} aria-hidden="true" /></a>}
  </>;
}

export function PublishedOutputs({ outputs, selected }: { outputs: OutputSummary[]; selected: string | undefined }) {
  const sorted = selected ? [...outputs].sort((a, b) => Number(b.id === selected) - Number(a.id === selected)) : outputs;
  return <section className="po-public"><h2>공개 결과물</h2>
    {sorted.map(output => <div key={output.id} className={selected === output.id ? "po-selected" : ""}>
      {selected === output.id && <small>링크로 연 결과물</small>}<OutputText output={output} /></div>)}
  </section>;
}

export function Outputs({ project, outputs, ...controls }: Controls & { project: ProjectDetail; outputs: ProjectOutput[] }) {
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [url, setUrl] = useState("");
  const [requestId, renew] = useState(() => crypto.randomUUID());
  const input = createOutputSchema.safeParse({ requestId, title, description, url: url.trim() || null });
  const { run, busy } = controls;
  return <section className="po-list" aria-label="프로젝트 결과물">
    <div className="pr-title">
      <h2>결과물과 기여 <span>{outputs.length}</span></h2>
      <button aria-expanded={open} disabled={busy} onClick={() => setOpen(!open)}>
        {!open && <IconPlus size={18} aria-hidden="true" />}{open ? "접기" : "결과물 추가"}</button>
    </div>
    {open && <form className="pr-panel" onChange={() => renew(crypto.randomUUID())} onSubmit={event => {
      event.preventDefault();
      if (!input.success || busy) return;
      void run(async () => {
        await api(path(project.id), "POST", input.data);
        setTitle(""); setDescription(""); setUrl(""); renew(crypto.randomUUID()); setOpen(false);
      }, "프로젝트 안에 결과물을 저장했습니다.");
    }}>
      <p><IconLock size={16} aria-hidden="true" /> 처음에는 프로젝트 안에만 저장합니다. 공개하면 이름과 설명, 링크가 소개에 보입니다.</p>
      <label>결과물 이름<input type="text" required disabled={busy} placeholder="날짜 선택 화면" value={title}
        onChange={e => setTitle(e.target.value)} /></label>
      <label>결과물 설명<textarea rows={3} required disabled={busy} placeholder="어떤 결과를 완성했나요?" value={description}
        onChange={e => setDescription(e.target.value)} /></label>
      <label>결과물 링크 (선택)<input type="text" inputMode="url" disabled={busy} placeholder="https://" value={url}
        onChange={e => setUrl(e.target.value)} /></label>
      {title && description && !input.success && <p role="alert">{input.error.issues[0]?.message}</p>}
      <button className="primary" disabled={busy || !input.success}>결과물 저장</button>
    </form>}
    {!outputs.length && !open && <p>완성한 화면이나 기능을 남기고, 각자 실제로 한 일을 기록하세요.</p>}
    {outputs.map(output => <Output key={output.id} project={project} output={output} {...controls} />)}
  </section>;
}

function Output({ project, output, busy, run }: Controls & { project: ProjectDetail; output: ProjectOutput }) {
  const [open, setOpen] = useState(false);
  const [work, setWork] = useState("");
  const [taskId, setTask] = useState("");
  const [requestId, renew] = useState(() => crypto.randomUUID());
  const self = project.work?.members.find(p => p.self);
  const tasks = project.work?.tasks.filter(t => t.assigneeId === self?.id && t.state === "done") ?? [];
  const url = path(project.id) + "/" + output.id;
  const input = contributionSchema.safeParse({ requestId, work, taskId: taskId || null });
  const published = output.published && project.intro;
  return <article className="po-item" aria-label={output.title}>
    <div className="pr-title">
      <small className={published ? "po-on" : ""}>{published ? "소개에 공개 중" : output.published ? "소개 비공개 중" : "프로젝트 내부"}</small>
      {project.canManage && <button disabled={busy || (!project.intro && !output.published)} onClick={() => void run(async () => {
        await api(url, "PUT", { revision: output.revision, published: !output.published });
      }, output.published ? "소개와 포트폴리오에서 이 결과물을 숨겼습니다." : "결과물을 소개에 공개했습니다.")}>
        {output.published ? "결과물 숨기기" : "결과물 공개"}</button>}
    </div>
    <OutputText output={output} />
    {project.canManage && !project.intro && <p>프로젝트 소개를 먼저 공개해 주세요.</p>}
    <div className="po-people">
      <small><IconLock size={15} aria-hidden="true" /> 프로젝트 안에서만 보는 기여 기록</small>
      {output.contributions.map((c, i) => <div className="po-credit" key={i}>
        <strong>{c.self ? "나" : c.name ?? "참여자"}</strong><span>{c.work}</span>
        {c.taskId && <Link to={paths.task(project.id, c.taskId)}>연결한 작업</Link>}
      </div>)}
      <div className="pr-actions">
        {project.participant && <button disabled={busy} aria-expanded={open} onClick={() => setOpen(!open)}>
          {open ? "접기" : "내가 한 일 기록"}</button>}
        {output.contributions.some(c => c.self) && <Link to={paths.myPortfolio()}>프로필 표시 선택</Link>}
      </div>
      {open && project.participant && <form onChange={() => renew(crypto.randomUUID())} onSubmit={event => {
        event.preventDefault();
        if (!input.success || busy) return;
        void run(async () => {
          await api(url + "/contributions", "POST", input.data);
          setOpen(false); setWork(""); setTask(""); renew(crypto.randomUUID());
        }, "기여를 기록했습니다. 프로필 표시는 직접 선택할 수 있습니다.");
      }}>
        {!!tasks.length && <label>완료한 작업 연결 (선택)
          <select value={taskId} disabled={busy} onChange={e => setTask(e.target.value)}>
            <option value="">작업을 연결하지 않음</option>
            {tasks.map(t => <option key={t.id} value={t.id}>{t.title}</option>)}
          </select>
        </label>}
        <label>내가 한 일<textarea required rows={3} value={work} disabled={busy} placeholder="예: 날짜를 고르고 바꾸는 화면을 설계했습니다."
          onChange={e => setWork(e.target.value)} /></label>
        <p>프로필 표시를 선택하면 이 설명이 그대로 보입니다. 내부 메모나 연락처는 쓰지 마세요.</p>
        {work && !input.success && <p role="alert">{input.error.issues[0]?.message}</p>}
        <button className="primary" disabled={busy || !input.success}>기여 저장</button>
      </form>}
    </div>
  </article>;
}
