import { useEffect, useState } from "react";
import { IconArrowLeft, IconSearch, IconSend, IconUsers } from "@tabler/icons-react";
import { api, ApiError, errorMessage } from "@zm/api-client";
import { collaborationSchema, proposalSchema, type Candidates, type Candidate, type Collaboration,
  type ProjectDetail } from "@zm/platform-contracts";
import { Link, navigate, paths } from "@zm/ui/router";
import type { RunAction } from "@zm/ui/types";
import { ApplicationLink } from "./ApplicationConversation";
import "./Collaboration.css";

type Controls = { busy: boolean; run: RunAction; revision: number };
const settings = "/me/collaboration";

export function CollaborationSettings({ userId, busy, run, revision }: Controls & { userId: string }) {
  const [saved, setSaved] = useState<Collaboration>();
  const [draft, setDraft] = useState<Collaboration>();
  const [error, setError] = useState("");
  const [retry, reload] = useState(0);
  useEffect(() => {
    let active = true;
    void api<Collaboration>(settings).then(value => {
      if (value.userId !== userId) throw new Error("로그인한 계정을 확인해 주세요.");
      if (active) { setError(""); setSaved(value); }
    }).catch(e => { if (active) setError(errorMessage(e)); });
    return () => { active = false; };
  }, [userId, retry, revision]);
  const current = draft ?? saved;
  const reset = () => { setDraft(undefined); reload(n => n + 1); };
  if (error || !saved || !current) return <div className="co-loading">{error
    ? <><p role="alert">{error}</p><button onClick={reset}>제안 설정 다시 보기</button></>
    : <p role="status">제안 설정을 불러오는 중입니다.</p>}</div>;
  const { enabled, work } = current;
  const parsed = collaborationSchema.safeParse({ enabled, work, revision: current.revision });
  const changed = enabled !== saved.enabled || work.trim() !== saved.work;
  return <form className="co-settings" aria-label="협업 제안 설정" onSubmit={e => {
    e.preventDefault();
    if (busy || !changed || !parsed.success) return;
    void run(async () => {
      try {
        const value = await api<Collaboration>(settings, "PUT", parsed.data);
        setSaved(value);
        setDraft(undefined);
      } catch (e) {
        if (e instanceof ApiError && e.status === 409) reset();
        throw e;
      }
    }, enabled ? "새 협업 제안을 받습니다." : "새 협업 제안을 받지 않습니다.");
  }}>
    <h2>협업 제안</h2>
    <label className="co-toggle"><input type="checkbox" checked={enabled} disabled={busy}
      onChange={e => setDraft({ ...current, enabled: e.target.checked })} />새 협업 제안 받기</label>
    <p>켜면 프로젝트 관리자가 나를 검색해 활동명과 맡고 싶은 일, 회원 프로필을 볼 수 있습니다. 꺼도 받은 제안과 공개한 기여는 유지됩니다.</p>
    <div className="profile-field">
      <label htmlFor="collaboration-work">맡고 싶은 일 (선택)</label>
      <span aria-hidden="true">{[...work.trim()].length} / 100</span>
      <textarea rows={3} id="collaboration-work" value={work} disabled={busy} placeholder="퍼즐 게임 배경 음악 작곡"
        aria-invalid={!parsed.success} onChange={e => setDraft({ ...current, work: e.target.value })} />
      {!parsed.success && <p role="alert" className="profile-error">{parsed.error.issues[0]?.message}</p>}
    </div>
    <button className={changed ? "primary" : ""} disabled={!changed || busy || !parsed.success}>제안 설정 저장</button>
    <Link to={paths.activity()}>내 활동에서 받은 제안 보기</Link>
  </form>;
}

function Compose({ candidate, project, busy, run, close }: Omit<Controls, "revision"> & {
  candidate: Candidate; project: ProjectDetail; close: () => void;
}) {
  const [message, setMessage] = useState("");
  const [requestId, setRequestId] = useState(() => crypto.randomUUID());
  const parsed = proposalSchema.safeParse({ message, requestId, candidateId: candidate.id });
  return <form className="co-compose" onSubmit={e => {
    e.preventDefault();
    if (!parsed.success || busy) return;
    void run(async () => {
      const result = await api<{ id: string }>(`/me/projects/${project.id}/proposals`, "POST", parsed.data);
      navigate(paths.proposal(project.id, result.id));
    }, "협업 제안을 보냈습니다.");
  }}>
    <div className="pr-label"><label htmlFor="co-message">함께할 일</label><small>{[...message.trim()].length} / 500</small></div>
    <textarea id="co-message" rows={4} required value={message} disabled={busy}
      placeholder="어떤 일을 함께할지, 왜 이분께 제안하는지 알려 주세요."
      onChange={e => { setMessage(e.target.value); setRequestId(crypto.randomUUID()); }} />
    {message && !parsed.success && <p role="alert">{parsed.error.issues[0]?.message}</p>}
    <p>받는 사람에게 프로젝트 이름과 제안 내용을 보냅니다. 실제 합류는 별도로 진행합니다.</p>
    <div className="pr-actions">
      <button type="button" onClick={close} disabled={busy}>취소</button>
      <button className="primary" disabled={!parsed.success || busy}><IconSend size={18} />제안 보내기</button>
    </div>
  </form>;
}

export function Collaborators({ project, busy, run, revision }: Controls & { project: ProjectDetail }) {
  const [text, setText] = useState("");
  const [query, setQuery] = useState<{ q: string; cursors: string[] }>({ q: "", cursors: [] });
  const [result, setResult] = useState<Candidates>();
  const [error, setError] = useState("");
  const [selected, select] = useState("");
  const { id, userId, proposals = [] } = project;
  useEffect(() => {
    let active = true;
    const params = new URLSearchParams({ q: query.q });
    const before = query.cursors.at(-1);
    if (before) params.set("before", before);
    void api<Candidates>(`/me/projects/${id}/candidates?${params}`).then(data => {
      if (!active) return;
      if (data.userId !== userId) throw new Error("로그인한 계정을 확인해 주세요.");
      setError("");
      setResult(data);
      select(value => data.items.some(c => c.id === value) ? value : "");
    }).catch(e => { if (active) { setResult(undefined); setError(errorMessage(e)); } });
    return () => { active = false; };
  }, [id, userId, query, revision]);
  function search(q: string, cursors: string[] = []) {
    setQuery({ q, cursors }); setError(""); setResult(undefined); select("");
  }
  return <section className="pr co-page">
    <Link className="pr-back" to={paths.project(id)}><IconArrowLeft size={18} />{project.name}</Link>
    <h1>함께할 동료 찾기</h1>
    <p>협업 제안을 받기로 한 사람을 찾습니다. 이미 참여했거나 제안을 보낸 사람은 제외합니다.</p>
    {project.studio && !project.studio.externalMode && <p>외부 참여가 닫혀 있어 스튜디오 구성원만 보입니다.</p>}
    <div className="co-grid">
      <div>
        <form className="co-search profile-field" role="search" onSubmit={e => { e.preventDefault(); search(text.trim()); }}>
          <label htmlFor="co-query">활동명 또는 맡고 싶은 일</label>
          <input id="co-query" type="search" value={text} maxLength={100} placeholder="서버 개발, 배경 음악, 캐릭터 디자인"
            onChange={e => setText(e.target.value)} />
          <button className="primary" disabled={busy}><IconSearch size={18} />검색</button>
        </form>
        {error ? <p role="alert">{error}</p> : !result ? <p role="status">동료를 찾고 있습니다.</p>
          : !result.items.length ? <div className="co-empty" role="status"><IconUsers size={30} />
            <h2>지금 제안할 수 있는 사람이 없습니다.</h2>
            {query.q && <button onClick={() => { setText(""); search(""); }}>전체 보기</button>}
          </div> : result.items.map(c => <article key={c.id} aria-label={c.name ?? "활동명 미설정"} className="co-person">
            <div className="pr-title">
              <h2><Link to={paths.member(c.memberId)}>{c.name ?? "활동명 미설정"}</Link></h2>
              <button disabled={busy} aria-expanded={selected === c.id}
                onClick={() => select(selected === c.id ? "" : c.id)}>{selected === c.id ? "접기" : "협업 제안"}</button>
            </div>
            <p>{c.work || "맡고 싶은 일을 아직 적지 않았습니다."}</p>
            {selected === c.id && <Compose project={project} candidate={c} busy={busy} run={run} close={() => select("")} />}
          </article>)}
        <div className="pr-actions">
          {!!query.cursors.length && <button onClick={() => search(query.q, query.cursors.slice(0, -1))}>이전</button>}
          {result?.before && <button onClick={() => search(query.q, [...query.cursors, result.before!])}>다음</button>}
        </div>
      </div>
      <aside><section>
        <h2>보낸 제안 <span>{proposals.length}</span></h2>
        {!proposals.length && <p>제안을 보내면 여기에서 대화를 이어갈 수 있습니다.</p>}
        {proposals.map(a => <ApplicationLink key={a.id} proposal entry={a} projectId={id} title={a.name ?? "활동명 미설정"} />)}
      </section></aside>
    </div>
  </section>;
}
