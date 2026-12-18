import { useEffect, useState } from "react";
import { IconCheck, IconChevronDown, IconLock, IconSend } from "@tabler/icons-react";
import { api, errorMessage } from "@zm/api-client";
import { projectFeedbackSchema, type FeedbackInbox, type ProjectPublication } from "@zm/platform-contracts";
import type { RunAction } from "@zm/ui/types";

const path = (id: string) => `/me/projects/${id}/feedback`;

export function FeedbackComposer({ page, outputId, busy, run }: {
  page: ProjectPublication; outputId: string | undefined; busy: boolean; run: RunAction;
}) {
  const [open, setOpen] = useState(false);
  const [sent, setSent] = useState(false);
  const [message, setMessage] = useState("");
  const targets = [
    ...(page.game ? [page.game] : []),
    ...(page.externalUrl ? [{ id: "", name: new URL(page.externalUrl).host }] : []),
    ...(page.outputs ?? []).map(o => ({ id: o.id, name: o.title })),
  ];
  const [target, setTarget] = useState(outputId ?? targets[0]?.id ?? "");
  const current = targets.find(t => t.id === target);
  const gameId = page.game?.id === target ? target : null;
  const [requestId, setRequestId] = useState(() => crypto.randomUUID());
  const input = projectFeedbackSchema.safeParse({ requestId, gameId, message, revision: page.revision,
    ...(!gameId && target ? { outputId: target } : {}) });
  const recipient = page.studioName ? page.studioName + "의 관리자" : "이 프로젝트의 개인 제작자";
  return <section className="pr-feedback">
    <button className="pr-disclose" aria-expanded={open} onClick={() => setOpen(!open)}>
      <IconLock aria-hidden="true" size={18} />제작자에게 의견 보내기<IconChevronDown aria-hidden="true" size={18} />
    </button>
    {sent && <p className="pr-sent" role="status"><IconCheck size={18} />제작자에게 의견을 보냈습니다.</p>}
    {open && <form onSubmit={event => {
      event.preventDefault();
      if (busy || !input.success || !current) return;
      void run(async () => {
        await api(path(page.id), "POST", input.data);
        setRequestId(crypto.randomUUID());
        setMessage("");
        setSent(true);
        setOpen(false);
      });
    }}>
      <p>{recipient}만 읽을 수 있습니다. 회원 이름과 이메일은 전달하지 않습니다.</p>
      {(targets.length > 1 || !current) && <label>의견을 보낼 대상
        <select disabled={busy} value={target} onChange={e => {
          setTarget(e.target.value);
          setRequestId(crypto.randomUUID());
        }}>
          {!current && <option value={target} disabled>다른 결과물을 선택해 주세요.</option>}
          {targets.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}
        </select>
      </label>}
      <div className="pr-label"><label htmlFor="pr-feedback-message">이용 의견</label>
        <small>{[...message].length} / 500</small></div>
      <textarea id="pr-feedback-message" required disabled={busy} rows={4} value={message}
        placeholder="써 보면서 좋았거나 불편했던 점을 알려 주세요."
        onChange={e => { setMessage(e.target.value); setRequestId(crypto.randomUUID()); setSent(false); }} />
      {message && !input.success && <p role="alert">{input.error.issues[0]?.message}</p>}
      <div className="pr-submit">
        <small>연락처 등 개인정보는 적지 마세요.</small>
        <button className="primary" disabled={busy || !input.success || !current}><IconSend aria-hidden="true" size={18} />의견 보내기</button>
      </div>
    </form>}
  </section>;
}

export function ReceivedFeedback({ projectId, userId, count }: { projectId: string; userId: string; count: number }) {
  const [open, setOpen] = useState(false);
  return <section className="pr-inbox">
    <h2><button className="pr-disclose" aria-expanded={open} onClick={() => setOpen(!open)}>
      <IconLock aria-hidden="true" size={18} />받은 의견 {!open && <span>{count}</span>}
      <IconChevronDown aria-hidden="true" size={18} /></button></h2>
    {open && <FeedbackList projectId={projectId} userId={userId} />}
  </section>;
}

function FeedbackList({ projectId, userId }: { projectId: string; userId: string }) {
  const [data, setData] = useState<FeedbackInbox>();
  const [error, setError] = useState("");
  const [before, setBefore] = useState<string | null>(null);
  const [refresh, setRefresh] = useState(0);
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    let active = true;
    const reload = () => { setBefore(null); setRefresh(n => n + 1); };
    window.addEventListener("focus", reload);
    setLoading(true);
    void api<FeedbackInbox>(path(projectId) + (before ? "?before=" + before : "")).then(next => {
      if (!active) return;
      if (next.userId !== userId) throw new Error("계정이 바뀌었습니다. 다시 로그인해 주세요.");
      setData(previous => before && previous ? { ...next, items: [...previous.items, ...next.items] } : next);
      setError("");
    }).catch(e => {
      if (active) { setData(undefined); setError(errorMessage(e)); }
    }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; window.removeEventListener("focus", reload); };
  }, [projectId, userId, before, refresh]);
  return <>
    <button disabled={loading} onClick={() => { setBefore(null); setRefresh(n => n + 1); }}>새로고침</button>
    {error && <p role="alert">{error}</p>}
    {data && !data.items.length && <p>아직 받은 의견이 없습니다.</p>}
    {data && data.items.map(item => <article key={item.id}>
      <strong>{item.result}</strong>
      <time dateTime={item.createdAt}>{new Date(item.createdAt).toLocaleString("ko-KR")}</time>
      <p>{item.message}</p>
    </article>)}
    {loading && <p role="status">의견을 불러오는 중입니다.</p>}
    {data?.next && <button disabled={loading} onClick={() => setBefore(data.next)}>이전 의견 보기</button>}
  </>;
}
