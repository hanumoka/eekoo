import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { IconArrowLeft, IconChevronRight, IconLock, IconRefresh, IconSend } from "@tabler/icons-react";
import { api, errorMessage } from "@zm/api-client";
import { applicationReplySchema, type ApplicationDiscussion, type ApplicationSummary } from "@zm/platform-contracts";
import { Link, paths } from "@zm/ui/router";
import type { RunAction } from "@zm/ui/types";
import { ParticipationControl } from "./Participation";

const timestamp = new Intl.DateTimeFormat("ko-KR", {
  month: "short", day: "numeric", hour: "numeric", minute: "2-digit",
});
function SentAt({ value }: { value: string }) {
  return <time dateTime={value} title={new Date(value).toLocaleString("ko-KR")}>{timestamp.format(new Date(value))}</time>;
}

export function ApplicationLink({ entry, projectId, title, context, proposal }: {
  entry: ApplicationSummary; projectId: string; title: string; context?: string; proposal?: boolean;
}) {
  return <Link to={proposal ? paths.proposal(projectId, entry.id) : paths.application(projectId, entry.id)} className="pr-response">
    <span><strong>{title}</strong>{context && <small>{context}</small>}<SentAt value={entry.createdAt} /></span>
    <p>{entry.message}</p>
    <span className="pr-response-action">{proposal ? "제안" : "지원"} 대화 보기<IconChevronRight size={16} />
      {entry.lastFrom && <small>답장 {entry.replyCount}개 · {entry.lastFrom === "manager" ? "모집자" : proposal ? "받은 사람" : "지원자"}의 답장</small>}
    </span>
  </Link>;
}

// Mounted once per URL and signed-in account. Never keep private messages in browser storage.
export function ApplicationConversation({ userId, projectId, threadId, proposal, busy, run, revision }: {
  userId: string; projectId: string; threadId: string; proposal: boolean; busy: boolean; run: RunAction; revision: number;
}) {
  const path = `/me/projects/${projectId}/${proposal ? "proposals" : "applications"}/${threadId}`;
  const label = proposal ? "제안" : "지원";
  const [thread, setThread] = useState<ApplicationDiscussion>();
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [refresh, setRefresh] = useState(0);
  const [draft, setDraft] = useState("");
  const [requestId, setRequestId] = useState(() => crypto.randomUUID());
  const history = useRef<HTMLOListElement>(null);
  const offset = useRef<number | null>(null);
  const sequence = useRef(0);

  useEffect(() => {
    let active = true;
    const check = () => {
      if (!document.hidden) setRefresh(n => n + 1);
    };
    window.addEventListener("focus", check);
    document.addEventListener("visibilitychange", check);
    const current = ++sequence.current;
    setLoading(true);
    void api<ApplicationDiscussion>(path).then(data => {
      if (!active || current !== sequence.current) return;
      if (data.userId !== userId) throw new Error("계정이 바뀌었습니다. 다시 로그인해 주세요.");
      offset.current = null;
      setThread(data);
      setError("");
    }).catch(e => {
      if (active && current === sequence.current) { setError(errorMessage(e)); setThread(undefined); }
    }).finally(() => { if (active && current === sequence.current) setLoading(false); });
    return () => {
      active = false;
      window.removeEventListener("focus", check);
      document.removeEventListener("visibilitychange", check);
    };
  }, [path, userId, revision, refresh]);

  useLayoutEffect(() => {
    const list = history.current;
    if (list) list.scrollTop = list.scrollHeight - (offset.current ?? 0);
  }, [thread]);

  async function earlier(before: number) {
    const current = ++sequence.current;
    setLoading(true);
    try {
      const data = await api<ApplicationDiscussion>(path + "?before=" + before);
      if (current !== sequence.current) return;
      if (data.userId !== userId) throw new Error("계정이 바뀌었습니다. 다시 로그인해 주세요.");
      const list = history.current;
      offset.current = list ? list.scrollHeight - list.scrollTop : null;
      setThread(t => t && { ...t, replies: [...data.replies, ...t.replies] });
    } catch (e) {
      if (current === sequence.current) { setError(errorMessage(e)); setThread(undefined); }
    } finally {
      if (current === sequence.current) setLoading(false);
    }
  }

  const manager = thread?.side === "manager";
  const back = <Link className="pr-back" to={manager ? paths.project(projectId) : proposal ? paths.activity() : paths.projects()}>
    <IconArrowLeft size={18} />{manager ? (proposal ? "보낸 제안" : "받은 지원") : proposal ? "내 활동" : "내 프로젝트"}</Link>;
  if (!thread) return <div className="pr pr-talk">{back}
    {error ? <div className="pr-actions"><span role="alert">{error}</span>
      <button disabled={loading} onClick={() => setRefresh(n => n + 1)}>다시 시도</button></div>
      : <p role="status">{label} 대화를 불러오는 중입니다.</p>}
  </div>;

  const applicant = thread.name || "활동명 미설정";
  const partner = manager ? applicant : thread.studioName ?? "개인 운영자";
  const first = thread.replies[0]?.position ?? 1;
  const parsed = applicationReplySchema.safeParse({ requestId, message: draft });
  return <article className="pr pr-talk">
    {back}
    <div className="pr-title">
      <span className="pr-private"><IconLock size={16} />{label} 대화</span>
      <button className="pr-refresh" disabled={loading || busy} onClick={() => setRefresh(n => n + 1)}>
        <IconRefresh size={17} />새로고침</button>
    </div>
    <h1>{thread.projectName}</h1>
    <p>{manager ? (proposal ? "받은 사람" : "지원자") : "모집자"} · {partner}{" "}
      {proposal && thread.intro && <Link to={paths.publication(projectId, "intro")}>소개 보기</Link>}{" "}
      {thread.recruiting ? <Link to={paths.publication(projectId, "recruit")}>모집 글 보기</Link> : !proposal && " · 모집 마감"}</p>
    <section className="pr-origin">
      <div><h2>{manager === proposal ? "보낸" : "받은"} {label}</h2><SentAt value={thread.createdAt} /></div>
      <p>{thread.message}</p>
    </section>
    <ParticipationControl participation={thread.participation} manager={manager} personal={thread.studioName === null}
      source={proposal ? { proposalId: threadId } : { applicationId: threadId }}
      projectId={projectId} busy={busy || loading} run={run} />
    {first > 1 && <button className="pr-older" disabled={loading || busy}
      onClick={() => void earlier(first)}>이전 답장 보기 ({first - 1})</button>}
    {thread.replies.length > 0 && <ol className="pr-thread" ref={history} aria-label="주고받은 답장" tabIndex={0}>
      {thread.replies.map(r => <li key={r.position} className={r.side === thread.side ? "own" : ""}>
        <div><strong>{r.side === "manager" ? "모집자" : !manager ? "나" : proposal ? "받은 사람" : "지원자"}</strong>
          <SentAt value={r.createdAt} /></div>
        <p>{r.message}</p>
      </li>)}
    </ol>}
    <span className="sr-only" role="status">{loading ? "대화를 확인하고 있습니다." : `답장 ${thread.replyCount}개`}</span>
    <form onSubmit={e => {
      e.preventDefault();
      if (busy || !parsed.success) return;
      void run(async () => {
        await api(path + "/replies", "POST", parsed.data);
        setDraft("");
        setRequestId(crypto.randomUUID());
      }, "답장을 보냈습니다.");
    }}>
      <div className="pr-label"><label htmlFor="pr-reply">답장</label><small>{[...draft.trim()].length} / 500</small></div>
      <textarea id="pr-reply" value={draft} required rows={3} disabled={busy}
        placeholder={manager ? "함께할 일을 구체적으로 알려 주세요." : "맡을 일에 관해 궁금한 점을 물어보세요."}
        onChange={e => { setDraft(e.target.value); setRequestId(crypto.randomUUID()); }} />
      {draft && !parsed.success && <p role="alert">{parsed.error.issues[0]?.message}</p>}
      <div className="pr-submit">
        <small>{proposal ? "제안을 받은 사람과 프로젝트 관리자만 봅니다." : "지원자와 모집자만 봅니다."} 답장으로 합류가 확정되지는 않습니다.</small>
        <button className="primary" disabled={busy || !parsed.success}><IconSend size={18} />답장 보내기</button>
      </div>
    </form>
  </article>;
}
