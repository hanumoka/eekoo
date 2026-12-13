import { useEffect, useRef, useState } from "react";
import type { AppManifest, AppSessionView, UserView } from "@zm/platform-contracts";
import { api, ApiError, errorMessage } from "@zm/api-client";
import { AppRunner } from "./AppRunner";
import { Link, navigate, paths } from "@zm/ui/router";
import type { RunAction } from "@zm/ui/types";
import "@zm/design-system/community.css";
interface Consent {
  fingerprint: string;
  manifest: AppManifest;
  accepted: boolean;
}
const permissionLabels: Record<AppManifest["permissions"][number], string> = {
  "local-storage": "이 기기에 게임 데이터 저장",
  "cloud-storage": "Eekoo 서버에 개인 데이터 저장 · 같은 계정의 다른 기기에서 조회",
  "app-identity": "이 게임 전용 사용자 식별자",
  "external-api": "제작자의 외부 서버 이용",
};
/** Closes a play session without waiting; the server also expires it. */
function closeSession(id: string): void {
  void api(`/app-sessions/${id}`, "DELETE").catch(() => undefined);
}
/**
 * Full-page play (zm-docs DEC-0231): the server checks login, account, game and version before
 * it issues a run session. Reuses the sandboxed runner and the first-run consent of the store.
 */
export function GamePlay({
  id,
  user,
  ready,
  busy,
  run,
  revision,
  onClosed,
}: {
  id: string;
  user: UserView | null;
  ready: boolean;
  busy: boolean;
  run: RunAction;
  revision: number;
  onClosed: (message: string) => void;
}): React.JSX.Element {
  const [consent, setConsent] = useState<Consent | null>(null);
  const [session, setSession] = useState<AppSessionView | null>(null);
  const [failure, setFailure] = useState("");
  const started = useRef(false);
  const mounted = useRef(false);
  const closeTimer = useRef<number | undefined>(undefined);
  const userId = user?.id;
  const blocked = user?.status !== "active" || user.requiresReauth;
  useEffect(() => {
    mounted.current = true;
    return (): void => { mounted.current = false; };
  }, []);
  // Non-members are sent to login and come back to the game page (DEC-0231 3).
  useEffect(() => {
    if (ready && !userId) navigate(paths.login(paths.game(id)), true);
  }, [ready, userId, id]);
  useEffect(() => {
    if (!userId || blocked || started.current) return;
    // The ref keeps StrictMode's effect replay from starting a second session.
    started.current = true;
    void (async (): Promise<void> => {
      try {
        const requirement = await api<Consent>(`/apps/${encodeURIComponent(id)}/consent`);
        if (!requirement.accepted) {
          if (mounted.current) setConsent(requirement);
          return;
        }
        const created = await api<AppSessionView>("/app-sessions", "POST", { appId: id, expectedUserId: userId });
        if (mounted.current) setSession(created);
        else closeSession(created.id);
      } catch (e) {
        if (!mounted.current) return;
        setFailure(e instanceof ApiError && [400, 403, 404].includes(e.status)
          ? "이 게임은 지금 플레이할 수 없습니다."
          : errorMessage(e));
      }
    })();
  }, [userId, blocked, id]);
  // Leaving the page (link, browser back) ends the session. The timer survives StrictMode's replay.
  useEffect(() => {
    if (!session) return;
    window.clearTimeout(closeTimer.current);
    const sessionId = session.id;
    return (): void => {
      closeTimer.current = window.setTimeout(() => closeSession(sessionId), 0);
    };
  }, [session]);
  if (!user) return <p role="status">로그인 화면으로 이동합니다…</p>;
  if (blocked)
    return <section className="play-message"><p className="error-text">지금 계정 상태로는 플레이할 수 없습니다.</p><Link to={paths.account()}>내 계정 확인</Link></section>;
  if (failure)
    return <section className="play-message"><p role="alert" className="error-text">{failure}</p><Link to={paths.game(id)}>게임 소개로</Link></section>;
  if (session)
    return <AppRunner session={session} user={user} authorizationRevision={revision} closeLabel="게임 닫고 소개로"
      onClose={reason => {
        setSession(null);
        navigate(paths.game(id), true);
        // A revoked run grant (owner deleted the game, operator stop, account change) closes the
        // play area; the notice says so on the game page (DEC-0258 4).
        onClosed(reason === "앱을 종료했습니다." ? "게임을 닫았습니다."
          : reason === "앱 실행 권한이 종료되어 앱을 닫았습니다." ? "이 게임을 더 이상 플레이할 수 없어 닫았습니다." : reason);
      }} />;
  if (consent)
    return (
      <section className="consent-panel play-consent" aria-labelledby="consent-title">
        <h1 id="consent-title">{consent.manifest.name} · 처음 플레이하기 전에 확인해 주세요</h1>
        <p>이 게임에 아래 기능을 허용합니다. 이름과 이메일, 로그인 제공자 정보는 전달하지 않습니다.</p>
        {consent.manifest.permissions.length ? (
          <ul>{consent.manifest.permissions.map(permission => <li key={permission}>{permissionLabels[permission]}</li>)}</ul>
        ) : <p className="muted">이 게임은 따로 허용할 기능이 없습니다.</p>}
        {consent.manifest.privacyNotice && <p className="privacy-notice">{consent.manifest.privacyNotice}</p>}
        {consent.manifest.apiOrigins.length > 0 && (
          <>
            <h2>연결하는 외부 서버</h2>
            <ul>{consent.manifest.apiOrigins.map(origin => <li key={origin}>{origin}</li>)}</ul>
          </>
        )}
        <div className="actions">
          <button type="button" className="primary" disabled={busy} onClick={() => {
            void run(async () => {
              await api(`/me/app-consents/${encodeURIComponent(id)}`, "PUT", { fingerprint: consent.fingerprint });
              const created = await api<AppSessionView>("/app-sessions", "POST", { appId: id, expectedUserId: user.id });
              if (!mounted.current) return closeSession(created.id);
              setConsent(null);
              setSession(created);
            });
          }}>동의하고 플레이</button>
          <Link to={paths.game(id)} className="button">취소</Link>
        </div>
      </section>
    );
  return <p role="status">플레이를 준비하고 있습니다…</p>;
}
