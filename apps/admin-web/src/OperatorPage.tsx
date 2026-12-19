import { useEffect, useState } from "react";
import {
  SCREENSHOT_LIMIT_RANGE,
  type ScreenshotLimitSettingView,
} from "@zm/platform-contracts";
import type {
  OperatorGameView,
  OperatorHistoryEntry,
  OperatorMemberView,
  UserView,
} from "@zm/platform-contracts";
import { api, errorMessage } from "@zm/api-client";
import { Empty, Field } from "@zm/ui/components";
import { paths } from "@zm/ui/router";
import type { RunAction } from "@zm/ui/types";
import { RightsReviews } from "./RightsReviews";
import { RecruitmentRoles } from "./RecruitmentRoles";
import "@zm/design-system/community.css";
interface Props {
  user: UserView | null;
  ready: boolean;
  revision: number;
  busy: boolean;
  run: RunAction;
}
/**
 * Minimal operator screen of the community (zm-docs DEC-0274 step 5): find a game and stop or
 * unstop it with a reason (DEC-0253, DEC-0255), find a member and suspend or unsuspend the account
 * with a reason (DEC-0271), and set the game page screenshot count (DEC-0268 1-3). The server checks
 * the operator role on every request.
 */
export function OperatorPage({ user, ready, revision, busy, run }: Props): React.JSX.Element {
  if (!ready) return <p role="status">불러오고 있습니다…</p>;
  const rights = new URLSearchParams(location.search).get("section")==="rights";
  const roles = new URLSearchParams(location.search).get("section") === "roles";
  if (!user)
    return <Empty><a href={paths.login(rights ? paths.adminRights() : roles ? paths.adminRoles() : paths.admin())} className="button primary">로그인</a></Empty>;
  if (!user.operator)
    return <section className="game-unavailable"><h1>운영자만 볼 수 있는 화면입니다.</h1><a href={paths.list()}>게임 목록으로</a></section>;
  if (user.status !== "active" || user.requiresReauth)
    return <p className="error-text">지금 계정 상태로는 운영 기능을 쓸 수 없습니다. 내 계정에서 확인해 주세요.</p>;
  if (rights) return <RightsReviews revision={revision} busy={busy} run={run}/>;
  if (roles) return <RecruitmentRoles revision={revision} busy={busy} run={run} />;
  return (
    <>
      <div className="community-title">
        <h1>운영</h1>
        <p>회원의 활동명과 계정 상태를 조회하고 게임과 회원의 이용 상태를 관리합니다.</p>
        <a className="button" href={paths.adminRoles()}>공통 역할 관리</a>
        <a className="button" href={paths.adminRights()}>배포 권한 이의 검토</a>
      </div>
      <MemberSuspensions self={user.id} revision={revision} busy={busy} run={run} />
      <GameStops revision={revision} busy={busy} run={run} />
      <ScreenshotLimit revision={revision} busy={busy} run={run} />
    </>
  );
}
const statusLabels: Record<string, string> = {
  stopped: "중지",
  allowed: "중지 해제",
  normal_suspended: "중지(예전 일반 중지)",
  emergency_suspended: "중지(예전 긴급 중지)",
  suspended: "이용 정지",
  active: "정지 해제",
};
function History({ title, entries }: { title: string; entries: OperatorHistoryEntry[] }): React.JSX.Element | null {
  if (entries.length === 0) return null;
  return (
    <details className="operator-history">
      <summary>{title} ({entries.length})</summary>
      <ol>
        {entries.map(entry => (
          <li key={`${entry.at}-${entry.status}`}>
            <time dateTime={entry.at}>{new Date(entry.at).toLocaleString("ko-KR")}</time>{" "}
            <strong>{statusLabels[entry.status] ?? entry.status}</strong>{" "}
            <span className="preserve-lines">{entry.reason}</span>
          </li>
        ))}
      </ol>
    </details>
  );
}
/** Search box that keeps the submitted query; results reload when `revision` changes. */
function useSearch<T>(path: string, revision: number): {
  results: T[] | null;
  error: string;
  search: (query: string) => void;
} {
  const [query, setQuery] = useState({ text: "" });
  const [results, setResults] = useState<T[] | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    let current = true;
    void api<T[]>(`${path}?${new URLSearchParams({ q: query.text })}`)
      .then(found => { if (current) { setResults(found); setError(""); } })
      .catch(e => { if (current) { setResults(null); setError(errorMessage(e)); } });
    return (): void => { current = false; };
  }, [path, query, revision]);
  return { results, error, search: text => setQuery({ text }) };
}
function SearchForm({ label, placeholder, onSearch }: {
  label: string;
  placeholder: string;
  onSearch: (query: string) => void;
}): React.JSX.Element {
  return (
    <form className="operator-search" role="search" onSubmit={e => {
      e.preventDefault();
      onSearch(String(new FormData(e.currentTarget).get("q") ?? "").trim());
    }}>
      <input type="search" name="q" aria-label={label} placeholder={placeholder} maxLength={200} />
      <button type="submit">찾기</button>
    </form>
  );
}
function gameState(game: OperatorGameView): string {
  if (game.availability === "stopped") return "운영자 중지";
  if (game.closed) return "종료됨";
  return game.public ? "공개 중" : "공개되지 않음";
}
function GameStops({ revision, busy, run }: { revision: number; busy: boolean; run: RunAction }): React.JSX.Element {
  const { results, error, search } = useSearch<OperatorGameView>("/operator/games", revision);
  return (
    <section className="operator-section" aria-labelledby="operator-games">
      <h2 id="operator-games">게임 중지</h2>
      <p className="muted">
        중지하면 공개 버전과 공개 전 버전 모두 새로 실행할 수 없고, 지금 플레이 중인 화면도 안내 후 닫힙니다.
        목록·소개·공유 주소에서는 없는 게임처럼 보입니다. 중지 사유는 소유자와 운영자만 봅니다. 중지는 삭제가 아니며,
        풀면 지금 공개 조건을 충족하는 경우에만 목록에 돌아옵니다.
      </p>
      <SearchForm label="게임 이름 또는 ID" placeholder="게임 이름 또는 ID" onSearch={search} />
      {error && <p role="alert" className="error-text">{error}</p>}
      {results === null ? (!error && <p role="status">게임을 불러오고 있습니다…</p>)
        : results.length === 0 ? <p className="muted">찾은 게임이 없습니다.</p>
          : (
            <ul className="operator-list" aria-label="찾은 게임">
              {results.map(game => (
                <li key={game.id}>
                  <article className="operator-item" aria-labelledby={`op-game-${game.id}`}>
                    <header className="my-game-heading">
                      <h3 id={`op-game-${game.id}`}>{game.name}</h3>
                      <span className={`game-state${game.availability === "stopped" ? " is-stopped" : ""}`}>{gameState(game)}</span>
                    </header>
                    <p className="muted">{game.studioName ? `스튜디오 ${game.studioName}` : `제작자 ${game.ownerCreatorName ?? "(이름 없음)"}`} · ID {game.id}</p>
                    {game.stopReason && <p>중지 사유: <span className="preserve-lines">{game.stopReason}</span></p>}
                    {!game.closed && (
                      <form className="operator-action" aria-label={`${game.name} ${game.availability === "stopped" ? "중지 해제" : "중지"}`}
                        onSubmit={e => {
                          e.preventDefault();
                          const form = e.currentTarget;
                          const reason = String(new FormData(form).get("reason") ?? "").trim();
                          const stopping = game.availability !== "stopped";
                          void run(async () => {
                            await api(`/operator/apps/${game.id}/availability`, "PUT", {
                              status: stopping ? "stopped" : "allowed",
                              reason,
                              revision: game.revision,
                            });
                            form.reset();
                          }, stopping
                            ? `「${game.name}」을 중지했습니다. 플레이 중인 화면도 곧 안내와 함께 닫힙니다.`
                            : `「${game.name}」의 중지를 풀었습니다.`);
                        }}>
                        <Field label={game.availability === "stopped" ? "해제 사유" : "중지 사유"}>
                          <textarea name="reason" required maxLength={2000} rows={2} />
                        </Field>
                        <button type="submit" className={game.availability === "stopped" ? "primary" : "danger"} disabled={busy}>
                          {game.availability === "stopped" ? "중지 해제" : "게임 중지"}
                        </button>
                      </form>
                    )}
                    <History title="중지·해제 기록" entries={game.history} />
                  </article>
                </li>
              ))}
            </ul>
          )}
    </section>
  );
}
/** DEC-0268 1-3: the most screenshots a game page may have. Applies to uploads made afterwards. */
function ScreenshotLimit({ revision, busy, run }: { revision: number; busy: boolean; run: RunAction }): React.JSX.Element {
  const [setting, setSetting] = useState<ScreenshotLimitSettingView | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    let current = true;
    void api<ScreenshotLimitSettingView>("/operator/settings/game-screenshot-limit")
      .then(found => { if (current) { setSetting(found); setError(""); } })
      .catch(e => { if (current) setError(errorMessage(e)); });
    return (): void => { current = false; };
  }, [revision]);
  return (
    <section className="operator-section" aria-labelledby="operator-screenshots">
      <h2 id="operator-screenshots">게임 소개 스크린샷 장수</h2>
      {error && <p role="alert" className="error-text">{error}</p>}
      {setting && (
        <form key={setting.limit} className="operator-action" aria-label="스크린샷 장수 바꾸기" onSubmit={e => {
          e.preventDefault();
          const values = new FormData(e.currentTarget);
          void run(() => api("/operator/settings/game-screenshot-limit", "PUT", {
            limit: Number(values.get("limit")),
            reason: String(values.get("reason") ?? "").trim(),
          }), "스크린샷 장수를 바꿨습니다.");
        }}>
          <p className="muted">
            지금 게임마다 최대 <strong>{setting.limit}장</strong>. 바꾼 뒤에 올리는 스크린샷부터 적용하며, 줄여도 이미 올린 것은 지우지 않습니다.
          </p>
          <Field label="최대 장수">
            <input type="number" name="limit" required min={SCREENSHOT_LIMIT_RANGE.min} max={SCREENSHOT_LIMIT_RANGE.max} defaultValue={setting.limit} />
          </Field>
          <Field label="바꾸는 사유">
            <textarea name="reason" required maxLength={2000} rows={2} />
          </Field>
          <button type="submit" disabled={busy}>장수 바꾸기</button>
        </form>
      )}
    </section>
  );
}
function MemberSuspensions({ self, revision, busy, run }: {
  self: string;
  revision: number;
  busy: boolean;
  run: RunAction;
}): React.JSX.Element {
  const { results, error, search } = useSearch<OperatorMemberView>("/operator/members", revision);
  return (
    <section className="operator-section" aria-labelledby="operator-members">
      <h2 id="operator-members">회원 조회와 이용 정지</h2>
      <p className="muted">
        정지된 회원은 로그인해도 게임 올리기·내 게임 관리·플레이를 할 수 없습니다. 계정과 올린 게임은 지우지 않습니다.
        그 회원의 공개 게임은 그대로 공개되므로 문제가 있으면 게임을 따로 중지하세요. 정지를 풀어도 따로 한 게임 중지는 풀리지 않습니다.
      </p>
      <SearchForm label="회원 ID, 이메일 주소 또는 제작자 이름, 활동명" placeholder="활동명, 회원 ID, 이메일 주소, 제작자 이름" onSearch={search} />
      {error && <p role="alert" className="error-text">{error}</p>}
      {results === null ? (!error && <p role="status">회원을 불러오고 있습니다…</p>)
        : results.length === 0 ? <p className="muted">찾은 회원이 없습니다.</p>
          : (
            <ul className="operator-list" aria-label="찾은 회원">
              {results.map(member => {
                const name = member.profileName ?? "활동명 미설정";
                const suspended = member.status === "suspended";
                return (
                  <li key={member.id}>
                    <article className="operator-item" aria-labelledby={`op-member-${member.id}`}>
                      <header className="my-game-heading">
                        <h3 id={`op-member-${member.id}`}>{name}</h3>
                        <span className={`game-state${suspended ? " is-stopped" : ""}`}>{suspended ? "이용 정지" : "이용 중"}</span>
                        {member.operator && <span className="muted">운영자</span>}
                        {member.id === self && <span className="muted">현재 계정</span>}
                      </header>
                      <p className="muted">ID {member.id}</p>
                      {member.emailAddress && <p>계정 이메일 {member.emailAddress}</p>}
                      {member.creatorName && <p>게임 제작자 이름 {member.creatorName}</p>}
                      {member.suspendReason && <p>정지 사유: <span className="preserve-lines">{member.suspendReason}</span></p>}
                      {member.id !== self && (
                        <form className="operator-action" aria-label={`${name} ${suspended ? "정지 해제" : "이용 정지"}`}
                          onSubmit={e => {
                            e.preventDefault();
                            const form = e.currentTarget;
                            const reason = String(new FormData(form).get("reason") ?? "").trim();
                            void run(async () => {
                              await api(`/operator/users/${member.id}/availability`, "PUT", {
                                status: suspended ? "active" : "suspended",
                                reason,
                              });
                              form.reset();
                            }, suspended ? `${name}의 이용 정지를 풀었습니다.` : `${name}의 계정 이용을 정지했습니다.`);
                          }}>
                          <Field label={suspended ? "해제 사유" : "정지 사유"}>
                            <textarea name="reason" required maxLength={2000} rows={2} />
                          </Field>
                          <button type="submit" className={suspended ? "primary" : "danger"} disabled={busy}>
                            {suspended ? "정지 해제" : "이용 정지"}
                          </button>
                        </form>
                      )}
                      <History title="정지·해제 기록" entries={member.history} />
                    </article>
                  </li>
                );
              })}
            </ul>
          )}
    </section>
  );
}
