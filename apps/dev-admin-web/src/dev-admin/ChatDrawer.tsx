import { useEffect, useRef, useState } from "react";
import {
  IconAdjustmentsHorizontal, IconCheck, IconEdit, IconFileDiff, IconMessageCircle,
  IconPlayerStop, IconRobot, IconSend2, IconSparkles, IconTerminal2, IconTrash, IconX,
} from "@tabler/icons-react";
import { ChatSettingsPanel, SkillPicker, type ChatCapabilities, type SkillItem } from "./ChatControls";
import { Reader } from "./Documents";
import type { Source } from "./model";
import { TerminalPane } from "./TerminalPane";
import "./chat.css";

export type ChatEngine = "agy" | "claude" | "codex";
export type ChatMode = "ask" | "apply";
export type ChatTarget = {
  key: string;
  title: string;
  docPath: string;
  sectionTitle: string;
  excerpt: string;
};
export type ChatSummary = Record<string, { count: number; updatedAt: string; title: string }>;

type ChatMessage = {
  id: string;
  role: "user" | "assistant";
  mode: ChatMode;
  engine: ChatEngine;
  text: string;
  createdAt: string;
  durationMs?: number;
  changedFiles?: string[];
  skill?: string;
  agent?: string;
  model?: string;
  effort?: string;
  error?: boolean;
};
type EnginePrefs = Partial<Record<ChatEngine, { model: string; effort: string }>>;
type ChatThread = {
  key: string;
  title: string;
  docPath: string;
  sessions: Partial<Record<ChatEngine, string>>;
  messages: ChatMessage[];
  updatedAt: string;
};

const HEADERS = { "X-ZM-View": "dev-admin" };
const ENGINE_KEY = "eekoo:dev-admin:chat-engine";
const PREFS_KEY = "eekoo:dev-admin:chat-prefs";
const ENGINE_LABEL: Record<ChatEngine, string> = { agy: "Antigravity", claude: "Claude", codex: "Codex" };
const STARTERS = [
  "이 부분에서 빠졌거나 모호한 점 짚어줘",
  "기존 결정과 충돌하는 부분이 있는지 확인해 줘",
  "이 내용을 더 구체적인 문장으로 초안 제안해 줘",
];

function loadPrefs(): EnginePrefs {
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    return raw ? JSON.parse(raw) as EnginePrefs : {};
  } catch {
    return {};
  }
}

export function ChatTrigger({ target, counts, onOpen, label = "AI 대화", compact }: {
  target: ChatTarget; counts: ChatSummary; onOpen: (t: ChatTarget) => void; label?: string; compact?: boolean;
}) {
  const count = counts[target.key]?.count ?? 0;
  return <button
    type="button"
    className={"dv-chat-btn" + (compact ? " is-compact" : "") + (count > 0 ? " has-msg" : "")}
    onClick={() => onOpen(target)}
    title={`${target.title} — AI와 대화`}
  >
    <IconMessageCircle size={compact ? 14 : 16} />
    <span>{label}</span>
    {count > 0 && <b>{count}</b>}
  </button>;
}

export function ChatDrawer({ target, docs, totalThreads = 0, onClose, onApplied, onSummaryChange }: {
  target: ChatTarget;
  docs: Source[];
  totalThreads?: number;
  onClose: () => void;
  onApplied: () => void;
  onSummaryChange: () => void;
}) {
  const [thread, setThread] = useState<ChatThread | null>(null);
  const [drawerTab, setDrawerTab] = useState<"chat" | "terminal">("chat");
  const [termMounted, setTermMounted] = useState(false);
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const [streamingText, setStreamingText] = useState("");
  const [streamingStatus, setStreamingStatus] = useState("");
  const [clearing, setClearing] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [mode, setMode] = useState<ChatMode>("ask");
  const [engine, setEngine] = useState<ChatEngine>(() => {
    const saved = localStorage.getItem(ENGINE_KEY);
    return saved === "claude" || saved === "codex" ? saved : "agy";
  });
  const [caps, setCaps] = useState<ChatCapabilities | null>(null);
  const [prefs, setPrefs] = useState<EnginePrefs>(() => loadPrefs());
  const [showOpts, setShowOpts] = useState(false);
  const [showSkills, setShowSkills] = useState(false);
  const [selectedSkill, setSelectedSkill] = useState("");
  const [selectedAgent, setSelectedAgent] = useState("");
  const [input, setInput] = useState("");
  const [error, setError] = useState("");
  const listRef = useRef<HTMLDivElement>(null);
  const boxRef = useRef<HTMLTextAreaElement>(null);

  const curModel = prefs[engine]?.model ?? "";
  const curEffort = prefs[engine]?.effort ?? "";
  const slashMatch = input.match(/^\/([A-Za-z0-9_-]*)$/);
  const slashQuery = slashMatch ? slashMatch[1]! : "";
  const skillPopOpen = showSkills || Boolean(slashMatch);

  useEffect(() => { localStorage.setItem(ENGINE_KEY, engine); }, [engine]);
  useEffect(() => { localStorage.setItem(PREFS_KEY, JSON.stringify(prefs)); }, [prefs]);

  useEffect(() => {
    let alive = true;
    fetch("/dev-admin/chat/capabilities", { headers: HEADERS, cache: "no-store" })
      .then(res => res.ok ? res.json() as Promise<ChatCapabilities> : null)
      .then(data => { if (alive && data) setCaps(data); })
      .catch(() => {});
    return () => { alive = false; };
  }, []);

  useEffect(() => {
    if (!selectedSkill || !caps) return;
    const ok = caps.skills.some(s => s.name === selectedSkill && s.engines.includes(engine));
    if (!ok) setSelectedSkill("");
  }, [engine, selectedSkill, caps]);

  function setEnginePref(patch: Partial<{ model: string; effort: string }>) {
    setPrefs(prev => ({
      ...prev,
      [engine]: { model: prev[engine]?.model ?? "", effort: prev[engine]?.effort ?? "", ...patch },
    }));
  }

  function pickSkill(skill: SkillItem) {
    setSelectedSkill(skill.name);
    setShowSkills(false);
    if (slashMatch) setInput("");
    boxRef.current?.focus();
  }

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError("");
    setConfirmClear(false);
    fetch("/dev-admin/chat/thread?key=" + encodeURIComponent(target.key), { headers: HEADERS, cache: "no-store" })
      .then(async res => {
        if (!res.ok) throw new Error("대화 기록을 불러오지 못했습니다.");
        return res.json() as Promise<{ thread: ChatThread | null }>;
      })
      .then(data => { if (active) setThread(data.thread); })
      .catch(err => { if (active) setError(err instanceof Error ? err.message : "불러오기 실패"); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [target.key]);

  useEffect(() => {
    if (!sending) { setElapsed(0); return; }
    const start = Date.now();
    const id = window.setInterval(() => setElapsed(Math.floor((Date.now() - start) / 1000)), 500);
    return () => clearInterval(id);
  }, [sending]);

  useEffect(() => {
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight, behavior: "smooth" });
  }, [thread?.messages.length, sending, streamingText]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (drawerTab === "terminal") return;
      if (skillPopOpen) {
        setShowSkills(false);
        if (slashMatch) setInput("");
        return;
      }
      onClose();
    };
    window.addEventListener("keydown", onKey);
    if (drawerTab === "chat") boxRef.current?.focus();
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, target.key, skillPopOpen, slashMatch, drawerTab]);

  async function send(text: string) {
    const trimmed = text.trim();
    const prompt = trimmed || (selectedSkill ? "현재 보고 있는 단락과 문서를 대상으로 이 스킬 절차대로 검토하고 결과를 알려 주세요." : "");
    if (!prompt || sending) return;
    const effectiveMode: ChatMode = selectedAgent ? "ask" : mode;
    setSending(true);
    setStreamingText("");
    setStreamingStatus("");
    setError("");
    setConfirmClear(false);
    setShowSkills(false);
    setInput("");
    const optimistic: ChatMessage = {
      id: "pending-" + Date.now(), role: "user", mode: effectiveMode, engine, text: prompt, createdAt: new Date().toISOString(),
      ...(selectedSkill ? { skill: selectedSkill } : {}),
      ...(selectedAgent ? { agent: selectedAgent } : {}),
      ...(curModel ? { model: curModel } : {}),
      ...(curEffort ? { effort: curEffort } : {}),
    };
    setThread(prev => prev
      ? { ...prev, messages: [...prev.messages, optimistic] }
      : { key: target.key, title: target.title, docPath: target.docPath, sessions: {}, messages: [optimistic], updatedAt: optimistic.createdAt });
    try {
      const res = await fetch("/dev-admin/chat/send", {
        method: "POST",
        headers: { ...HEADERS, "Content-Type": "application/json", Accept: "text/event-stream" },
        body: JSON.stringify({
          key: target.key,
          title: target.title,
          docPath: target.docPath,
          sectionTitle: target.sectionTitle,
          excerpt: target.excerpt.slice(0, 7500),
          prompt,
          mode: effectiveMode,
          engine,
          ...(selectedSkill ? { skill: selectedSkill } : {}),
          ...(selectedAgent ? { agent: selectedAgent } : {}),
          ...(curModel ? { model: curModel } : {}),
          ...(curEffort ? { effort: curEffort } : {}),
        }),
      });
      const ct = res.headers.get("content-type") ?? "";
      if (!res.ok) {
        const data = await res.json().catch(() => ({})) as { error?: string };
        throw new Error(data.error ?? "응답 요청에 실패했습니다.");
      }
      if (ct.includes("text/event-stream") && res.body) {
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buf = "";
        let doneData: { thread?: ChatThread; changedFiles?: string[]; error?: string } | null = null;
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buf += decoder.decode(value, { stream: true });
          const frames = buf.split("\n\n");
          buf = frames.pop() ?? "";
          for (const frame of frames) {
            const evLine = frame.split("\n").find(l => l.startsWith("event:"))?.slice(6).trim();
            const dataLine = frame.split("\n").filter(l => l.startsWith("data:")).map(l => l.slice(5).trim()).join("\n");
            if (!dataLine) continue;
            const payload = JSON.parse(dataLine) as Record<string, unknown>;
            if (evLine === "status" && typeof payload.text === "string") {
              setStreamingStatus(payload.text);
            } else if (evLine === "delta" && typeof payload.text === "string") {
              setStreamingText(prev => prev + payload.text);
            } else if (evLine === "done") {
              doneData = payload as { thread?: ChatThread; changedFiles?: string[]; error?: string };
            } else if (evLine === "error" && typeof payload.error === "string") {
              throw new Error(payload.error);
            }
          }
        }
        if (doneData?.thread) setThread(doneData.thread);
      } else {
        const data = await res.json() as { thread?: ChatThread; changedFiles?: string[]; error?: string };
        if (data.thread) setThread(data.thread);
      }
      onSummaryChange();
      if (effectiveMode === "apply") onApplied();
    } catch (err) {
      setError(err instanceof Error ? err.message : "요청 처리에 실패했습니다.");
    } finally {
      setSending(false);
      setStreamingText("");
      setStreamingStatus("");
    }
  }

  async function cancel() {
    await fetch("/dev-admin/chat/cancel", { method: "POST", headers: HEADERS }).catch(() => {});
  }

  async function clearThread(scope: "current" | "all") {
    if (sending || clearing) return;
    setClearing(true);
    setError("");
    try {
      const url = scope === "all"
        ? "/dev-admin/chat/threads"
        : "/dev-admin/chat/thread?key=" + encodeURIComponent(target.key);
      const res = await fetch(url, { method: "DELETE", headers: HEADERS });
      if (!res.ok) {
        const data = await res.json().catch(() => ({})) as { error?: string };
        throw new Error(data.error ?? "대화 비우기에 실패했습니다.");
      }
      setThread(null);
      setConfirmClear(false);
      onSummaryChange();
    } catch (err) {
      setError(err instanceof Error ? err.message : "대화 비우기에 실패했습니다.");
    } finally {
      setClearing(false);
    }
  }

  const messages = thread?.messages ?? [];
  const canClearCurrent = messages.length > 0 || Boolean(error);
  const canClearAny = canClearCurrent || totalThreads > 0;
  const activeSkillObj = caps?.skills.find(s => s.name === selectedSkill);
  const availableSkillCount = caps?.skills.filter(s => s.engines.includes(engine)).length ?? 0;
  const hasCustomOpts = Boolean(curModel || curEffort || selectedAgent);
  return <aside className={"dv-chat" + (drawerTab === "terminal" ? " is-terminal" : "")} aria-label="단락별 AI 대화 및 내장 터미널">
    <header className="dv-chat-head">
      <div className="dv-chat-title">
        <div className="dv-chat-mode-tabs" role="tablist" aria-label="작업 패널 전환">
          <button type="button" role="tab" aria-selected={drawerTab === "chat"} onClick={() => setDrawerTab("chat")}>
            <IconMessageCircle size={14} />AI 대화
          </button>
          <button type="button" role="tab" aria-selected={drawerTab === "terminal"} onClick={() => { setTermMounted(true); setDrawerTab("terminal"); }}>
            <IconTerminal2 size={14} />터미널
          </button>
        </div>
        <h2>{target.title}</h2>
        {target.docPath && <small className="dv-mono">{target.docPath}</small>}
      </div>
      <div className="dv-chat-actions">
        {drawerTab === "chat" && <button
          type="button"
          className="dv-chat-clear-btn"
          onClick={() => setConfirmClear(v => !v)}
          disabled={sending || clearing || !canClearAny}
          aria-expanded={confirmClear}
          title="대화 기록과 연결된 AI 세션을 비웁니다"
        >
          <IconTrash size={14} /><span>대화 비우기</span>
        </button>}
        <button type="button" className="dv-chat-icon-btn" onClick={onClose} title="닫기" aria-label="패널 닫기"><IconX size={18} /></button>
      </div>
    </header>

    {termMounted && <div className="dv-term-wrap" hidden={drawerTab !== "terminal"}>
      <TerminalPane target={target} />
    </div>}

    {drawerTab === "chat" && <>

    <div className="dv-chat-bar">
      <div className="dv-seg" role="group" aria-label="AI 엔진 선택">
        <button type="button" aria-pressed={engine === "agy"} disabled={sending} onClick={() => setEngine("agy")}>Antigravity</button>
        <button type="button" aria-pressed={engine === "claude"} disabled={sending} onClick={() => setEngine("claude")}>Claude</button>
        <button type="button" aria-pressed={engine === "codex"} disabled={sending} onClick={() => setEngine("codex")}>Codex</button>
      </div>
      <div className="dv-chat-bar-right">
        {thread?.sessions[engine] && <span className="dv-chat-session" title="같은 단락에서 이전 대화를 이어갑니다"><IconCheck size={13} />연결</span>}
        <button
          type="button"
          className={"dv-chat-opt-btn" + (showOpts ? " is-open" : "") + (hasCustomOpts ? " is-custom" : "")}
          aria-expanded={showOpts}
          onClick={() => setShowOpts(v => !v)}
          title="모델·Effort·전문 에이전트 설정"
        >
          <IconAdjustmentsHorizontal size={14} /><span>설정</span>
        </button>
      </div>
    </div>

    {!showOpts && hasCustomOpts && <div className="dv-chat-active-opts">
      {curModel && <span>모델 <b>{curModel}</b></span>}
      {curEffort && <span>Effort <b>{curEffort}</b></span>}
      {selectedAgent && <span className="is-agent"><IconRobot size={12} />@{selectedAgent}</span>}
    </div>}

    {showOpts && <ChatSettingsPanel
      engine={engine}
      caps={caps}
      model={curModel}
      effort={curEffort}
      agent={selectedAgent}
      disabled={sending}
      onModel={v => setEnginePref({ model: v })}
      onEffort={v => setEnginePref({ effort: v })}
      onAgent={setSelectedAgent}
      onReset={() => { setEnginePref({ model: "", effort: "" }); setSelectedAgent(""); }}
    />}

    {confirmClear && <div className="dv-chat-confirm" role="region" aria-label="대화 비우기 확인">
      <p>대화 기록과 연결된 AI 세션을 비울까요?</p>
      <div className="dv-chat-confirm-actions">
        {canClearCurrent && <button type="button" className="is-danger" disabled={clearing} onClick={() => void clearThread("current")}>이 단락 비우기</button>}
        {(totalThreads > 1 || (!canClearCurrent && totalThreads > 0)) && <button type="button" className={canClearCurrent ? "is-danger-outline" : "is-danger"} disabled={clearing} onClick={() => void clearThread("all")}>전체 비우기 ({totalThreads}개)</button>}
        <button type="button" className="is-cancel" disabled={clearing} onClick={() => setConfirmClear(false)}>취소</button>
      </div>
    </div>}

    <div className="dv-chat-list" ref={listRef}>
      {loading && <p className="dv-chat-empty">대화 기록을 불러오는 중…</p>}
      {!loading && messages.length === 0 && <div className="dv-chat-intro">
        <p>보고 계신 <strong>{target.title}</strong> 원문을 기준으로 바로 묻거나 <code>zm-docs</code> 스킬로 검토·반영할 수 있습니다.</p>
        <div className="dv-chat-starters">
          {STARTERS.map(s => <button type="button" key={s} disabled={sending} onClick={() => void send(s)}>{s}</button>)}
        </div>
      </div>}
      {messages.map(m => <article key={m.id} className={"dv-msg is-" + m.role + (m.error ? " is-error" : "")}>
        <div className="dv-msg-meta">
          <span>{m.role === "user" ? "나" : ENGINE_LABEL[m.engine]}</span>
          <em className={"mode-" + m.mode}>{m.mode === "apply" ? "문서 반영" : "질문"}</em>
          {m.skill && <em className="meta-skill">/{m.skill}</em>}
          {m.agent && <em className="meta-agent">@{m.agent}</em>}
          {(m.model || m.effort) && <small className="meta-spec">{[m.model, m.effort].filter(Boolean).join(" · ")}</small>}
          {m.durationMs !== undefined && <small>{(m.durationMs / 1000).toFixed(1)}초</small>}
        </div>
        {m.role === "assistant"
          ? <div className="dv-msg-body"><Reader body={m.text} docs={docs} /></div>
          : <p className="dv-msg-user">{m.text}</p>}
        {m.changedFiles && m.changedFiles.length > 0 && <div className="dv-msg-files">
          <IconFileDiff size={14} />
          <div>
            <strong>로컬 문서 변경됨 (화면 자동 갱신)</strong>
            {m.changedFiles.map(f => <code key={f}>{f}</code>)}
          </div>
        </div>}
      </article>)}
      {sending && streamingText && <article className="dv-msg is-assistant is-streaming">
        <div className="dv-msg-meta">
          <span>{ENGINE_LABEL[engine]}</span>
          <em>실시간 응답</em>
          <small>{elapsed}초</small>
        </div>
        <div className="dv-msg-body"><Reader body={streamingText} docs={docs} /></div>
      </article>}
      {sending && <div className="dv-chat-busy" role="status">
        <div className="dv-chat-busy-text">
          <span>{ENGINE_LABEL[engine]}{selectedSkill ? ` (/${selectedSkill})` : ""}가 {!selectedAgent && mode === "apply" ? "문서를 수정" : "답변을 준비"}하는 중… {elapsed}초</span>
          {streamingStatus && <small className="dv-stream-status">{streamingStatus}</small>}
        </div>
        <button type="button" onClick={cancel}><IconPlayerStop size={14} />중단</button>
      </div>}
      {error && <p className="dv-chat-error" role="alert">{error}</p>}
    </div>

    <form className="dv-chat-form" onSubmit={e => { e.preventDefault(); void send(input); }}>
      {skillPopOpen && caps && <SkillPicker
        engine={engine}
        skills={caps.skills}
        selected={selectedSkill}
        fromSlash={Boolean(slashMatch)}
        slashQuery={slashQuery}
        onPick={pickSkill}
        onClose={() => { setShowSkills(false); if (slashMatch) setInput(""); }}
      />}
      <div className="dv-chat-modes">
        <div className="dv-seg" role="group" aria-label="요청 방식">
          <button type="button" aria-pressed={Boolean(selectedAgent) || mode === "ask"} disabled={sending} onClick={() => setMode("ask")}>
            <IconMessageCircle size={14} />질문
          </button>
          <button type="button" className="is-apply" aria-pressed={!selectedAgent && mode === "apply"} disabled={sending || Boolean(selectedAgent)} onClick={() => setMode("apply")} title={selectedAgent ? "전문 에이전트는 읽기 전용입니다" : "로컬 문서를 직접 수정합니다"}>
            <IconEdit size={14} />문서 반영
          </button>
        </div>
        <button
          type="button"
          className={"dv-skill-btn" + (selectedSkill ? " is-active" : "")}
          disabled={sending}
          aria-expanded={skillPopOpen}
          onClick={() => setShowSkills(v => !v)}
          title="zm-docs 및 현재 엔진 스킬 선택 (입력창에 / 입력으로도 열림)"
        >
          <IconSparkles size={14} />
          <span>{selectedSkill ? "/" + selectedSkill : `스킬 ${availableSkillCount || ""}`}</span>
        </button>
      </div>
      {activeSkillObj && <div className="dv-skill-chip">
        <div>
          <strong><IconSparkles size={13} />/{activeSkillObj.name}</strong>
          <small>{activeSkillObj.displayPath}</small>
        </div>
        <button type="button" disabled={sending} onClick={() => setSelectedSkill("")} aria-label="스킬 해제"><IconX size={14} /></button>
      </div>}
      {!selectedAgent && mode === "apply" && <p className="dv-chat-apply-note">로컬 문서를 직접 수정하고 화면을 바로 갱신합니다. Git 커밋·push는 하지 않습니다.</p>}
      {selectedAgent && <p className="dv-chat-agent-note">@{selectedAgent} 에이전트 활성화됨 — 읽기 전용 검토로 응답합니다.</p>}
      <div className="dv-chat-input">
        <textarea
          ref={boxRef}
          rows={3}
          disabled={sending}
          value={input}
          onChange={e => setInput(e.target.value)}
          onKeyDown={e => {
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              void send(input);
            }
          }}
          placeholder={selectedSkill
            ? `/${selectedSkill} 스킬로 요청할 내용을 적거나 바로 Enter…`
            : !selectedAgent && mode === "apply"
              ? "이 단락을 어떻게 고칠지 적어 주세요… (/ 로 스킬 선택)"
              : "궁금한 점을 물어보세요… (/ 로 스킬 선택, Enter 전송)"}
        />
        <button type="submit" className={"dv-chat-send" + (!selectedAgent && mode === "apply" ? " is-apply" : "")} disabled={sending || (!input.trim() && !selectedSkill)} aria-label="전송">
          <IconSend2 size={18} />
        </button>
      </div>
    </form>
    </>}
  </aside>;
}
