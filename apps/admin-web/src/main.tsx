import { lazy, Suspense, useCallback, useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import type { UserView } from "@zm/platform-contracts";
import { api, ApiError, errorMessage, setCsrf } from "@zm/api-client";
import { OperatorPage } from "./OperatorPage";
import { paths } from "@zm/ui/router";
import type { RunAction } from "@zm/ui/types";
import "@zm/design-system/styles.css";
import "@zm/design-system/design.css";
const AdminPreview = lazy(() => import("./preview/AdminPreview"));

function Admin(): React.JSX.Element {
  const [user, setUser] = useState<UserView | null>(null);
  const [ready, setReady] = useState(false);
  const [revision, setRevision] = useState(0);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const request = useRef(0);
  const acting = useRef(false);
  const refresh = useCallback(async (): Promise<void> => {
    const sequence = ++request.current;
    let current: UserView | null = null;
    try {
      current = await api<UserView>("/me");
    } catch (cause) {
      if (sequence !== request.current) return;
      if (!(cause instanceof ApiError && cause.status === 401)) setError(errorMessage(cause));
    }
    if (sequence !== request.current) return;
    setCsrf(current?.csrf ?? "");
    setUser(current);
    setReady(true);
    setRevision(value => value + 1);
  }, []);
  useEffect(() => {
    void refresh();
    const onFocus = (): void => { if (!document.hidden) void refresh(); };
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onFocus);
    return () => {
      request.current += 1;
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onFocus);
    };
  }, [refresh]);
  const run: RunAction = async (action, success) => {
    if (acting.current) return;
    acting.current = true;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      await action();
      setMessage(success ?? "");
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      await refresh();
      acting.current = false;
      setBusy(false);
    }
  };
  const roles = ["roles","rights"].includes(new URLSearchParams(location.search).get("section")??"");
  return <div className={roles ? "community managing-roles" : "community"}>
    <a className="skip-link" href="#admin-main">본문으로 건너뛰기</a>
    <header className="community-header"><a className="community-logo" href="/admin/"><img src={import.meta.env.BASE_URL + "showcase/mark.png"} alt="" />Eekoo Admin</a>
      <div className="community-account"><a href={paths.adminPreview()}>Admin 시안</a><a href="/">클라이언트 웹</a>
        {["localhost", "127.0.0.1", "[::1]"].includes(location.hostname) && <a href="/dev-admin">개발 문서</a>}
        {user && <button type="button" className="small" disabled={busy} onClick={() => void run(() => api("/logout", "POST", {}))}>로그아웃</button>}
      </div>
    </header>
    <main className="community-main" id="admin-main">
      {error && <p role="alert" className="notice error">{error}</p>}
      {message && user?.operator && <p role="status" className="notice success">{message}</p>}
      <OperatorPage key={user?.id ?? "guest"} user={user} ready={ready} busy={busy} revision={revision} run={run} />
    </main>
  </div>;
}

const preview = new URLSearchParams(location.search).get("preview");
createRoot(document.getElementById("root")!).render(preview === null ? <Admin /> :
  <Suspense fallback={<div className="zm" role="status">화면을 불러오는 중…</div>}>
    <AdminPreview page={preview} />
  </Suspense>);
