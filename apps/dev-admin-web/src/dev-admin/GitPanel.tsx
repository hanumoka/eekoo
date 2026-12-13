import { useEffect, useRef, useState } from "react";
import {
  IconCheck, IconCloudUpload, IconFileDiff, IconGitBranch, IconGitCommit,
  IconRefresh, IconShieldCheck, IconX,
} from "@tabler/icons-react";
import "./workbench.css";

type RepoId = "zm-docs" | "eekoo";
type GitFileEntry = { path: string; code: string; staged: boolean; untracked: boolean };
type RepoGitStatus = {
  id: RepoId;
  name: string;
  branch: string;
  ahead: number;
  behind: number;
  files: GitFileEntry[];
};

const HEADERS = { "X-ZM-View": "dev-admin" };

export function GitPanel({ onClose, onCommitted }: { onClose: () => void; onCommitted: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [repos, setRepos] = useState<RepoGitStatus[]>([]);
  const [activeRepo, setActiveRepo] = useState<RepoId>("zm-docs");
  const [selected, setSelected] = useState<Record<string, boolean>>({});
  const [activeFile, setActiveFile] = useState("");
  const [diffText, setDiffText] = useState("");
  const [diffLoading, setDiffLoading] = useState(false);
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState("");
  const [runDoctor, setRunDoctor] = useState(true);
  const [busy, setBusy] = useState<"" | "doctor" | "commit" | "push">("");
  const [doctorResult, setDoctorResult] = useState<{ ok: boolean; output: string; durationMs: number } | null>(null);
  const [notice, setNotice] = useState<{ ok: boolean; text: string; detail?: string } | null>(null);

  async function refresh() {
    setLoading(true);
    try {
      const res = await fetch("/dev-admin/git/status", { headers: HEADERS, cache: "no-store" });
      if (!res.ok) throw new Error("Git 상태를 읽지 못했습니다.");
      const data = await res.json() as { repos: RepoGitStatus[] };
      setRepos(data.repos);
      const firstDirty = data.repos.find(r => r.files.length > 0);
      if (firstDirty && !data.repos.find(r => r.id === activeRepo)?.files.length) {
        setActiveRepo(firstDirty.id);
      }
      setSelected(prev => {
        const next: Record<string, boolean> = {};
        for (const r of data.repos) {
          for (const f of r.files) {
            const k = `${r.id}:${f.path}`;
            next[k] = prev[k] ?? true;
          }
        }
        return next;
      });
    } catch (err) {
      setNotice({ ok: false, text: err instanceof Error ? err.message : "불러오기 실패" });
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
    void refresh();
    return () => { if (dialog?.open) dialog.close(); };
  }, []);

  const currentRepo = repos.find(r => r.id === activeRepo) ?? repos[0];
  const files = currentRepo?.files ?? [];

  useEffect(() => {
    if (!currentRepo) return;
    const first = currentRepo.files[0]?.path ?? "";
    if (!first) { setActiveFile(""); setDiffText(""); return; }
    if (!currentRepo.files.some(f => f.path === activeFile)) setActiveFile(first);
  }, [currentRepo, activeFile]);

  useEffect(() => {
    if (!currentRepo || !activeFile) { setDiffText(""); return; }
    let alive = true;
    setDiffLoading(true);
    fetch(`/dev-admin/git/diff?repo=${encodeURIComponent(currentRepo.id)}&path=${encodeURIComponent(activeFile)}`, {
      headers: HEADERS, cache: "no-store",
    })
      .then(r => r.json() as Promise<{ diff?: string; error?: string }>)
      .then(d => { if (alive) setDiffText(d.diff ?? d.error ?? ""); })
      .catch(() => { if (alive) setDiffText("diff를 불러오지 못했습니다."); })
      .finally(() => { if (alive) setDiffLoading(false); });
    return () => { alive = false; };
  }, [currentRepo?.id, activeFile]);

  const checkedFiles = files.filter(f => selected[`${activeRepo}:${f.path}`]).map(f => f.path);

  async function handleDoctor() {
    setBusy("doctor");
    setNotice(null);
    try {
      const res = await fetch("/dev-admin/git/doctor", { method: "POST", headers: HEADERS });
      const data = await res.json() as { ok: boolean; output: string; durationMs: number; error?: string };
      setDoctorResult({ ok: Boolean(data.ok), output: data.output || data.error || "", durationMs: data.durationMs ?? 0 });
    } catch (err) {
      setDoctorResult({ ok: false, output: err instanceof Error ? err.message : "실행 실패", durationMs: 0 });
    } finally {
      setBusy("");
    }
  }

  async function handleCommit(push: boolean) {
    if (!checkedFiles.length || !message.trim() || busy) return;
    setBusy(push ? "push" : "commit");
    setNotice(null);
    try {
      const res = await fetch("/dev-admin/git/commit", {
        method: "POST",
        headers: { ...HEADERS, "Content-Type": "application/json" },
        body: JSON.stringify({
          repo: activeRepo,
          files: checkedFiles,
          message: message.trim(),
          push,
          runDoctor: activeRepo === "zm-docs" ? runDoctor : false,
        }),
      });
      const data = await res.json() as {
        ok?: boolean; sha?: string; pushed?: boolean; pushError?: string;
        error?: string; output?: string;
      };
      if (!res.ok || !data.ok) {
        setNotice({ ok: false, text: data.error ?? "커밋에 실패했습니다.", detail: data.output });
        return;
      }
      if (push && !data.pushed) {
        setNotice({ ok: false, text: `커밋(${data.sha})은 완료했지만 Push에 실패했습니다.`, detail: data.pushError });
      } else {
        setNotice({
          ok: true,
          text: `${activeRepo} ${data.sha} ${data.pushed ? "커밋 및 Push 완료" : "커밋 완료"} (${checkedFiles.length}개 파일)`,
        });
        setMessage("");
      }
      onCommitted();
      await refresh();
    } catch (err) {
      setNotice({ ok: false, text: err instanceof Error ? err.message : "요청 실패" });
    } finally {
      setBusy("");
    }
  }

  function renderDiff(text: string) {
    return text.split("\n").map((line, i) => {
      const cls = line.startsWith("+") && !line.startsWith("+++")
        ? "is-add"
        : line.startsWith("-") && !line.startsWith("---")
          ? "is-del"
          : line.startsWith("@@")
            ? "is-hunk"
            : "";
      return <div key={i} className={"dv-diff-line " + cls}>{line || " "}</div>;
    });
  }

  return <dialog ref={ref} className="dv-git-modal" onCancel={e => { e.preventDefault(); onClose(); }}
    onClick={e => { if (e.target === ref.current) onClose(); }} aria-label="Git 변경 확인 및 커밋">
    <div className="dv-git-box">
      <header className="dv-git-head">
        <div>
          <h2><IconFileDiff size={19} />Git 변경 확인 · 커밋</h2>
          <p>선택한 파일만 명시 경로(`git commit -- &lt;파일&gt;`)로 안전하게 커밋합니다.</p>
        </div>
        <div className="dv-git-head-actions">
          <button type="button" className="dv-git-btn" disabled={loading || Boolean(busy)} onClick={() => void refresh()}>
            <IconRefresh size={15} />새로고침
          </button>
          <button type="button" className="dv-git-close" onClick={onClose} aria-label="닫기"><IconX size={18} /></button>
        </div>
      </header>

      <div className="dv-git-tabs">
        {repos.map(r => <button
          key={r.id}
          type="button"
          className={activeRepo === r.id ? "is-active" : ""}
          onClick={() => { setActiveRepo(r.id); setNotice(null); }}
        >
          <IconGitBranch size={14} />
          <strong>{r.name}</strong>
          <small>{r.branch}{r.ahead > 0 ? ` ↑${r.ahead}` : ""}</small>
          <b>{r.files.length}</b>
        </button>)}
        {activeRepo === "zm-docs" && <button
          type="button"
          className="dv-git-doctor-btn"
          disabled={Boolean(busy)}
          onClick={() => void handleDoctor()}
        >
          <IconShieldCheck size={15} />
          {busy === "doctor" ? "doctor.py 검사 중…" : "doctor.py --check 실행"}
        </button>}
      </div>

      {doctorResult && <div className={"dv-git-banner " + (doctorResult.ok ? "is-ok" : "is-err")}>
        <div className="dv-git-banner-head">
          <strong>{doctorResult.ok ? "doctor.py --check 통과" : "doctor.py --check 실패"}</strong>
          <small>{(doctorResult.durationMs / 1000).toFixed(1)}초</small>
        </div>
        {doctorResult.output && <pre>{doctorResult.output}</pre>}
      </div>}

      {notice && <div className={"dv-git-banner " + (notice.ok ? "is-ok" : "is-err")}>
        <div className="dv-git-banner-head"><strong>{notice.text}</strong></div>
        {notice.detail && <pre>{notice.detail}</pre>}
      </div>}

      <div className="dv-git-body">
        <aside className="dv-git-files">
          <div className="dv-git-files-head">
            <span>변경 파일 ({files.length})</span>
            {files.length > 0 && <button type="button" onClick={() => {
              const allChecked = checkedFiles.length === files.length;
              setSelected(prev => {
                const next = { ...prev };
                for (const f of files) next[`${activeRepo}:${f.path}`] = !allChecked;
                return next;
              });
            }}>{checkedFiles.length === files.length ? "전체 해제" : "전체 선택"}</button>}
          </div>
          {loading && <p className="dv-git-empty">불러오는 중…</p>}
          {!loading && files.length === 0 && <p className="dv-git-empty"><IconCheck size={15} />변경된 파일이 없습니다.</p>}
          <div className="dv-git-file-list">
            {files.map(f => {
              const key = `${activeRepo}:${f.path}`;
              return <div key={f.path} className={"dv-git-file" + (activeFile === f.path ? " is-active" : "")}>
                <input
                  type="checkbox"
                  checked={Boolean(selected[key])}
                  onChange={e => setSelected(prev => ({ ...prev, [key]: e.target.checked }))}
                  aria-label={f.path}
                />
                <button type="button" onClick={() => setActiveFile(f.path)} title={f.path}>
                  <em className={f.untracked ? "is-new" : ""}>{f.code}</em>
                  <span>{f.path}</span>
                </button>
              </div>;
            })}
          </div>
        </aside>

        <section className="dv-git-diff">
          <div className="dv-git-diff-head">
            <code>{activeFile || "파일을 선택하면 변경 내용을 표시합니다."}</code>
          </div>
          <div className="dv-git-diff-code">
            {diffLoading ? <p className="dv-git-empty">diff 읽는 중…</p> : activeFile ? renderDiff(diffText) : null}
          </div>
        </section>
      </div>

      <footer className="dv-git-foot">
        <input
          type="text"
          value={message}
          disabled={Boolean(busy) || checkedFiles.length === 0}
          onChange={e => setMessage(e.target.value)}
          placeholder={checkedFiles.length ? `커밋 메시지 입력 (${checkedFiles.length}개 파일 선택됨)…` : "커밋할 파일을 선택하세요"}
        />
        {activeRepo === "zm-docs" && <label className="dv-git-check">
          <input type="checkbox" checked={runDoctor} onChange={e => setRunDoctor(e.target.checked)} />
          <span>커밋 전 doctor.py 검사</span>
        </label>}
        <button
          type="button"
          className="dv-git-btn"
          disabled={Boolean(busy) || !checkedFiles.length || !message.trim()}
          onClick={() => void handleCommit(false)}
        >
          <IconGitCommit size={15} />{busy === "commit" ? "커밋 중…" : "커밋"}
        </button>
        <button
          type="button"
          className="dv-git-btn is-primary"
          disabled={Boolean(busy) || !checkedFiles.length || !message.trim()}
          onClick={() => void handleCommit(true)}
        >
          <IconCloudUpload size={15} />{busy === "push" ? "Push 중…" : "커밋 + Push"}
        </button>
      </footer>
    </div>
  </dialog>;
}
