import { useEffect, useRef, useState } from "react";
import { FitAddon } from "@xterm/addon-fit";
import { Terminal } from "@xterm/xterm";
import "@xterm/xterm/css/xterm.css";
import {
  IconCornerDownRight, IconPlus, IconTerminal2, IconTrash,
} from "@tabler/icons-react";
import type { ChatTarget } from "./ChatDrawer";
import "./workbench.css";

export type TerminalPreset = "pwsh" | "agy" | "claude" | "codex";
export type TerminalCwd = "zm-docs" | "eekoo";

type TermSessionInfo = {
  id: string;
  preset: TerminalPreset;
  cwdId: TerminalCwd;
  title: string;
  alive: boolean;
  exitCode?: number;
};

type SidecarInfo = { ok: boolean; port: number; token: string };

const HEADERS = { "X-ZM-View": "dev-admin" };

export function TerminalPane({ target }: { target: ChatTarget }) {
  const hostRef = useRef<HTMLDivElement>(null);
  const termRef = useRef<Terminal | null>(null);
  const fitRef = useRef<FitAddon | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const [sidecar, setSidecar] = useState<SidecarInfo | null>(null);
  const [sessions, setSessions] = useState<TermSessionInfo[]>([]);
  const [activeId, setActiveId] = useState("");
  const [preset, setPreset] = useState<TerminalPreset>("claude");
  const [cwdId, setCwdId] = useState<TerminalCwd>("zm-docs");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function ensureSidecar(): Promise<SidecarInfo> {
    if (sidecar?.ok) return sidecar;
    const res = await fetch("/dev-admin/sidecar-info", { headers: HEADERS, cache: "no-store" });
    const data = await res.json() as SidecarInfo & { error?: string };
    if (!res.ok || !data.ok) throw new Error(data.error ?? "로컬 터미널 사이드카를 시작하지 못했습니다.");
    setSidecar(data);
    return data;
  }

  async function refreshSessions(info: SidecarInfo) {
    const res = await fetch("/dev-admin/sidecar/sessions", {
      headers: { "X-ZM-Sidecar-Token": info.token },
      cache: "no-store",
    });
    if (!res.ok) throw new Error("터미널 세션 목록 조회 실패");
    const data = await res.json() as { sessions: TermSessionInfo[] };
    setSessions(data.sessions);
    if (!activeId && data.sessions[0]) setActiveId(data.sessions[0].id);
    return data.sessions;
  }

  useEffect(() => {
    let alive = true;
    ensureSidecar()
      .then(info => alive ? refreshSessions(info) : [])
      .catch(err => { if (alive) setError(err instanceof Error ? err.message : "사이드카 연결 실패"); });
    return () => { alive = false; };
  }, []);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const term = new Terminal({
      cursorBlink: true,
      fontFamily: '"JetBrains Mono", "Cascadia Mono", Consolas, monospace',
      fontSize: 13,
      lineHeight: 1.32,
      theme: {
        background: "#13141a",
        foreground: "#e8e8f0",
        cursor: "#c7b7ff",
        selectionBackground: "#3f3761",
        black: "#1b1c24",
        red: "#f08a94",
        green: "#8adbb3",
        yellow: "#f7c77e",
        blue: "#9bcbf5",
        magenta: "#c7b7ff",
        cyan: "#8ee0e0",
        white: "#e8e8f0",
      },
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(host);
    fit.fit();
    termRef.current = term;
    fitRef.current = fit;

    const disposable = term.onData(data => {
      const ws = wsRef.current;
      if (ws && ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: "input", data }));
      }
    });

    let resizeTimer: number | null = null;
    const observer = new ResizeObserver(() => {
      if (resizeTimer) window.clearTimeout(resizeTimer);
      resizeTimer = window.setTimeout(() => {
        fit.fit();
        const ws = wsRef.current;
        if (ws && ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: "resize", cols: term.cols, rows: term.rows }));
        }
      }, 60);
    });
    observer.observe(host);

    return () => {
      if (resizeTimer) window.clearTimeout(resizeTimer);
      observer.disconnect();
      disposable.dispose();
      term.dispose();
      termRef.current = null;
      fitRef.current = null;
    };
  }, []);

  useEffect(() => {
    const term = termRef.current;
    if (!sidecar?.ok || !activeId || !term) return;
    term.reset();
    const proto = location.protocol === "https:" ? "wss:" : "ws:";
    const wsUrl = `${proto}//${location.host}/dev-admin/sidecar/ws/${encodeURIComponent(activeId)}?token=${encodeURIComponent(sidecar.token)}`;
    const ws = new WebSocket(wsUrl);
    wsRef.current = ws;

    ws.onopen = () => {
      fitRef.current?.fit();
      ws.send(JSON.stringify({ type: "resize", cols: term.cols, rows: term.rows }));
      term.focus();
    };
    ws.onmessage = ev => {
      try {
        const msg = JSON.parse(String(ev.data)) as { type?: string; data?: string; exitCode?: number };
        if ((msg.type === "data" || msg.type === "replay") && typeof msg.data === "string") {
          term.write(msg.data);
        } else if (msg.type === "exit") {
          term.writeln(`\r\n\x1b[90m[프로세스 종료: 코드 ${msg.exitCode ?? 0}]\x1b[0m`);
          void refreshSessions(sidecar);
        }
      } catch { /* ignore */ }
    };
    ws.onerror = () => setError("터미널 WebSocket 연결이 끊어졌습니다.");

    return () => {
      wsRef.current = null;
      ws.close();
    };
  }, [sidecar?.token, activeId]);

  async function startSession(p: TerminalPreset = preset, c: TerminalCwd = cwdId) {
    setBusy(true);
    setError("");
    try {
      const info = await ensureSidecar();
      fitRef.current?.fit();
      const cols = termRef.current?.cols ?? 100;
      const rows = termRef.current?.rows ?? 28;
      const res = await fetch("/dev-admin/sidecar/sessions", {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-ZM-Sidecar-Token": info.token },
        body: JSON.stringify({ preset: p, cwdId: c, cols, rows }),
      });
      const data = await res.json() as { session?: TermSessionInfo; error?: string };
      if (!res.ok || !data.session) throw new Error(data.error ?? "터미널 세션 시작 실패");
      await refreshSessions(info);
      setActiveId(data.session.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : "터미널 시작 실패");
    } finally {
      setBusy(false);
    }
  }

  async function closeSession(id: string) {
    if (!sidecar) return;
    await fetch(`/dev-admin/sidecar/sessions/${encodeURIComponent(id)}`, {
      method: "DELETE",
      headers: { "X-ZM-Sidecar-Token": sidecar.token },
    });
    const rest = await refreshSessions(sidecar);
    if (activeId === id) setActiveId(rest[0]?.id ?? "");
  }

  function sendTargetContext() {
    const ws = wsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    const text = `[Eekoo Dev Admin 대상] ${target.title}` + (target.docPath ? ` (${target.docPath})` : "") + " — ";
    ws.send(JSON.stringify({ type: "input", data: text }));
    termRef.current?.focus();
  }

  return <div className="dv-term">
    <div className="dv-term-bar">
      <select value={preset} disabled={busy} onChange={e => setPreset(e.target.value as TerminalPreset)} aria-label="실행 도구">
        <option value="claude">Claude Code</option>
        <option value="agy">Antigravity CLI</option>
        <option value="codex">Codex CLI</option>
        <option value="pwsh">PowerShell</option>
      </select>
      <select value={cwdId} disabled={busy} onChange={e => setCwdId(e.target.value as TerminalCwd)} aria-label="작업 폴더">
        <option value="zm-docs">zm-docs</option>
        <option value="eekoo">eekoo</option>
      </select>
      <button type="button" className="dv-term-new-btn" disabled={busy} onClick={() => void startSession()}>
        <IconPlus size={14} />{busy ? "시작 중…" : "새 세션"}
      </button>
    </div>

    {sessions.length > 0 && <div className="dv-term-tabs">
      {sessions.map(s => <div key={s.id} className={"dv-term-tab" + (activeId === s.id ? " is-active" : "") + (!s.alive ? " is-dead" : "")}>
        <button type="button" className="dv-term-tab-pick" onClick={() => setActiveId(s.id)}>
          <IconTerminal2 size={13} /><span>{s.title}</span>
        </button>
        <button type="button" className="dv-term-tab-del" onClick={() => void closeSession(s.id)} title="세션 종료" aria-label="세션 종료">
          <IconTrash size={12} />
        </button>
      </div>)}
    </div>}

    <div className="dv-term-context">
      <span>현재 단락: <strong>{target.title}</strong></span>
      <button type="button" disabled={!activeId} onClick={sendTargetContext} title="현재 보고 있는 단락 제목과 경로를 터미널 입력에 붙여 넣습니다">
        <IconCornerDownRight size={13} />터미널에 넣기
      </button>
    </div>

    {error && <p className="dv-chat-error dv-term-err" role="alert">{error}</p>}

    <div className="dv-term-stage">
      <div ref={hostRef} className="dv-term-canvas" />
      {!activeId && <div className="dv-term-empty">
        <IconTerminal2 size={28} />
        <p>독립 로컬 사이드카(<code>127.0.0.1:4319</code>)에서 실제 CLI 터미널을 띄웁니다.</p>
        <p className="dv-term-sub">Dev Admin 서버가 재시작돼도 실행 중인 터미널 세션이 유지됩니다.</p>
        <div className="dv-term-quick">
          <button type="button" disabled={busy} onClick={() => void startSession("claude", "zm-docs")}>Claude Code 시작</button>
          <button type="button" disabled={busy} onClick={() => void startSession("agy", "zm-docs")}>Antigravity 시작</button>
          <button type="button" disabled={busy} onClick={() => void startSession("codex", "zm-docs")}>Codex 시작</button>
          <button type="button" disabled={busy} onClick={() => void startSession("pwsh", "eekoo")}>PowerShell (eekoo)</button>
        </div>
      </div>}
    </div>
  </div>;
}
