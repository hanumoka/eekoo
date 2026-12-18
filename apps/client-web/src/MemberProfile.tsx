import { useState } from "react";
import { IconMail, IconUser } from "@tabler/icons-react";
import { profileNameSchema, type UserView } from "@zm/platform-contracts";
import { api } from "@zm/api-client";
import { Link, paths } from "@zm/ui/router";
import type { RunAction } from "@zm/ui/types";
import { Studios } from "./Studios";
import { CollaborationSettings } from "./Collaboration";
import "./MemberProfile.css";

export function MemberProfile({ user, ready, busy, run, revision }: {
  user: UserView | null; ready: boolean; busy: boolean; run: RunAction; revision: number;
}): React.JSX.Element {
  const [draft, setDraft] = useState<string | null>(null);
  if (!ready) return <p role="status">프로필을 불러오는 중입니다.</p>;
  if (!user) return <section><h1>내 프로필</h1>
    <Link className="button primary" to={paths.login(paths.profile())}>로그인하고 프로필 열기</Link>
  </section>;

  const active = user.status === "active" && !user.requiresReauth;
  const name = draft ?? user.profileName ?? "";
  const parsed = profileNameSchema.safeParse(name);
  const error = draft !== null && !parsed.success ? parsed.error.issues[0]?.message : null;
  return <div className="member-profile">
    <div className="pf-heading"><h1>내 프로필</h1>
      {active && <Link className="button" to={paths.myPortfolio()}>기여와 포트폴리오 관리</Link>}
    </div>
    <div className="profile-columns">
      <section className="profile-identity" aria-label="회원 정보">
        <div className="profile-avatar" aria-hidden="true">
          {user.profileName ? Array.from(user.profileName)[0] : <IconUser size={32} stroke={1.65} />}
        </div>
        <div className="profile-summary">
          <strong>{user.profileName ?? "활동명 미설정"}</strong>
          {user.emailAddress && <p><IconMail size={17} stroke={1.65} aria-hidden="true" />
            <span>{user.emailAddress}</span></p>}
        </div>
        {active && <form onSubmit={event => {
          event.preventDefault();
          if (!parsed.success || parsed.data === user.profileName) return;
          void run(async () => {
            await api("/me/profile", "PUT", { profileName: parsed.data });
            setDraft(null);
          }, "활동명을 저장했습니다.");
        }}>
          <div className="profile-field">
            <label htmlFor="profile-name">활동명</label>
            <span aria-hidden="true">{[...name.trim()].length} / 40</span>
            <input id="profile-name" autoComplete="nickname" required value={name}
              placeholder="활동명 입력" aria-invalid={!!error} aria-describedby="profile-hint"
              onChange={event => setDraft(event.target.value)} disabled={busy} />
            <p id="profile-hint" className={error ? "profile-error" : ""} aria-live="polite">
              {error ?? "커뮤니티에서 쓸 이름을 40자 이내로 입력하세요."}
            </p>
          </div>
          <button type="submit" disabled={busy || !parsed.success || parsed.data === user.profileName}>
            활동명 저장
          </button>
        </form>}
        {active && <CollaborationSettings key={user.id} userId={user.id} busy={busy} run={run} revision={revision} />}
      </section>
      {active ? <Studios userId={user.id} busy={busy} run={run} revision={revision} />
        : <p><Link to={paths.account()}>내 계정에서 로그인 상태 확인하기</Link></p>}
    </div>
  </div>;
}
