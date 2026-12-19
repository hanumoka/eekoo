import { useEffect, useState } from "react";
import type { PublicGameView, UserView } from "@zm/platform-contracts";
import { api, ApiError, errorMessage } from "@zm/api-client";
import { Link, navigate, paths } from "@zm/ui/router";
import { GameCover } from "./GameCover";
/** Shown for missing, unpublished, stopped and deleted games alike (zm-docs DEC-0254). */
export function GameUnavailable(): React.JSX.Element {
  return (
    <section className="game-unavailable">
      <h1>이용할 수 없는 게임입니다.</h1>
      <Link to={paths.list()}>게임 목록으로</Link>
    </section>
  );
}
/**
 * Game page and share URL. Non-members read it; playing needs a login (DEC-0234, DEC-0231).
 * No report button in the first release (DEC-0256). Page items (DEC-0268): cover, description,
 * screenshots, controls and the public version's update notes. No video and no external embeds;
 * every image comes from our API origin.
 */
export function GamePage({
  id,
  user,
  revision,
  onCopied,
}: {
  id: string;
  user: UserView | null;
  revision: number;
  onCopied: (message: string) => void;
}): React.JSX.Element {
  const [game, setGame] = useState<PublicGameView | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "unavailable" | "error">("loading");
  const [loadError, setLoadError] = useState("");
  useEffect(() => {
    let active = true;
    void api<PublicGameView>(`/games/${encodeURIComponent(id)}`)
      .then(result => { if (active) { setGame(result); setState("ready"); } })
      .catch(e => {
        if (!active) return;
        if (e instanceof ApiError && e.status === 404) setState("unavailable");
        else { setLoadError(errorMessage(e)); setState("error"); }
      });
    return (): void => { active = false; };
  }, [id, revision]);
  if (state === "unavailable") return <GameUnavailable />;
  if (state === "error") return <p role="alert" className="error-text">{loadError}</p>;
  if (!game) return <p role="status">게임 정보를 불러오고 있습니다…</p>;
  const shareUrl = new URL(paths.game(game.id), location.origin).toString();
  const blocked = user?.status === "suspended" || user?.requiresReauth;
  return (
    <article className="game-page" aria-labelledby="game-title">
      {game.coverUrl ? (
        <img className="game-hero" src={game.coverUrl} alt={`${game.name} 대표 이미지`} decoding="async" />
      ) : (
          <GameCover className="game-hero" />
      )}
      <div className="game-summary">
        <h1 id="game-title">{game.name}</h1>
        {game.creatorName && <p className="game-creator">제작자 <strong>{game.creatorName}</strong></p>}
        <p className="game-card-meta">버전 {game.version} · <span className="free">무료</span></p>
        <div className="actions">
          {user ? (
            <button type="button" className="primary" disabled={blocked} onClick={() => navigate(paths.play(game.id))}>
              ▶ 플레이
            </button>
          ) : (
            <button type="button" className="primary" onClick={() => navigate(paths.login(paths.game(game.id)))}>
              ▶ 로그인하고 플레이
            </button>
          )}
        </div>
        {game.original && <p>개인 원작 <Link to={paths.game(game.original.id)}>{game.original.name}</Link></p>}
        {game.studioGames?.map(team => <p key={team.id}>이어 만든 팀 게임 <Link to={paths.game(team.id)}>{team.name}</Link></p>)}
        {game.studioEnded && <p>제작 팀이 활동을 마쳐 의견을 보낼 수 없습니다.</p>}
        {game.projectId && !game.studioEnded && <Link className="button" to={paths.publication(game.projectId, "intro")}>
          프로젝트에서 의견 보내기</Link>}
        {!user && <p className="muted">소개는 로그인 없이 볼 수 있습니다. 플레이하려면 로그인해 주세요.</p>}
        {blocked && <p className="error-text">지금 계정 상태로는 플레이할 수 없습니다. 내 계정에서 확인해 주세요.</p>}
        <div className="share">
          <label className="field">
            <span>공유 주소</span>
            <input readOnly value={shareUrl} onFocus={e => e.currentTarget.select()} />
          </label>
          <button type="button" onClick={() => {
            const failed = "복사하지 못했습니다. 공유 주소 칸의 주소를 직접 복사해 주세요.";
            if (!("clipboard" in navigator)) return onCopied(failed);
            void navigator.clipboard.writeText(shareUrl)
              .then(() => onCopied("공유 주소를 복사했습니다."))
              .catch(() => onCopied(failed));
          }}>공유 주소 복사</button>
        </div>
      </div>
      <section className="game-description" aria-labelledby="game-description-title">
        <h2 id="game-description-title">소개</h2>
        <p className="preserve-lines">{game.description}</p>
      </section>
      {game.screenshots.length > 0 && (
        <section className="game-screenshots" aria-labelledby="game-screenshots-title">
          <h2 id="game-screenshots-title">스크린샷</h2>
          <ul>
            {game.screenshots.map((url, index) => (
              <li key={url}>
                <img src={url} alt={`${game.name} 스크린샷 ${index + 1}`} loading="lazy" decoding="async" />
              </li>
            ))}
          </ul>
        </section>
      )}
      {game.controls && (
        <section className="game-controls" aria-labelledby="game-controls-title">
          <h2 id="game-controls-title">조작법</h2>
          <p className="preserve-lines">{game.controls}</p>
        </section>
      )}
      {!!game.credits?.length && <section aria-labelledby="game-credits">
        <h2 id="game-credits">함께 만든 사람 · 버전 {game.version}</h2>
        {game.credits.map((c,i)=><p key={i}><strong>{c.name}</strong> · {c.work}</p>)}
      </section>}
      {game.updateNotes && (
        <section className="game-update-notes" aria-labelledby="game-update-notes-title">
          <h2 id="game-update-notes-title">업데이트 내용 (버전 {game.version})</h2>
          <p className="preserve-lines">{game.updateNotes}</p>
        </section>
      )}
    </article>
  );
}
