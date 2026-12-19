import { useLayoutEffect, useRef, useState } from "react";
import { IconArrowLeft, IconChevronRight, IconMessageCircle, IconPlus, IconRefresh, IconSend } from "@tabler/icons-react";
import { api, errorMessage } from "@zm/api-client";
import {
  applicationReplySchema, createTaskSchema, taskStates, type MyActivity, type ProjectTask, type ProjectWork,
  type TaskDiscussion, type TaskMember, type TaskState,
} from "@zm/platform-contracts";
import { Link, navigate, paths } from "@zm/ui/router";
import type { RunAction } from "@zm/ui/types";
import { ApplicationLink } from "./ApplicationConversation";
import { InvitationInbox } from "./ProjectAdmission";
import "./ProjectTasks.css";

type Controls = { busy: boolean; run: RunAction };
const labels = { todo: "할 일", doing: "진행 중", done: "완료" };
const base = (id: string) => "/me/projects/" + id + "/tasks";
const number = (id: string) => id.slice(0, 6).toUpperCase();
function memberName(person?: TaskMember, people?: TaskMember[]) {
  if (!person) return "현재 참여하지 않음";
  const duplicate = people?.some(p => p.id !== person.id && p.name === person.name);
  const label = person.name ? person.name + (duplicate ? " · " + number(person.id) : "") : "참여자 " + number(person.id);
  return label + (person.self ? " (나)" : "");
}

function TaskLink({ task, context }: { task: ProjectTask; context: string }) {
  return <Link className="pt-item" to={paths.task(task.projectId, task.id)}>
    <span className={"pt-state " + task.state}>{labels[task.state]}</span>
    <span><strong>{task.title}</strong><small>{context}</small></span>
    {task.replyCount > 0 && <span className="pt-count" aria-label={`답장 ${task.replyCount}개`}>
      <IconMessageCircle size={17} aria-hidden="true" />{task.replyCount}</span>}
    <IconChevronRight size={18} aria-hidden="true" />
  </Link>;
}

export function Activity({ data, reload, ...controls }: Controls & { data: MyActivity; reload: () => void }) {
  const [filter, setFilter] = useState<"active" | "done">("active");
  const projects = new Map(data.projects.map(p => [p.id, p]));
  const finished = data.tasks.filter(t => t.state === "done").length;
  const tasks = data.tasks.filter(t => (t.state === "done") === (filter === "done"));
  return <section className="pr pt-activity">
    <div className="pr-title"><h1>내 활동</h1>
      <button onClick={reload}><IconRefresh size={17} aria-hidden="true" />새로고침</button>
    </div>
    {!!data.invitations?.length && <InvitationInbox invitations={data.invitations} {...controls} />}
    <div className="pt-columns">
      <div>
        <section aria-label="내가 맡은 작업">
          <div className="pr-title"><h2>맡은 작업</h2>
            <div className="pt-filter" role="group" aria-label="진행 상태로 보기">
              <button aria-pressed={filter === "active"} onClick={() => setFilter("active")}>남은 일 {data.tasks.length - finished}</button>
              <button aria-pressed={filter === "done"} onClick={() => setFilter("done")}>완료 {finished}</button>
            </div>
          </div>
          <div className="pt-list">
            {!tasks.length && <p>{filter === "active" ? "지금 맡고 있는 일이 없습니다." : "아직 완료한 작업이 없습니다."}</p>}
            {tasks.map(t => {
              const p = projects.get(t.projectId);
              return p && <TaskLink key={t.id} task={t} context={p.name + " · " + (p.studio?.name ?? "개인 프로젝트")} />;
            })}
          </div>
        </section>
        <section className="pr-sent-list">
          <h2>받은 제안 <span>{data.receivedProposals.length}</span></h2>
          {!data.receivedProposals.length && <p>아직 받은 제안이 없습니다. <Link to={paths.profile()}>협업 제안 설정 보기</Link></p>}
          {data.receivedProposals.map(a => <ApplicationLink key={a.id} proposal entry={a} projectId={a.projectId}
            title={a.projectName} context={a.studioName ?? "개인 프로젝트"} />)}
        </section>
        {!!data.sentApplications.length && <section className="pr-sent-list">
          <h2>보낸 지원 <span>{data.sentApplications.length}</span></h2>
          {data.sentApplications.map(a => <ApplicationLink key={a.id} entry={a} projectId={a.projectId}
            title={a.projectName} context={a.studioName ?? "개인 프로젝트"} />)}
        </section>}
      </div>
      <section className="pt-projects">
        <h2>참여 중인 프로젝트 <span>{projects.size}</span></h2>
        {!projects.size && <p>참여하면 맡은 일이 없어도 여기에서 프로젝트를 열 수 있습니다.</p>}
        {data.projects.map(p => <Link key={p.id} to={paths.project(p.id)}>
          <span><strong>{p.name}</strong><small>{p.studio ? p.studio.name + (p.member ? " · 구성원" : " · 외부 참여") : "개인 프로젝트"}</small></span>
          <IconChevronRight size={18} aria-hidden="true" /></Link>)}
        <Link to={paths.projects()}>내 프로젝트에서 관리하기</Link>
      </section>
    </div>
  </section>;
}

export function ProjectTasks({ projectId, work, busy, run }: Controls & { projectId: string; work: ProjectWork }) {
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [assigneeId, assign] = useState(work.members.length === 1 ? work.members[0]!.id : "");
  const [requestId, renew] = useState(() => crypto.randomUUID());
  const selected = work.members.some(p => p.id === assigneeId);
  const parsed = createTaskSchema.safeParse({ title, description, assigneeId, requestId });
  const error = !parsed.success && parsed.error.issues.find(i => i.path[0] !== "assigneeId")?.message;
  return <section className="pt-work">
    <div className="pr-title"><h2>프로젝트 작업 <span>{work.tasks.length}</span></h2>
      <button aria-expanded={open} onClick={() => setOpen(!open)}>
        {!open && <IconPlus size={18} aria-hidden="true" />}{open ? "접기" : "작업 맡기기"}</button>
    </div>
    {open && <form className="pr-panel" onChange={() => renew(crypto.randomUUID())} onSubmit={e => {
      e.preventDefault();
      if (busy || !parsed.success || !selected) return;
      void run(async () => {
        const created = await api<{ id: string }>(base(projectId), "POST", parsed.data);
        navigate(paths.task(projectId, created.id));
      }, "작업을 등록했습니다.");
    }}>
      <label>작업 이름<input type="text" value={title} required disabled={busy} placeholder="예) 날짜 선택 화면"
        onChange={e => setTitle(e.target.value)} /></label>
      <label>담당자<select required disabled={busy} value={selected ? assigneeId : ""} onChange={e => assign(e.target.value)}>
        <option value="">참여자 선택</option>
        {work.members.map(p => <option key={p.id} value={p.id}>{memberName(p, work.members)}</option>)}
      </select></label>
      <label>할 일 설명 (선택)<textarea rows={3} disabled={busy} value={description}
        placeholder="무엇을 마치면 되는지 적어 주세요." onChange={e => setDescription(e.target.value)} /></label>
      {(title || description) && error && <p role="alert">{error}</p>}
      <div className="pr-submit"><small>이 프로젝트의 참여자끼리만 봅니다.</small>
        <button className="primary" disabled={busy || !parsed.success || !selected}>작업 등록</button></div>
    </form>}
    <div className="pt-list">
      {!work.tasks.length && !open && <p>나와 동료가 맡은 일을 여기에서 확인할 수 있습니다.</p>}
      {work.tasks.map(task => <TaskLink key={task.id} task={task}
        context={task.assigneeId ? memberName(work.members.find(p => p.id === task.assigneeId), work.members) : "담당자 없음"} />)}
    </div>
  </section>;
}

export function TaskPage({ data, busy, run, reload }: Controls & { data: TaskDiscussion; reload: () => void }) {
  const { task, members, projectName, studioName } = data;
  const path = base(task.projectId) + "/" + task.id;
  const assigned = members.find(p => p.id === task.assigneeId);
  const [changing, setChanging] = useState(false);
  const [choice, setChoice] = useState("");
  const save = (change: { state: TaskState } | { assigneeId: string }) => {
    void run(async () => {
      await api(path, "PUT", { revision: task.revision, ...change });
      setChanging(false);
      setChoice("");
    }, "작업을 변경했습니다.");
  };
  return <article className="pr pr-talk pt-page">
    <div className="pr-title">
      <Link to={paths.activity()}><IconArrowLeft size={17} aria-hidden="true" />내 활동으로</Link>
      <button onClick={reload} disabled={busy}><IconRefresh size={17} aria-hidden="true" />새로고침</button>
    </div>
    <p><Link to={paths.project(task.projectId)}>{projectName}</Link> · {studioName ?? "개인 프로젝트"}</p>
    <h1>{task.title}</h1>
    {task.description && <p className="pt-description">{task.description}</p>}
    <section className="pt-details" key={task.revision}>
      <div><span>담당자</span><strong>{task.assigneeId ? memberName(assigned, members) : "담당자 없음"}</strong>
        {task.canAssign && members.some(p => p.id !== task.assigneeId) && <button disabled={busy} aria-expanded={changing} onClick={() => {
          setChanging(!changing); setChoice("");
        }}>{changing ? "취소" : "담당자 변경"}</button>}</div>
      {changing && task.canAssign && <div>
        <select aria-label="새 담당자" value={choice} disabled={busy} onChange={e => setChoice(e.target.value)}>
          <option value="">참여자 선택</option>
          {members.filter(p => p.id !== task.assigneeId).map(p => <option key={p.id} value={p.id}>{memberName(p, members)}</option>)}
        </select>
        <button disabled={busy || !choice || !members.some(p => p.id === choice)} onClick={() => save({ assigneeId: choice })}>배정 저장</button>
      </div>}
      <div><span>진행 상태</span>
        {assigned?.self ? <div className="pt-filter" role="group" aria-label="진행 상태 변경">
          {taskStates.map(s => <button key={s} disabled={busy} aria-pressed={task.state === s}
            onClick={() => { if (task.state !== s) save({ state: s }); }}>{labels[s]}</button>)}
        </div> : <strong className={"pt-state " + task.state}>{labels[task.state]}</strong>}
      </div>
    </section>
    <TaskMessages path={path} data={data} busy={busy} run={run} />
  </article>;
}

function TaskMessages({ path, data, busy, run }: Controls & { path: string; data: TaskDiscussion }) {
  const [draft, edit] = useState("");
  const [requestId, renew] = useState(() => crypto.randomUUID());
  const [history, setHistory] = useState<{ until: number; replies: TaskDiscussion["replies"] }>();
  const list = useRef<HTMLOListElement>(null);
  const distance = useRef(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const parsed = applicationReplySchema.safeParse({ message: draft, requestId });
  const recent = data.replies[0]?.position ?? 1;
  const older = history?.until === recent ? history.replies : [];
  const replies = [...older, ...data.replies];
  const before = replies[0]?.position ?? 1;
  useLayoutEffect(() => {
    const node = list.current;
    if (node) node.scrollTop = node.scrollHeight - distance.current;
    distance.current = 0;
  }, [before, data.task.replyCount]);
  const earlier = async () => {
    setLoading(true);
    try {
      const page = await api<TaskDiscussion>(path + "?before=" + before);
      if (page.userId !== data.userId) throw new Error("계정이 바뀌었습니다. 다시 로그인해 주세요.");
      const node = list.current;
      distance.current = node ? node.scrollHeight - node.scrollTop : 0;
      setHistory({ until: recent, replies: [...page.replies, ...older] });
      setError("");
    } catch (e) { setError(errorMessage(e)); setHistory(undefined); }
    finally { setLoading(false); }
  };
  return <section className="pt-discussion">
    <h2>작업 대화 <span>{data.task.replyCount}</span></h2>
    {before > 1 && <button disabled={loading || busy} onClick={() => void earlier()}>이전 답장 보기</button>}
    {error && <p role="alert">{error}</p>}
    {replies.length > 0 && <ol ref={list} aria-label="작업의 질문과 답장" className="pr-thread" tabIndex={0}>
      {replies.map(r => {
        const author = data.members.find(m => m.id === r.authorId);
        return <li key={r.position} className={author?.self ? "own" : ""}>
          <div><strong>{author?.self ? "나" : memberName(author, data.members)}</strong>
            <time dateTime={r.createdAt}>{new Date(r.createdAt).toLocaleString("ko-KR")}</time></div>
          <p>{r.message}</p>
        </li>;
      })}
    </ol>}
    <form onSubmit={e => {
      e.preventDefault();
      if (busy || !parsed.success) return;
      void run(async () => {
        await api(path + "/replies", "POST", parsed.data);
        edit(""); renew(crypto.randomUUID());
      }, "답장을 보냈습니다.");
    }}>
      <div className="pr-label"><label htmlFor="pt-reply">답장</label><small>{[...draft].length} / 500</small></div>
      <textarea id="pt-reply" rows={3} disabled={busy} value={draft} onChange={e => {
        edit(e.target.value); renew(crypto.randomUUID());
      }} placeholder="이 작업에 관한 질문이나 진행 상황을 적어 주세요." />
      {draft && !parsed.success && <p role="alert">{parsed.error.issues[0]?.message}</p>}
      <div className="pr-submit"><small>이 프로젝트의 참여자끼리만 봅니다.</small>
        <button className="primary" disabled={busy || !parsed.success}><IconSend size={18} aria-hidden="true" />답장 보내기</button></div>
    </form>
  </section>;
}
