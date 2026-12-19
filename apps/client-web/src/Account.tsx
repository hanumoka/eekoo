import { useCallback, useEffect, useRef, useState } from "react";
import { checkCreatorName, trialAccountEmail, type UserView, type WithdrawalPreview } from "@zm/platform-contracts";
import { api, errorMessage } from "@zm/api-client";
import { Field, FormSection, SectionTitle } from "@zm/ui/components";
import { label, type RunAction } from "@zm/ui/types";
import { UsedApps } from "./UsedApps";
import { EmailSignIn, EmailCredentials } from "./EmailAccount";
interface Props {
  user: UserView | null;
  revision: number;
  testMode: boolean;
  mailboxUrl?: string;
  busy: boolean;
  run: RunAction;
  onWithdraw: (secret?: string) => void;
}
export function Enrollment({
  onComplete,
}: {
  onComplete: () => void;
}): React.JSX.Element {
  const [proof, setProof] = useState<{
    required: boolean;
    provider: string;
    email: string | null;
  } | null>(null);
  const [error, setError] = useState("");
  const [age, setAge] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    void api<{ required: boolean; provider: string; email: string | null }>("/enrollment")
      .then(setProof)
      .catch((e) => setError(errorMessage(e)));
  }, []);
  const submit = async (): Promise<void> => {
    setBusy(true);
    setError("");
    try {
      const result = await api<{ ok: boolean; redirectUrl?: string }>(
        "/enrollment",
        "POST",
        { ageConfirmed: age },
      );
      if (result.redirectUrl) {
        const url = new URL(result.redirectUrl);
        if (
          url.protocol !== "zmos:" ||
          url.hostname !== "auth" ||
          (url.pathname !== "" && url.pathname !== "/")
        )
          throw new Error("허용되지 않은 인증 복귀 주소입니다.");
        window.location.assign(url.toString());
      } else onComplete();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <SectionTitle
        title="가입 조건을 확인해 주세요"
        description="Eekoo는 만 19세 이상 이용자를 대상으로 합니다."
      />
      {error && (
        <p role="alert" className="error-text">
          {error}
        </p>
      )}
      {proof ? (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
        >
          <p>
            {proof.provider}에서 인증한 계정 이메일은 <strong>{proof.email}</strong>입니다.
          </p>
          <label className="check">
            <input
              type="checkbox"
              required
              checked={age}
              onChange={(e) => setAge(e.target.checked)}
            />
            만 19세 이상임을 직접 확인합니다.
          </label>
          <p className="muted">
            본인의 자가 확인이며, 실제 나이가 검증되었다는 뜻은 아닙니다.
          </p>
          <button type="submit" className="primary" disabled={busy || !age}>
            확인하고 가입
          </button>
        </form>
      ) : (
        !error && <p role="status">인증 상태를 확인하고 있습니다…</p>
      )}
    </>
  );
}
/**
 * Public creator name (zm-docs DEC-0280). Set when the first game is registered; renaming here
 * changes the name on every game of this member at once.
 */
function CreatorName({
  user,
  busy,
  run,
}: {
  user: UserView;
  busy: boolean;
  run: RunAction;
}): React.JSX.Element {
  const [value, setValue] = useState(user.creatorName ?? "");
  return (
    <FormSection title="제작자 이름">
      {user.creatorName ? (
        <form
          className="inline-form"
          onSubmit={(e) => {
            e.preventDefault();
            void run(async () => {
              const checked = checkCreatorName(value);
              if (!checked.ok) throw new Error(checked.message);
              await api("/me/creator-name", "PUT", { creatorName: checked.name });
            }, "제작자 이름을 바꿨습니다. 내 모든 게임에 새 이름이 보입니다.");
          }}
        >
          <Field
            label="제작자 이름"
            hint="게임 목록과 게임 소개에 모두에게 보입니다."
          >
            <input
              name="creatorName"
              required
              value={value}
              onChange={(e) => setValue(e.target.value)}
              disabled={user.status !== "active" || user.requiresReauth}
            />
          </Field>
          <button
            type="submit"
            disabled={
              busy ||
              user.status !== "active" ||
              user.requiresReauth ||
              value.trim() === user.creatorName
            }
          >
            이름 바꾸기
          </button>
        </form>
      ) : (
        <p className="muted">
          아직 제작자 이름이 없습니다. 처음 게임을 올릴 때 정합니다.
        </p>
      )}
    </FormSection>
  );
}
export function Account({
  user,
  revision,
  testMode,
  busy,
  run,
  onWithdraw,
  mailboxUrl,
}: Props): React.JSX.Element {
  const assigned=typeof document==="undefined"?undefined:document.documentElement.dataset.studyAccount;
  const study=testMode && (assigned==="alice" || assigned==="bob") ? assigned : null;
  const [subject, setSubject] = useState(assigned==="bob"?"bob":"alice");
  const [provider, setProvider] = useState("google");
  const [age, setAge] = useState(false);
  const [withdrawConfirmed, setWithdrawConfirmed] = useState(false);
  const [withdrawReceipt, setWithdrawReceipt] = useState<{
    receiptId: string;
    lookupSecret: string;
  } | null>(null);
  const [receiptSaved, setReceiptSaved] = useState(false);
  const [notice, setNotice] = useState("");
  // The final request must describe the same games and studios the member saw.
  const [withdrawal, setWithdrawal] = useState<WithdrawalPreview | null>(null);
  const gamesToDelete = withdrawal?.gamesToDelete ?? null;
  const transferRequired = withdrawal?.studios?.some(team => team.effect === "transfer") ?? false;
  const userId = user?.id;
  useEffect(() => {
    setWithdrawal(null);
    setWithdrawConfirmed(false);
    if (!userId || study) return;
    let active = true;
    void api<WithdrawalPreview>(`/me/withdrawal?expectedUserId=${encodeURIComponent(userId)}`)
      .then((preview) => {
        if (active) setWithdrawal(preview);
      })
      .catch((e) => {
        if (active) setNotice(errorMessage(e));
      });
    return (): void => {
      active = false;
    };
  }, [userId, revision,study]);
  if(study) return <section className="rights rights-intake">
    <h1>{user?"내 계정":"로그인"}</h1>
    {user?<p>시험 계정으로 참여하고 있습니다. 시험을 마치면 로그아웃해 주세요.</p>:
      <form className="rights-form" onSubmit={e=>{
        e.preventDefault();
        void run(()=>api("/test/login","POST",{subject:study,provider:"google",ageConfirmed:age}),"시험 계정으로 로그인했습니다.");
      }}>
        <h2>참가자 {study==="alice"?"A":"B"}</h2>
        <p>이 기기에 배정된 시험 계정입니다. 실제 이메일이나 비밀번호는 입력하지 마세요. 시험 종료 후 입력한 내용은 삭제됩니다.</p>
        <label className="rights-check"><input type="checkbox" required checked={age} onChange={e=>setAge(e.target.checked)}/>
          만 19세 이상임을 직접 확인합니다.</label>
        <button className="primary" disabled={!age||busy}>시험 계정으로 로그인</button>
      </form>}
  </section>;
  return (
    <>
      <SectionTitle
        title={user ? "내 계정" : "로그인"}
        description={
          user
            ? "로그인 연결과 이용 기록을 관리합니다."
            : "앱을 실행하고 내 앱을 저장하려면 로그인하세요."
        }
      />
      {notice && (
        <p role="status" className="notice">
          {notice}
        </p>
      )}
      {!user ? (
        <div className="account-layout">
          <EmailSignIn busy={busy} run={run} mailboxUrl={mailboxUrl}/>
          <FormSection title="Google 또는 GitHub로 시작">
            <p>
              가입할 때 제공자가 인증한 이메일을 계정 ID로 사용하고 만 19세 이상 이용 조건을 확인합니다. 이름과
              이메일은 인앱에 전달하지 않습니다.
            </p>
            <div className="stack">
              <a className="button" href="/v1/auth/google/start">
                Google로 로그인
              </a>
              <a className="button" href="/v1/auth/github/start">
                GitHub로 로그인
              </a>
            </div>
          </FormSection>
          {testMode && (
            <FormSection title="모의 로그인">
              <p className="muted">
                로컬 시험용 계정입니다. 실제 Google·GitHub 인증을 수행하지
                않습니다.
              </p>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void run(
                    () =>
                      api("/test/login", "POST", {
                        subject,
                        provider,
                        ageConfirmed: age,
                      }),
                    "시험 계정으로 로그인했습니다.",
                  );
                }}
              >
                <Field label="시험 사용자">
                  <select
                    value={subject}
                    onChange={(e) => setSubject(e.target.value)}
                  >
                    <option value="alice">{trialAccountEmail("alice", provider)} · 일반 사용자</option>
                    <option value="bob">{trialAccountEmail("bob", provider)} · 별도 사용자</option>
                    <option value="owner">{trialAccountEmail("owner", provider)} · 운영자</option>
                  </select>
                </Field>
                <Field label="모의 로그인 제공자">
                  <select
                    value={provider}
                    onChange={(e) => setProvider(e.target.value)}
                  >
                    <option value="google">모의 Google</option>
                    <option value="github">모의 GitHub</option>
                  </select>
                </Field>
                <label className="check">
                  <input
                    required
                    type="checkbox"
                    checked={age}
                    onChange={(e) => setAge(e.target.checked)}
                  />
                  만 19세 이상임을 직접 확인합니다.
                </label>
                <button
                  className="primary"
                  type="submit"
                  disabled={busy || !age}
                >
                  모의 로그인
                </button>
              </form>
            </FormSection>
          )}
        </div>
      ) : (
        <>
          <CreatorName key={user.creatorName ?? ""} user={user} busy={busy} run={run} />
          <EmailCredentials user={user} busy={busy} run={run} mailboxUrl={mailboxUrl}/>
          <FormSection title="로그인 연결">
            <p>
              재인증 후 연결을 변경할 수 있습니다. 마지막 로그인 수단은 해제할
              수 없습니다.
            </p>
            <ul className="identity-list">
              {user.providers.map((item) => (
                <li key={item}>
                  <strong>{item === "email" ? "이메일" : item === "google" ? "Google" : "GitHub"}</strong>
                  <span>연결됨</span>
                  {item !== "email" && <a href={`/v1/auth/${item}/start?intent=reauth`}>재인증</a>}
                  {testMode && item !== "email" && (
                    <button
                      disabled={busy}
                      onClick={() => {
                        void run(
                          () => api("/test/reauth", "POST", { provider: item }),
                          "모의 재인증을 완료했습니다.",
                        );
                      }}
                    >
                      모의 재인증
                    </button>
                  )}
                  <button
                    className="danger"
                    disabled={busy || user.providers.length < 2}
                    onClick={() => {
                      if (
                        window.confirm(
                          `${item} 로그인 연결을 해제할까요? 다른 로그인 수단의 재인증이 먼저 필요합니다.`,
                        )
                      )
                        void run(
                          () => api(`/me/login-identities/${item}`, "DELETE"),
                          "로그인 연결을 해제했습니다.",
                        );
                    }}
                  >
                    연결 해제
                  </button>
                </li>
              ))}
            </ul>
            {["google", "github"]
              .filter((item) => !user.providers.includes(item))
              .map((item) => (
                <div className="actions" key={item}>
                  <a
                    className="button"
                    href={`/v1/auth/${item}/start?intent=link`}
                  >
                    {item === "google" ? "Google" : "GitHub"} 연결
                  </a>
                  {testMode && (
                    <form
                      className="inline-form"
                      onSubmit={(e) => {
                        e.preventDefault();
                        void run(
                          () =>
                            api("/test/link", "POST", {
                              provider: item,
                              subject,
                            }),
                          "모의 제공자를 연결했습니다.",
                        );
                      }}
                    >
                      <label>
                        <span className="sr-only">
                          연결할 모의 제공자 사용자
                        </span>
                        <select
                          value={subject}
                          onChange={(e) => setSubject(e.target.value)}
                        >
                          <option value="alice">{trialAccountEmail("alice", item)}</option>
                          <option value="bob">{trialAccountEmail("bob", item)}</option>
                          <option value="owner">{trialAccountEmail("owner", item)}</option>
                        </select>
                      </label>
                      <button disabled={busy}>모의 {item} 연결</button>
                    </form>
                  )}
                </div>
              ))}
          </FormSection>
          {user.status === "active" && <UsedApps user={user} revision={revision} busy={busy} run={run} />}
          <FormSection title="계정 탈퇴">
            {user.status === "suspended" && <p className="notice" role="note">
              이용 정지 중에 탈퇴하면 지금 연결된 로그인 수단으로 90일 동안 다시 가입하거나
              다른 계정에 연결할 수 없습니다. 이 기간이 지나면 제한 기록을 삭제합니다.
            </p>}
            <p>
              최근 로그인 수단으로 재인증한 뒤 탈퇴합니다. 탈퇴 즉시 이용이
              종료되며 계정을 복구할 수 없습니다.
            </p>
            <div className="withdrawal-games">
              {gamesToDelete === null ? (
                <p>함께 삭제될 게임과 스튜디오 소속을 확인하고 있습니다.</p>
              ) : gamesToDelete > 0 ? (
                <>
                  <p>
                    <strong>개인 게임 {gamesToDelete}개도 함께 삭제됩니다.</strong>
                  </p>
                  <p>
                    공개 중이거나 공개를 중단했거나 운영자가 중지한 개인 게임도 모두
                    삭제되며, 플레이 중인 화면은 닫힙니다. 삭제한 게임은 복구할
                    수 없고, 다시 가입해도 돌아오지 않습니다.
                  </p>
                </>
              ) : (
                <p>삭제할 개인 게임이 없습니다.</p>
              )}
              {!!withdrawal?.studioGamesToKeep && <p><strong>스튜디오 게임 {withdrawal.studioGamesToKeep}개 유지</strong>
                {" "}· 직접 공개한 팀 게임은 기존 공개 상태를 유지합니다. 내 공개 권한은 종료됩니다.</p>}
            </div>
            {!!withdrawal?.personalProjects && (
              <p><strong>개인 프로젝트 {withdrawal.personalProjects}개</strong>의 소개와 모집 글은 비공개로 전환되고
                동료의 참여도 끝납니다. 참여 신청과 받은 지원, 보낸 협업 제안과 해당 대화는 삭제됩니다.</p>
            )}
            <p>프로젝트 참여가 끝나며 내가 보낸 지원과 받은 협업 제안, 해당 대화도 삭제됩니다.</p>
            {withdrawal?.studios && (
              <section className="withdrawal-studios" aria-label="탈퇴할 때 내 스튜디오에 생기는 변화">
                <h3>내 스튜디오</h3>
                <ul>
                  {withdrawal.studios.map(team => (
                    <li key={team.id}>
                      <strong>{team.name}</strong>{" · "}
                      {team.effect === "end" ? "마지막 구성원이므로 팀 활동도 종료됩니다."
                        : team.effect === "transfer" ? "다른 구성원에게 관리자 권한을 넘겨야 탈퇴할 수 있습니다."
                        : "내 소속만 종료되고 팀은 유지됩니다."}
                    </li>
                  ))}
                </ul>
              </section>
            )}
            <p>
              게임 파일 정리와 외부 앱 서버의 데이터 삭제는 탈퇴 뒤 따로
              진행됩니다. 탈퇴 후 응답을 받지 못하더라도 처리 상태를 확인할 수
              있도록 조회 링크부터 보관하세요.
            </p>
            {!withdrawReceipt ? (
              <button
                disabled={busy || transferRequired}
                onClick={() => {
                  void run(async () => {
                    setWithdrawReceipt(
                      await api<{ receiptId: string; lookupSecret: string }>(
                        "/me/withdrawal/prepare",
                        "POST",
                        {},
                      ),
                    );
                    setReceiptSaved(false);
                  }, "조회 링크를 준비했습니다. 아직 탈퇴하지 않았습니다.");
                }}
              >
                재인증 후 조회 링크 준비
              </button>
            ) : (
              <div className="receipt">
                <p>
                  조회 링크는 본인만 보관하세요. 링크를 가진 사람은 삭제 처리
                  상태를 확인할 수 있습니다. 이 링크를 준비하는 것만으로 탈퇴가
                  처리되지는 않습니다.
                </p>
                <Field label="탈퇴 후 데이터 삭제 조회 링크">
                  <input
                    readOnly
                    value={`${location.origin}/#withdrawal=${encodeURIComponent(withdrawReceipt.lookupSecret)}`}
                    onFocus={(e) => e.currentTarget.select()}
                  />
                </Field>
                <button
                  disabled={busy}
                  onClick={() => {
                    void navigator.clipboard
                      .writeText(
                        `${location.origin}/#withdrawal=${encodeURIComponent(withdrawReceipt.lookupSecret)}`,
                      )
                      .then(() =>
                        setNotice(
                          "조회 링크를 복사했습니다. 안전한 곳에 보관해 주세요.",
                        ),
                      )
                      .catch(() =>
                        setNotice(
                          "위 조회 링크를 직접 선택하여 복사해 주세요.",
                        ),
                      );
                  }}
                >
                  조회 링크 복사
                </button>
                <label className="check">
                  <input
                    type="checkbox"
                    checked={receiptSaved}
                    onChange={(e) => setReceiptSaved(e.target.checked)}
                  />
                  조회 링크를 보관했습니다.
                </label>
              </div>
            )}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!withdrawReceipt || !receiptSaved || gamesToDelete === null || transferRequired)
                  return;
                void run(async () => {
                  const result = await api<{ status: string }>(
                    "/me/withdrawal",
                    "POST",
                    {
                      confirmed: withdrawConfirmed,
                      receiptId: withdrawReceipt.receiptId,
                      gamesToDelete,
                      studioGamesToKeep: withdrawal?.studioGamesToKeep,
                      studios: withdrawal?.studios,
                      personalProjects: withdrawal?.personalProjects,
                    },
                  );
                  if (result.status === "withdrawn")
                    onWithdraw(withdrawReceipt.lookupSecret);
                  else setNotice(`탈퇴 처리: ${label(result.status)}`);
                });
              }}
            >
              <label className="check">
                <input
                  type="checkbox"
                  required
                  checked={withdrawConfirmed}
                  disabled={busy || gamesToDelete === null || transferRequired || !withdrawReceipt}
                  onChange={(e) => setWithdrawConfirmed(e.target.checked)}
                />
                계정 복구가 불가능함을 확인했습니다.
              </label>
              <button
                className="danger"
                type="submit"
                disabled={
                  busy ||
                  !withdrawConfirmed ||
                  !withdrawReceipt ||
                  !receiptSaved ||
                  transferRequired ||
                  gamesToDelete === null
                }
              >
                탈퇴 확정
              </button>
            </form>
          </FormSection>
        </>
      )}
    </>
  );
}
interface WithdrawalView {
  status?: string;
  platform?: unknown;
  external?: unknown;
  tasks?: unknown;
  requests?: unknown;
  [key: string]: unknown;
}
function explain(value: unknown): React.ReactNode {
  if (typeof value === "string") return label(value);
  if (value === null || value === undefined) return "미확인";
  if (typeof value === "boolean" || typeof value === "number")
    return String(value);
  if (Array.isArray(value))
    return value.length ? (
      <ul>
        {value.map((item, index) => (
          <li key={index}>{explain(item)}</li>
        ))}
      </ul>
    ) : (
      "해당 없음"
    );
  const names: Record<string, string> = {
    status: "상태",
    appId: "앱",
    appName: "앱",
    appUserId: "앱별 식별자",
    platform: "플랫폼",
    external: "외부 앱",
    note: "처리 안내",
    id: "요청 번호",
    createdAt: "접수 시각",
    updatedAt: "갱신 시각",
    platformStatus: "플랫폼 처리",
    localStatus: "기기 데이터",
    backupStatus: "백업 데이터",
    localDevice: "현재 기기",
    otherDevices: "다른 기기",
    backups: "운영 백업",
    games: "탈퇴로 삭제한 게임",
    deleted: "게임 수",
    fileCleanup: "게임 파일 정리",
  };
  const fields = value as Record<string, unknown>;
  const hasAppName =
    typeof fields.appName === "string" && fields.appName.trim().length > 0;
  return (
    <dl>
      {Object.entries(fields)
        .filter(([key]) => key !== "appId" || !hasAppName)
        .map(([key, item]) => (
          <div key={key}>
            <dt>{names[key] ?? key}</dt>
            <dd>
              {key === "appName" && typeof item === "string"
                ? item
                : explain(item)}
            </dd>
          </div>
        ))}
    </dl>
  );
}
export function WithdrawalStatus({
  secret,
  onExit,
}: {
  secret: string;
  onExit: () => void;
}): React.JSX.Element {
  const [data, setData] = useState<WithdrawalView | null>(null);
  const [error, setError] = useState("");
  const [copied, setCopied] = useState(false);
  const [loading, setLoading] = useState(false);
  const requestId = useRef(0);
  const cancelPending = useCallback((): void => {
    requestId.current++;
  }, []);
  const refresh = useCallback(async (): Promise<void> => {
    const currentRequest = ++requestId.current;
    setLoading(true);
    setData(null);
    setError("");
    try {
      const next = await api<WithdrawalView>(
        "/withdrawal-status",
        "GET",
        undefined,
        secret,
      );
      if (requestId.current === currentRequest) setData(next);
    } catch (e) {
      if (requestId.current === currentRequest) setError(errorMessage(e));
    } finally {
      if (requestId.current === currentRequest) setLoading(false);
    }
  }, [secret]);
  useEffect(() => {
    void refresh();
    return cancelPending;
  }, [refresh, cancelPending]);
  const copyLink = async (): Promise<void> => {
    try {
      await navigator.clipboard.writeText(
        `${location.origin}/#withdrawal=${encodeURIComponent(secret)}`,
      );
      setCopied(true);
    } catch {
      setError(
        "클립보드를 사용할 수 없습니다. 아래 조회 링크를 직접 복사해 주세요.",
      );
    }
  };
  return (
    <>
      <SectionTitle
        title="데이터 삭제 처리 상태"
        description="이 링크는 삭제 처리 상태만 조회합니다. 계정 복구나 앱 실행에 사용할 수 없습니다."
      />
      <div className="notice">
        본인만 보관해 주세요. 링크를 가진 사람은 처리 상태를 조회할 수 있습니다.
      </div>
      <div className="actions">
        <button
          onClick={() => {
            void copyLink();
          }}
        >
          {copied ? "조회 링크 복사됨" : "조회 링크 복사"}
        </button>
        <button
          disabled={loading}
          onClick={() => {
            void refresh();
          }}
        >
          상태 새로고침
        </button>
        <button onClick={onExit}>Store로 돌아가기</button>
      </div>
      <details>
        <summary>조회 링크 직접 복사</summary>
        <input
          readOnly
          aria-label="본인용 조회 링크"
          value={`${location.origin}/#withdrawal=${encodeURIComponent(secret)}`}
          onFocus={(e) => e.currentTarget.select()}
        />
      </details>
      {error && (
        <p role="alert" className="error-text">
          {error}
        </p>
      )}
      {data ? (
        <div className="deletion-status">
          <p>
            플랫폼 처리 완료는 로그인 정보·프로필 정리를 뜻합니다. 탈퇴로
            삭제한 게임의 파일 정리는 따로 표시하며, 저장소에서 지운 것을
            확인하기 전에는 완료로 표시하지 않습니다. 감사·외부 삭제 요청 이력은
            남습니다.
          </p>
          {explain(data)}
        </div>
      ) : (
        !error && <p role="status">처리 상태를 불러오고 있습니다…</p>
      )}
      <p className="muted">
        개발자 완료 보고는 외부 서버의 실제 삭제를 플랫폼이 직접 검증했다는 뜻이
        아닙니다. 다른 기기와 백업의 삭제 상태는 별도로 확인합니다.
      </p>
    </>
  );
}
