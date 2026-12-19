import { useEffect, useState } from "react";
import type { AppSessionView, GameReviewSettingView, UserView } from "@zm/platform-contracts";
import { api, errorMessage } from "@zm/api-client";
import { AppRunner } from "./AppRunner";
import { Empty, Field, Status } from "@zm/ui/components";
import { Link, currentPath, paths } from "@zm/ui/router";
import type { AppVersion, ManagedApp, RunAction } from "@zm/ui/types";
import { VersionPreview } from "./VersionPreview";
import { MakerRights } from "./Rights";
import { CreditList } from "./GameCredits";
import { StudioRelease, VersionNotes } from "./StudioRelease";
import { GamePageImages } from "./GamePageImages";
import { GAME_TEXT_MAX } from "@zm/platform-contracts";
const checking = ["pending", "queued", "running"];
/**
 * The owner's games (zm-docs DEC-0252, S14, DEC-0274 step 4): each version's state, preview of
 * unpublished versions by the owner only, direct publication while review is off, unpublish and
 * publish again (DEC-0257, DEC-0259), game info edit (DEC-0259), immediate delete (DEC-0258), the
 * operator's stop reason (DEC-0255) and the game page items: controls, cover, screenshots and each
 * version's update notes (DEC-0268).
 */
export function MyGames({
  user,
  revision,
  busy,
  run,
}: {
  user: UserView | null;
  revision: number;
  busy: boolean;
  run: RunAction;
}): React.JSX.Element {
  const [games, setGames] = useState<ManagedApp[] | null>(null);
  const [reviewOn, setReviewOn] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [preview, setPreview] = useState<AppSessionView | null>(null);
  const [notice, setNotice] = useState("");
  const [refresh, reload] = useState(0);
  const userId = user?.id;
  const active = user?.status === "active" && !user.requiresReauth;
  useEffect(() => {
    if (!userId || !active) return;
    let current = true;
    void Promise.all([
      api<ManagedApp[]>("/developer/apps"),
      api<GameReviewSettingView>("/developer/game-version-review"),
    ]).then(([apps, review]) => {
      if (!current) return;
      setGames(apps);
      setReviewOn(review.enabled);
      setLoadError("");
    }).catch(e => { if (current) setLoadError(errorMessage(e)); });
    return (): void => { current = false; };
  }, [userId, active, revision, refresh]);
  if (!user)
    return <Empty><Link to={paths.login(currentPath())} className="button primary">로그인하고 내 게임 보기</Link></Empty>;
  if (!active) return <p className="error-text">지금 계정 상태로는 게임을 관리할 수 없습니다. 내 계정에서 확인해 주세요.</p>;
  if (preview)
    return <AppRunner session={preview} user={user} authorizationRevision={revision} closeLabel="확인 끝내기"
      onClose={reason => {
        setNotice(reason); setPreview(null); setGames(null); reload(n=>n+1);
      }} />;
  return (
    <>
      <div className="community-title with-action">
        <div>
          <h1>내 게임</h1>
          <p>
            개인 게임은 나만, 팀 게임은 관리자와 내부 참여자가 공개 전에 시험할 수 있습니다.{" "}
            {reviewOn
              ? "지금은 운영자 검수가 켜져 있어 승인된 버전만 공개할 수 있습니다."
              : "검사를 통과한 버전은 운영자 승인 없이 바로 공개할 수 있습니다."}
          </p>
        </div>
        <Link to={paths.newGame()} className="button primary">새 게임 올리기</Link>
      </div>
      {notice && <p role="status">{notice}</p>}
      {loadError && <p role="alert" className="error-text">{loadError}</p>}
      {games === null ? (
        !loadError && <p role="status">내 게임을 불러오고 있습니다…</p>
      ) : games.length === 0 ? (
        <Empty>아직 올린 게임이 없습니다. 「새 게임 올리기」로 첫 게임을 올려 보세요.</Empty>
      ) : (
        <ul className="my-games">
          {games.map(game => (
            <li key={game.id+String(game.previewOnly)+String(game.studioAdmin)}>
              <MyGame game={game} reviewOn={reviewOn} revision={revision} busy={busy} run={run} onPreview={setPreview} />
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
function gameState(game: ManagedApp): string {
  if (game.closed) return "종료됨";
  if (game.availability !== "allowed") return "운영자가 중지함";
  if (game.published) return "공개 중";
  return game.currentVersionId ? "공개 중단됨" : "공개 전";
}
function MyGame({
  game,
  reviewOn,
  revision,
  busy,
  run,
  onPreview,
}: {
  game: ManagedApp;
  reviewOn: boolean;
  revision: number;
  busy: boolean;
  run: RunAction;
  onPreview: (session: AppSessionView) => void;
}): React.JSX.Element {
  const [versions, setVersions] = useState<AppVersion[]>([]);
  const [loadError, setLoadError] = useState("");
  const [tick, setTick] = useState(0);
  const [panel, setPanel] = useState<"none" | "info" | "images" | "delete">("none");
  const [deleteConfirmed, setDeleteConfirmed] = useState(false);
  const stopped = game.availability !== "allowed";
  const canManage = !game.previewOnly;
  const admin = !game.studioProjectId || game.studioAdmin;
  const current = versions.find(v=>v.id===game.currentVersionId);
  const unpublished = !game.published && Boolean(game.currentVersionId);
  useEffect(() => {
    let current = true;
    void api<AppVersion[]>(`/developer/apps/${game.id}/versions`)
      .then(result => { if (current) { setVersions(result); setLoadError(""); } })
      .catch(e => { if (current) setLoadError(errorMessage(e)); });
    return (): void => { current = false; };
  }, [game.id, revision, tick]);
  // Refresh while the bundle check is still running.
  const pending = versions.some(version => checking.includes(version.validationStatus));
  useEffect(() => {
    if (!pending) return;
    const timer = setTimeout(() => setTick(value => value + 1), 2000);
    return (): void => clearTimeout(timer);
  }, [pending, tick]);
  return (
    <article className="my-game" aria-labelledby={`game-${game.id}`}>
      {game.studioProjectId && <p className="sg-studio">
        <Link to={paths.project(game.studioProjectId)}>{game.studioName}</Link> · {admin?"관리자":canManage?"공개 담당자":"시험 참여자"}
      </p>}
      <header className="my-game-heading">
        <h2 id={`game-${game.id}`}>{game.name}</h2>
        <span className={`game-state${stopped ? " is-stopped" : ""}`}>{gameState(game)}</span>
        {game.published && !stopped && !game.closed && <Link to={paths.game(game.id)}>게임 소개 보기</Link>}
        {canManage && !game.closed && <Link to={paths.newVersion(game.id)} className="button small">새 버전 올리기</Link>}
      </header>
      {stopped && !game.closed && (
        <div className="notice error stop-notice">
          <p><strong>운영자가 이 게임을 중지했습니다.</strong> 목록과 소개에 나오지 않고 플레이할 수 없습니다. 중지는 운영자만 풀 수 있습니다.</p>
          {game.stopReason && <p>중지 사유: <span className="preserve-lines">{game.stopReason}</span></p>}
          {canManage && <p>중지된 동안에도 게임 정보를 고치고 새 버전을 올릴 수 있지만, 중지가 풀리기 전에는 공개되지 않습니다.</p>}
        </div>
      )}
      {canManage && !game.closed && <MakerRights app={game.id} busy={busy} run={run} revision={revision}/>}
      {unpublished && !game.closed && (
        <p className="notice">공개를 중단한 게임입니다. 목록에서 빠져 있고 공유 주소에는 「이용할 수 없는 게임입니다」만 보입니다.
          게임과 버전, 플레이한 사람의 저장 데이터는 그대로 있습니다.</p>
      )}
      {canManage && !game.closed && (
        <div className="actions game-actions">
          {game.published && (
            <button type="button" disabled={busy} onClick={() => {
              void run(() => api(`/developer/apps/${game.id}/publication`, "PUT", { published: false, revision: game.revision }),
                `「${game.name}」의 공개를 중단했습니다. 새로 플레이할 수 없고, 이미 하던 판은 끝날 때까지 둡니다.`);
            }}>공개 중단</button>
          )}
          {unpublished && game.studioProjectId && current && <StudioRelease key={game.revision}
            game={game} version={current} run={run} busy={busy} resume disabled={stopped} />}
          {unpublished && !game.studioProjectId && (
            <button type="button" className="primary" disabled={busy || stopped} onClick={() => {
              void run(() => api(`/developer/apps/${game.id}/publication`, "PUT", { published: true, revision: game.revision }),
                `「${game.name}」을 다시 공개했습니다.`);
            }}>다시 공개 (버전 {versions.find(version => version.id === game.currentVersionId)?.manifest?.version ?? "?"})</button>
          )}
          <button type="button" aria-expanded={panel === "info"} disabled={busy}
            onClick={() => setPanel(panel === "info" ? "none" : "info")}>게임 정보 수정</button>
          <button type="button" aria-expanded={panel === "images"} disabled={busy}
            onClick={() => setPanel(panel === "images" ? "none" : "images")}>소개 그림 관리</button>
          {admin && <button type="button" className="danger" aria-expanded={panel === "delete"} disabled={busy}
            onClick={() => { setDeleteConfirmed(false); setPanel(panel === "delete" ? "none" : "delete"); }}>게임 삭제</button>}
        </div>
      )}
      {panel === "info" && !game.closed && (
        <form className="game-info-form" aria-label={`${game.name} 정보 수정`} onSubmit={e => {
          e.preventDefault();
          const values = new FormData(e.currentTarget);
          void run(async () => {
            await api(`/developer/apps/${game.id}/info`, "PUT", {
              name: String(values.get("name") ?? "").trim(),
              description: String(values.get("description") ?? "").trim(),
              controls: String(values.get("controls") ?? "").trim(),
              revision: game.revision,
            });
            setPanel("none");
          }, "게임 정보를 고쳤습니다. 모든 버전에 같은 이름·설명·조작법이 보입니다.");
        }}>
          <Field label="게임 이름"><input name="name" required maxLength={60} defaultValue={game.name} readOnly={!admin && !!game.currentVersionId} /></Field>
          {!admin && !!game.currentVersionId && <p>첫 공개 이후에는 스튜디오 관리자만 이름을 바꿀 수 있습니다.</p>}
          <Field label="게임 설명">
            <textarea key={versions.length} name="description" required maxLength={2000} rows={4}
              defaultValue={(versions.find(version => version.id === game.currentVersionId) ?? versions[0])?.manifest?.description ?? ""} />
          </Field>
          <Field label="조작법" hint="예: 방향키로 움직이고 스페이스로 뜁니다. 비워 두면 소개에 나오지 않습니다.">
            <textarea name="controls" maxLength={GAME_TEXT_MAX} rows={3} defaultValue={game.controls ?? ""} />
          </Field>
          {(stopped || !game.published) && <p className="muted">지금은 공개되어 있지 않아, 고친 정보는 공개할 때 보입니다.</p>}
          <div className="actions">
            <button type="submit" className="primary" disabled={busy}>저장</button>
            <button type="button" onClick={() => setPanel("none")}>취소</button>
          </div>
        </form>
      )}
      {panel === "images" && !game.closed && (
        <GamePageImages gameId={game.id} gameName={game.name} revision={revision} busy={busy} run={run} />
      )}
      {panel === "delete" && !game.closed && (
        <section className="delete-confirm" role="group" aria-label={`${game.name} 삭제 확인`}>
          <p><strong>「{game.name}」을 바로 삭제합니다. 되돌릴 수 없습니다.</strong></p>
          <ul>
            <li>게임 목록에서 바로 빠지고, 소개와 공유 주소에는 「이용할 수 없는 게임입니다」만 보입니다.</li>
            <li>지금 플레이 중인 사람의 게임도 안내와 함께 닫히고, 새로 플레이할 수 없습니다.</li>
            <li>모든 버전의 게임 파일을 바로 지우기 시작합니다. 대기 기간과 복구 기능은 없습니다.</li>
            <li>다른 게임과 내 계정, 다른 사람의 글·댓글은 지우지 않습니다.</li>
          </ul>
          <label className="check">
            <input type="checkbox" checked={deleteConfirmed} onChange={e => setDeleteConfirmed(e.target.checked)} />
            되돌릴 수 없다는 것을 확인했습니다.
          </label>
          <div className="actions">
            <button type="button" className="danger" disabled={busy || !deleteConfirmed} onClick={() => {
              void run(() => api(`/developer/apps/${game.id}`, "DELETE", { confirmed: true, revision: game.revision }),
                `「${game.name}」을 삭제했습니다.`);
            }}>삭제</button>
            <button type="button" onClick={() => setPanel("none")}>취소</button>
          </div>
        </section>
      )}
      {loadError && <p role="alert" className="error-text">{loadError}</p>}
      {versions.length === 0 ? (
        <p className="muted">올린 버전이 없습니다.</p>
      ) : (
        <ul className="version-list" aria-label={`${game.name} 버전`}>
          {versions.map(version => {
            const live = game.currentVersionId === version.id && game.published;
            const confirmed = version.noPaymentsOrAdsConfirmed ?? Boolean(version.noPaymentsAdsConfirmedBy);
            const publishable = canManage && !live && !game.closed && !stopped && version.validationStatus === "passed" &&
              (reviewOn ? version.reviewStatus === "approved" : confirmed && version.reviewStatus !== "rejected");
            return (
              <li key={version.id}>
                <strong>버전 {version.manifest?.version ?? "?"}</strong>
                <span className="version-state">
                  {live ? "지금 공개 중" : game.currentVersionId === version.id ? "공개 중단된 버전" : version.previouslyReleased ? "이전 공개 버전" : "공개 전"}
                </span>
                {version.validationStatus !== "passed" && <Status value={version.validationStatus} />}
                {reviewOn && <Status value={version.reviewStatus} />}
                {version.validationError && <p className="error-text">{version.validationError}</p>}
                {version.updateNotes && (
                  <p className="version-notes"><span className="muted">업데이트 내용:</span> <span className="preserve-lines">{version.updateNotes}</span></p>
                )}
                {version.reason && <p>검수 안내: {version.reason}</p>}
                {canManage && !reviewOn && !confirmed && (
                  <p className="muted">올릴 때 유료 판매·광고 없음을 확인하지 않은 버전이라 공개할 수 없습니다.</p>
                )}
                <div className="actions">
                  <VersionPreview version={version} busy={busy} run={run} onLaunch={onPreview} variant={game.studioProjectId ? "studio" : "owner"}
                    disabled={stopped || Boolean(game.closed)} />
                  {canManage && !game.closed && <VersionNotes game={game} version={version} run={run} busy={busy} />}
                  {canManage && reviewOn && (
                    <button type="button" disabled={busy || game.closed || version.validationStatus !== "passed" ||
                      ["in_review", "approved"].includes(version.reviewStatus)}
                    onClick={() => { void run(() => api(`/developer/versions/${version.id}/submit`, "POST", {}), "검수를 요청했습니다."); }}>
                      검수 요청
                    </button>
                  )}
                  {game.studioProjectId && canManage && !live && game.currentVersionId!==version.id &&
                    <StudioRelease key={game.revision} game={game} version={version} run={run} busy={busy} disabled={!publishable} />}
                  {!game.studioProjectId && !live && (
                    <button type="button" className="primary" disabled={busy || !publishable} onClick={() => {
                      void run(() => api(`/developer/apps/${game.id}/releases`, "POST", { versionId: version.id, revision: game.revision }),
                        `「${game.name}」 버전 ${version.manifest?.version ?? ""}을 공개했습니다.`);
                    }}>
                      이 버전 공개
                    </button>
                  )}
                </div>
                {canManage && game.studioProjectId && !game.closed &&
                  <CreditList url={`/developer/apps/${game.id}/versions/${version.id}/credits`} busy={busy} run={run}/>}
              </li>
            );
          })}
        </ul>
      )}
    </article>
  );
}
