CREATE TABLE IF NOT EXISTS users (
 id uuid PRIMARY KEY, status text NOT NULL CHECK(status IN ('active','suspended','withdrawn')),
 operator boolean NOT NULL DEFAULT false, age_attested_at timestamptz NOT NULL DEFAULT now(), created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS identities (
 provider text NOT NULL CHECK(provider IN ('google','github')), subject text NOT NULL, user_id uuid NOT NULL REFERENCES users(id),
 PRIMARY KEY(provider,subject), UNIQUE(user_id,provider)
);
CREATE TABLE IF NOT EXISTS web_sessions (
 hash text PRIMARY KEY, user_id uuid NOT NULL REFERENCES users(id), csrf text NOT NULL, expires_at timestamptz NOT NULL,
 reauth_at timestamptz NOT NULL DEFAULT now(), reauth_provider text NOT NULL
);
CREATE TABLE IF NOT EXISTS reenrollment_limits (
  fingerprint text PRIMARY KEY,
  expires_at timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS reenrollment_expiry ON reenrollment_limits(expires_at);
CREATE TABLE IF NOT EXISTS oauth_states (
 hash text PRIMARY KEY, provider text NOT NULL, intent text NOT NULL, user_id uuid REFERENCES users(id), session_hash text,
 verifier text NOT NULL, expires_at timestamptz NOT NULL
);
CREATE TABLE IF NOT EXISTS enrollment_proofs (hash text PRIMARY KEY, provider text NOT NULL, subject text NOT NULL, expires_at timestamptz NOT NULL);
CREATE TABLE IF NOT EXISTS developers (user_id uuid PRIMARY KEY REFERENCES users(id), status text NOT NULL CHECK(status IN ('approved','revoked')));
CREATE TABLE IF NOT EXISTS developer_applications (
 id uuid PRIMARY KEY, user_id uuid NOT NULL REFERENCES users(id), display_name text NOT NULL, email text NOT NULL, description text NOT NULL,
 status text NOT NULL, reason text NOT NULL DEFAULT '', created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS one_pending_application ON developer_applications(user_id) WHERE status = 'pending';
CREATE TABLE IF NOT EXISTS apps (
 id uuid PRIMARY KEY, owner_id uuid NOT NULL REFERENCES users(id), name text NOT NULL, published boolean NOT NULL DEFAULT false,
 availability text NOT NULL DEFAULT 'allowed' CHECK(availability IN ('allowed','normal_suspended','emergency_suspended')),
 current_version_id uuid, revision integer NOT NULL DEFAULT 0, closure text NOT NULL DEFAULT 'open'
);
-- App provision is platform-owned metadata, never an app manifest field.
ALTER TABLE apps ADD COLUMN IF NOT EXISTS app_type text NOT NULL DEFAULT 'developer' CHECK(app_type IN ('default','developer'));
CREATE TABLE IF NOT EXISTS versions (
 id uuid PRIMARY KEY, app_id uuid NOT NULL REFERENCES apps(id), version text NOT NULL, manifest jsonb NOT NULL,
 hash text NOT NULL, consent_hash text NOT NULL, validation_status text NOT NULL DEFAULT 'pending', review_status text NOT NULL DEFAULT 'not_submitted',
 reason text NOT NULL DEFAULT '', validation_error text NOT NULL DEFAULT '', created_at timestamptz NOT NULL DEFAULT now(), UNIQUE(app_id,version)
);
CREATE TABLE IF NOT EXISTS bundle_jobs (
 id uuid PRIMARY KEY, version_id uuid NOT NULL UNIQUE REFERENCES versions(id), status text NOT NULL DEFAULT 'queued', attempts integer NOT NULL DEFAULT 0,
 lease_until timestamptz, revision integer NOT NULL DEFAULT 0, error text NOT NULL DEFAULT ''
);
CREATE TABLE IF NOT EXISTS my_apps (user_id uuid NOT NULL REFERENCES users(id), app_id uuid NOT NULL REFERENCES apps(id), PRIMARY KEY(user_id,app_id));
CREATE TABLE IF NOT EXISTS hidden_default_apps (user_id uuid NOT NULL REFERENCES users(id), app_id uuid NOT NULL REFERENCES apps(id), PRIMARY KEY(user_id,app_id));
CREATE TABLE IF NOT EXISTS workspaces (
 user_id uuid PRIMARY KEY REFERENCES users(id), revision integer NOT NULL CHECK(revision>0),
 data jsonb NOT NULL, last_request_id uuid NOT NULL, last_request_hash text NOT NULL,
 updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS app_users (id uuid PRIMARY KEY, user_id uuid NOT NULL REFERENCES users(id), app_id uuid NOT NULL REFERENCES apps(id), UNIQUE(user_id,app_id));
CREATE TABLE IF NOT EXISTS consents (user_id uuid NOT NULL REFERENCES users(id), app_id uuid NOT NULL REFERENCES apps(id), fingerprint text NOT NULL, revoked_at timestamptz, PRIMARY KEY(user_id,app_id));
CREATE TABLE IF NOT EXISTS app_sessions (
 id uuid PRIMARY KEY, user_id uuid NOT NULL REFERENCES users(id), web_hash text NOT NULL, app_id uuid NOT NULL REFERENCES apps(id),
 app_user_id uuid NOT NULL REFERENCES app_users(id), version_id uuid NOT NULL REFERENCES versions(id), fingerprint text NOT NULL,
 status text NOT NULL DEFAULT 'active', expires_at timestamptz NOT NULL
);
CREATE TABLE IF NOT EXISTS auth_codes (hash text PRIMARY KEY, session_id uuid NOT NULL REFERENCES app_sessions(id), challenge text NOT NULL, expires_at timestamptz NOT NULL);
CREATE TABLE IF NOT EXISTS app_tokens (hash text PRIMARY KEY, session_id uuid NOT NULL REFERENCES app_sessions(id), expires_at timestamptz NOT NULL);
CREATE TABLE IF NOT EXISTS app_credentials (app_id uuid PRIMARY KEY REFERENCES apps(id), hash text NOT NULL);
CREATE TABLE IF NOT EXISTS reports (id uuid PRIMARY KEY, user_id uuid NOT NULL REFERENCES users(id), app_id uuid NOT NULL REFERENCES apps(id), reason text NOT NULL, status text NOT NULL DEFAULT 'pending', resolution text NOT NULL DEFAULT '');
CREATE TABLE IF NOT EXISTS withdrawals (id uuid PRIMARY KEY, user_id uuid NOT NULL UNIQUE REFERENCES users(id), secret_hash text NOT NULL UNIQUE, expires_at timestamptz NOT NULL, platform_status text NOT NULL DEFAULT 'queued');
CREATE TABLE IF NOT EXISTS deletion_requests (id uuid PRIMARY KEY, withdrawal_id uuid NOT NULL REFERENCES withdrawals(id), app_id uuid NOT NULL REFERENCES apps(id), app_user_id uuid NOT NULL, status text NOT NULL DEFAULT 'pending', note text NOT NULL DEFAULT '', UNIQUE(withdrawal_id,app_id));
CREATE TABLE IF NOT EXISTS audit_events (id uuid PRIMARY KEY, actor_id uuid, action text NOT NULL, target_id text, detail jsonb NOT NULL DEFAULT '{}', created_at timestamptz NOT NULL DEFAULT now());
ALTER TABLE oauth_states ADD COLUMN IF NOT EXISTS native_challenge text;
ALTER TABLE enrollment_proofs ADD COLUMN IF NOT EXISTS native_challenge text;
CREATE TABLE IF NOT EXISTS native_codes (hash text PRIMARY KEY,user_id uuid NOT NULL REFERENCES users(id),provider text NOT NULL,challenge text NOT NULL,expires_at timestamptz NOT NULL);
CREATE TABLE IF NOT EXISTS native_bootstraps (hash text PRIMARY KEY,user_id uuid NOT NULL REFERENCES users(id),provider text NOT NULL,expires_at timestamptz NOT NULL);
CREATE TABLE IF NOT EXISTS idempotency_results (user_id uuid NOT NULL,key text NOT NULL,signature text NOT NULL,result jsonb NOT NULL,PRIMARY KEY(user_id,key));
CREATE TABLE IF NOT EXISTS native_starts (hash text PRIMARY KEY,user_id uuid NOT NULL REFERENCES users(id),session_hash text NOT NULL,provider text NOT NULL,intent text NOT NULL,challenge text NOT NULL,expires_at timestamptz NOT NULL);
ALTER TABLE native_codes ADD COLUMN IF NOT EXISTS provider_subject text;
ALTER TABLE native_codes ADD COLUMN IF NOT EXISTS source_session text;
ALTER TABLE native_bootstraps ADD COLUMN IF NOT EXISTS provider_subject text;
ALTER TABLE native_bootstraps ADD COLUMN IF NOT EXISTS source_session text;
CREATE TABLE IF NOT EXISTS withdrawal_receipts(id uuid PRIMARY KEY,user_id uuid NOT NULL REFERENCES users(id),secret_hash text NOT NULL UNIQUE,expires_at timestamptz NOT NULL);
ALTER TABLE app_users ADD COLUMN IF NOT EXISTS is_preview boolean NOT NULL DEFAULT false;
ALTER TABLE app_users DROP CONSTRAINT IF EXISTS app_users_user_id_app_id_key;
CREATE UNIQUE INDEX IF NOT EXISTS app_users_mode_unique ON app_users(user_id,app_id,is_preview);
ALTER TABLE app_sessions ADD COLUMN IF NOT EXISTS is_preview boolean NOT NULL DEFAULT false;
ALTER TABLE deletion_requests DROP CONSTRAINT IF EXISTS deletion_requests_withdrawal_id_app_id_key;
CREATE UNIQUE INDEX IF NOT EXISTS deletion_request_app_user_unique ON deletion_requests(withdrawal_id,app_user_id);
CREATE INDEX IF NOT EXISTS app_sessions_user ON app_sessions(user_id,status);
CREATE INDEX IF NOT EXISTS app_sessions_app ON app_sessions(app_id,status);
CREATE INDEX IF NOT EXISTS versions_app ON versions(app_id);
ALTER TABLE versions ADD COLUMN IF NOT EXISTS asset_revision integer;
ALTER TABLE web_sessions ADD COLUMN IF NOT EXISTS restricted boolean NOT NULL DEFAULT false;
ALTER TABLE developers ADD COLUMN IF NOT EXISTS reason text;
UPDATE developers d SET reason=COALESCE((SELECT e.detail->>'reason' FROM audit_events e
 WHERE e.action='developer.revoked' AND e.target_id=d.user_id::text
 ORDER BY e.created_at DESC,e.id DESC LIMIT 1),'') WHERE d.status='revoked' AND d.reason IS NULL;
UPDATE developers SET reason='' WHERE reason IS NULL;
ALTER TABLE developers ALTER COLUMN reason SET DEFAULT '';
ALTER TABLE developers ALTER COLUMN reason SET NOT NULL;
-- Verified email credentials share the existing identity/session model.
ALTER TABLE users ADD COLUMN IF NOT EXISTS account_email text
 CHECK (account_email = lower(trim(account_email)) AND length(account_email) <= 254
        AND account_email ~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$');
ALTER TABLE enrollment_proofs ADD COLUMN IF NOT EXISTS verified_email text;
CREATE UNIQUE INDEX IF NOT EXISTS users_live_email ON users(account_email) WHERE status <> 'withdrawn';
UPDATE users u SET account_email=lower(i.subject) FROM identities i
 WHERE u.id=i.user_id AND i.provider='email' AND u.account_email IS NULL AND u.status<>'withdrawn';
ALTER TABLE identities DROP CONSTRAINT IF EXISTS identities_provider_check;
ALTER TABLE identities ADD CONSTRAINT identities_provider_check CHECK(provider IN ('google','github','email'));
CREATE TABLE IF NOT EXISTS email_credentials (
 user_id uuid PRIMARY KEY REFERENCES users(id), password_hash text NOT NULL,
 verified_at timestamptz NOT NULL DEFAULT now(), changed_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS email_challenges (
 hash text PRIMARY KEY, purpose text NOT NULL CHECK(purpose IN ('signup','link','reset')),
 email text NOT NULL, user_id uuid REFERENCES users(id), source_session text,
 expires_at timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS email_challenges_user ON email_challenges(user_id);
CREATE TABLE IF NOT EXISTS auth_rate_limits (
 key text PRIMARY KEY, attempts integer NOT NULL, expires_at timestamptz NOT NULL
);

CREATE TABLE IF NOT EXISTS cloud_spaces (
 app_user_id uuid PRIMARY KEY REFERENCES app_users(id), generation uuid NOT NULL,
 used_bytes integer NOT NULL DEFAULT 0 CHECK(used_bytes>=0),
 window_started_at timestamptz NOT NULL DEFAULT now(), requests integer NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS cloud_records (
 app_user_id uuid NOT NULL REFERENCES cloud_spaces(app_user_id) ON DELETE CASCADE,
 key text NOT NULL, value jsonb, revision integer NOT NULL CHECK(revision>0),
 schema_version integer NOT NULL DEFAULT 1, bytes integer NOT NULL DEFAULT 0 CHECK(bytes>=0),
 deleted boolean NOT NULL DEFAULT false, updated_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(app_user_id,key)
);
CREATE TABLE IF NOT EXISTS cloud_receipts (
 app_user_id uuid NOT NULL REFERENCES cloud_spaces(app_user_id) ON DELETE CASCADE,
 request_id uuid NOT NULL, signature text NOT NULL, result jsonb NOT NULL,
 expires_at timestamptz NOT NULL DEFAULT now()+interval '24 hours',
 PRIMARY KEY(app_user_id,request_id)
);

-- DEC-0264 (zm-docs): game bundles need only a root index.html. Name, description, external
-- origins and permissions come from the upload request and are kept per version in
-- versions.manifest; the server numbers each game's versions 1, 2, 3...
ALTER TABLE versions ADD COLUMN IF NOT EXISTS sequence integer;
CREATE UNIQUE INDEX IF NOT EXISTS versions_app_sequence ON versions(app_id,sequence) WHERE sequence IS NOT NULL;
-- Step 1 of an upload: the owner sends metadata as JSON, then sends the ZIP to this single-use ticket.
CREATE TABLE IF NOT EXISTS version_uploads (
 id uuid PRIMARY KEY, app_id uuid NOT NULL REFERENCES apps(id), user_id uuid NOT NULL REFERENCES users(id),
 input jsonb NOT NULL, expires_at timestamptz NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS version_uploads_app ON version_uploads(app_id);

-- DEC-0265 (zm-docs): every new game version carries the uploader's rights confirmation:
-- who confirmed, when, and which wording version was shown. Rows keep their wording version.
ALTER TABLE version_uploads ADD COLUMN IF NOT EXISTS rights_confirmed_by uuid REFERENCES users(id);
ALTER TABLE version_uploads ADD COLUMN IF NOT EXISTS rights_confirmed_at timestamptz;
ALTER TABLE version_uploads ADD COLUMN IF NOT EXISTS rights_text_version text;
ALTER TABLE versions ADD COLUMN IF NOT EXISTS rights_confirmed_by uuid REFERENCES users(id);
ALTER TABLE versions ADD COLUMN IF NOT EXISTS rights_confirmed_at timestamptz;
ALTER TABLE versions ADD COLUMN IF NOT EXISTS rights_text_version text;

-- DEC-0252 (zm-docs): per-version game review is an operator setting, off in the first release.
-- Changes apply to publication requests made afterwards; every change is in audit_events.
CREATE TABLE IF NOT EXISTS platform_settings (
 key text PRIMARY KEY CHECK(key IN ('game_version_review')), value jsonb NOT NULL,
 updated_by uuid REFERENCES users(id), updated_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO platform_settings(key,value) VALUES('game_version_review','false') ON CONFLICT(key) DO NOTHING;
-- While review is off the owner confirms "no paid sale/payments, no ad SDK/ad monetization" on
-- upload (owner's own statement, not a platform check). Kept like the rights confirmation.
ALTER TABLE version_uploads ADD COLUMN IF NOT EXISTS no_payments_ads_confirmed_by uuid REFERENCES users(id);
ALTER TABLE version_uploads ADD COLUMN IF NOT EXISTS no_payments_ads_confirmed_at timestamptz;
ALTER TABLE version_uploads ADD COLUMN IF NOT EXISTS no_payments_ads_text_version text;
ALTER TABLE versions ADD COLUMN IF NOT EXISTS no_payments_ads_confirmed_by uuid REFERENCES users(id);
ALTER TABLE versions ADD COLUMN IF NOT EXISTS no_payments_ads_confirmed_at timestamptz;
ALTER TABLE versions ADD COLUMN IF NOT EXISTS no_payments_ads_text_version text;
-- Set when the owner publishes a version while review is off. A version is releasable when it was
-- approved by an operator or published this way; it stays public if review is turned on later.
ALTER TABLE versions ADD COLUMN IF NOT EXISTS published_without_review_at timestamptz;

-- DEC-0269 (zm-docs): the public game list shows the most recently published games first. Set when a
-- game becomes public (first release, or publishing again after the owner stopped it); releasing a
-- new version of an already public game keeps it. Existing public games take their last
-- publication event, so the order is stable after this migration.
ALTER TABLE apps ADD COLUMN IF NOT EXISTS published_at timestamptz;
UPDATE apps a SET published_at=COALESCE((SELECT max(e.created_at) FROM audit_events e
 WHERE e.target_id=a.id::text AND e.action IN ('app.released','app.publication')),now())
 WHERE a.published AND a.published_at IS NULL;
CREATE INDEX IF NOT EXISTS apps_published_at ON apps(published_at DESC) WHERE published;

-- DEC-0280 (zm-docs): one public creator name per member, asked when the member registers a first
-- game, changed on the account screen. Not asked at signup; NULL until then.
ALTER TABLE users ADD COLUMN IF NOT EXISTS creator_name text;
ALTER TABLE users ADD COLUMN IF NOT EXISTS profile_name text;

-- DEC-0258 (zm-docs): the owner deletes a game at once. The row stays as a tombstone (operator stop
-- records, audit and other members' data keep their references); every read path treats it as gone.
ALTER TABLE apps ADD COLUMN IF NOT EXISTS deleted_at timestamptz;
-- One cleanup per version of a deleted game: its uploaded ZIP and prepared bundle folders. The job
-- keeps its targets and result, retries on failure and is completed only after the files are gone.
CREATE TABLE IF NOT EXISTS game_file_cleanups (
 id uuid PRIMARY KEY, app_id uuid NOT NULL REFERENCES apps(id), version_id uuid NOT NULL UNIQUE REFERENCES versions(id),
 status text NOT NULL DEFAULT 'queued' CHECK(status IN ('queued','running','retry_wait','completed')),
 attempts integer NOT NULL DEFAULT 0, next_attempt_at timestamptz NOT NULL DEFAULT now(), lease_until timestamptz,
 targets jsonb NOT NULL, removed jsonb NOT NULL DEFAULT '[]', error text NOT NULL DEFAULT '',
 created_at timestamptz NOT NULL DEFAULT now(), completed_at timestamptz
);
CREATE INDEX IF NOT EXISTS game_file_cleanups_due ON game_file_cleanups(next_attempt_at) WHERE status<>'completed';

-- DEC-0253 (zm-docs): an operator game stop is one kind. It refuses new launches and owner previews,
-- revokes issued run grants and closes running play screens. The former normal/emergency stops both
-- become `stopped` (a normal stop's running plays end at their next check); the audit history keeps
-- the original values. The constraint is swapped in one transaction under the migration lock.
ALTER TABLE apps DROP CONSTRAINT IF EXISTS apps_availability_check;
UPDATE apps SET availability='stopped' WHERE availability IN ('normal_suspended','emergency_suspended');
ALTER TABLE apps ADD CONSTRAINT apps_availability_check CHECK(availability IN ('allowed','stopped'));
UPDATE app_sessions SET status='revoked'
 WHERE status='active' AND app_id IN (SELECT id FROM apps WHERE availability='stopped');

-- DEC-0272 (zm-docs): withdrawal deletes every game of the member in the withdrawal transaction. This
-- records which games that withdrawal deleted, so the status link reports their file cleanup apart
-- from the account cleanup (DEC-0272 6). Games the member deleted earlier are not listed.
CREATE TABLE IF NOT EXISTS withdrawal_games (
 withdrawal_id uuid NOT NULL REFERENCES withdrawals(id), app_id uuid NOT NULL UNIQUE REFERENCES apps(id),
 PRIMARY KEY(withdrawal_id, app_id)
);

-- DEC-0268 (zm-docs): game page items. Controls text is one per game; update notes are kept per
-- version and the public page shows the public version's notes only.
ALTER TABLE apps ADD COLUMN IF NOT EXISTS controls text NOT NULL DEFAULT '';
ALTER TABLE versions ADD COLUMN IF NOT EXISTS update_notes text NOT NULL DEFAULT '';
-- One cover and screenshots per game. The type, size and pixel size come from the server's content
-- check. Each upload keeps the uploader's rights confirmation like a game version (DEC-0265). Rows
-- of a deleted game stay with the tombstone; its files go with the game file cleanup (DEC-0258 5).
CREATE TABLE IF NOT EXISTS game_images (
 id uuid PRIMARY KEY, app_id uuid NOT NULL REFERENCES apps(id),
 kind text NOT NULL CHECK(kind IN('cover','screenshot')),
 type text NOT NULL CHECK(type IN('image/png','image/jpeg','image/webp')),
 bytes integer NOT NULL CHECK(bytes>0), width integer NOT NULL CHECK(width>0), height integer NOT NULL CHECK(height>0),
 sha256 text NOT NULL,
 rights_confirmed_by uuid NOT NULL REFERENCES users(id), rights_confirmed_at timestamptz NOT NULL, rights_text_version text NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS game_images_one_cover ON game_images(app_id) WHERE kind='cover';
CREATE INDEX IF NOT EXISTS game_images_app ON game_images(app_id,kind,created_at);
-- DEC-0268 1-3: the screenshot count is an operator setting, first value 5.
ALTER TABLE platform_settings DROP CONSTRAINT IF EXISTS platform_settings_key_check;
ALTER TABLE platform_settings ADD CONSTRAINT platform_settings_key_check CHECK(key IN ('game_version_review','game_screenshot_limit'));
INSERT INTO platform_settings(key,value) VALUES('game_screenshot_limit','5') ON CONFLICT(key) DO NOTHING;
-- A deleted game's page images are cleaned like its bundle files: one `images` job per game, which
-- removes the game's whole image folder. Version jobs keep their version.
ALTER TABLE game_file_cleanups ADD COLUMN IF NOT EXISTS kind text NOT NULL DEFAULT 'version';
ALTER TABLE game_file_cleanups DROP CONSTRAINT IF EXISTS game_file_cleanups_kind_check;
ALTER TABLE game_file_cleanups ADD CONSTRAINT game_file_cleanups_kind_check CHECK(
 (kind='version' AND version_id IS NOT NULL) OR (kind='images' AND version_id IS NULL));
ALTER TABLE game_file_cleanups ALTER COLUMN version_id DROP NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS game_file_cleanups_images ON game_file_cleanups(app_id) WHERE kind='images';

-- A team has members independently of projects, game ownership or operator access.
CREATE TABLE IF NOT EXISTS studios (
  id uuid PRIMARY KEY,
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 40),
  revision integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  ended_at timestamptz
);
CREATE TABLE IF NOT EXISTS studio_members (
  studio_id uuid NOT NULL REFERENCES studios(id),
  user_id uuid NOT NULL REFERENCES users(id),
  role text NOT NULL CHECK (role IN ('admin', 'member')),
  PRIMARY KEY (studio_id, user_id)
);
CREATE INDEX IF NOT EXISTS studio_members_user ON studio_members(user_id);
ALTER TABLE studio_members ADD COLUMN IF NOT EXISTS id uuid NOT NULL DEFAULT gen_random_uuid();
CREATE UNIQUE INDEX IF NOT EXISTS studio_members_address ON studio_members(id);
CREATE TABLE IF NOT EXISTS studio_contacts (
  user_id uuid PRIMARY KEY REFERENCES users(id),
  address uuid NOT NULL UNIQUE DEFAULT gen_random_uuid()
);
CREATE TABLE IF NOT EXISTS studio_invitations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  studio_id uuid NOT NULL REFERENCES studios(id),
  user_id uuid NOT NULL REFERENCES users(id),
  UNIQUE(studio_id,user_id)
);
CREATE TABLE IF NOT EXISTS studio_successions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  studio_id uuid NOT NULL UNIQUE REFERENCES studios(id),
  sender_id uuid NOT NULL REFERENCES studio_members(id) ON DELETE CASCADE,
  successor_id uuid NOT NULL REFERENCES studio_members(id) ON DELETE CASCADE,
  CHECK(sender_id <> successor_id)
);

-- A project is owned by exactly one person or studio. Management never implies team participation.
CREATE TABLE IF NOT EXISTS projects (
  id uuid PRIMARY KEY,
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 60),
  kind text NOT NULL CHECK (kind IN ('game','web','tool','other')),
  owner_id uuid REFERENCES users(id),
  studio_id uuid REFERENCES studios(id),
  member_mode text CHECK (member_mode IN ('automatic','free','approval','invite')),
  external_mode text CHECK (external_mode IN ('free','approval','invite')),
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((owner_id IS NOT NULL AND studio_id IS NULL AND member_mode IS NULL AND external_mode IS NULL)
      OR (owner_id IS NULL AND studio_id IS NOT NULL AND member_mode IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS projects_owner ON projects(owner_id);
CREATE INDEX IF NOT EXISTS projects_studio ON projects(studio_id);
CREATE TABLE IF NOT EXISTS project_participants (
  project_id uuid NOT NULL REFERENCES projects(id),
  user_id uuid NOT NULL REFERENCES users(id),
  PRIMARY KEY(project_id, user_id)
);
CREATE INDEX IF NOT EXISTS project_participants_user ON project_participants(user_id);
-- Local to one period of participation. Rejoining does not restore old assignments.
ALTER TABLE project_participants ADD COLUMN IF NOT EXISTS id uuid NOT NULL DEFAULT gen_random_uuid();
CREATE UNIQUE INDEX IF NOT EXISTS participant_address ON project_participants(id);
CREATE TABLE IF NOT EXISTS project_tasks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid NOT NULL REFERENCES projects(id),
  creator_id uuid REFERENCES project_participants(id) ON DELETE SET NULL,
  assignee_id uuid REFERENCES project_participants(id) ON DELETE SET NULL,
  request_id uuid NOT NULL,
  request_hash text NOT NULL,
  title text NOT NULL CHECK (length(title) BETWEEN 1 AND 80),
  description text NOT NULL CHECK (length(description)<=1000),
  state text NOT NULL DEFAULT 'todo' CHECK (state IN ('todo','doing','done')),
  revision integer NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(creator_id,request_id)
);
CREATE INDEX IF NOT EXISTS tasks_by_project ON project_tasks(project_id,updated_at DESC);
CREATE INDEX IF NOT EXISTS tasks_by_assignee ON project_tasks(assignee_id);

-- The member profile address is independent of the revocable anonymous link.
ALTER TABLE users ADD COLUMN IF NOT EXISTS portfolio_id uuid NOT NULL DEFAULT gen_random_uuid();
ALTER TABLE users ADD COLUMN IF NOT EXISTS portfolio_share_id uuid;
ALTER TABLE users ADD COLUMN IF NOT EXISTS portfolio_revision integer NOT NULL DEFAULT 0;
CREATE UNIQUE INDEX IF NOT EXISTS member_portfolio ON users(portfolio_id);
-- A null address keeps a member out of discovery. Each preference edit invalidates older search results.
ALTER TABLE users ADD COLUMN IF NOT EXISTS collaboration_address uuid;
ALTER TABLE users ADD COLUMN IF NOT EXISTS collaboration_work text NOT NULL DEFAULT '';
ALTER TABLE users ADD COLUMN IF NOT EXISTS collaboration_revision integer NOT NULL DEFAULT 0;
CREATE UNIQUE INDEX IF NOT EXISTS collaboration_address_index ON users(collaboration_address)
  WHERE collaboration_address IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS shared_portfolio ON users(portfolio_share_id) WHERE portfolio_share_id IS NOT NULL;
CREATE TABLE IF NOT EXISTS project_outputs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid NOT NULL REFERENCES projects(id),
  request_id uuid NOT NULL,
  title text NOT NULL CHECK(char_length(title) BETWEEN 1 AND 80),
  description text NOT NULL CHECK(char_length(description) BETWEEN 1 AND 600),
  url text,
  published boolean NOT NULL DEFAULT false,
  revision integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(project_id,request_id)
);
CREATE TABLE IF NOT EXISTS project_contributions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  output_id uuid NOT NULL REFERENCES project_outputs(id) ON DELETE CASCADE,
  user_id uuid REFERENCES users(id),
  task_id uuid REFERENCES project_tasks(id) ON DELETE SET NULL,
  request_id uuid NOT NULL,
  work text NOT NULL CHECK(char_length(work) BETWEEN 1 AND 200),
  selected boolean NOT NULL DEFAULT false,
  revision integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(user_id,request_id)
);
CREATE INDEX IF NOT EXISTS contributions_by_output ON project_contributions(output_id);
-- ON DELETE SET NULL is an assignment change too. Reject forms opened before departure.
CREATE OR REPLACE FUNCTION vacate_project_task() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW.revision := OLD.revision + 1;
  NEW.updated_at := now();
  RETURN NEW;
END $$;
CREATE OR REPLACE TRIGGER vacate_project_task BEFORE UPDATE OF assignee_id ON project_tasks
FOR EACH ROW WHEN (OLD.assignee_id IS NOT NULL AND NEW.assignee_id IS NULL)
EXECUTE FUNCTION vacate_project_task();
CREATE TABLE IF NOT EXISTS task_replies (
  task_id uuid NOT NULL REFERENCES project_tasks(id) ON DELETE CASCADE,
  position integer NOT NULL CHECK(position>0),
  author_id uuid REFERENCES project_participants(id) ON DELETE SET NULL,
  message text NOT NULL CHECK(length(message) BETWEEN 1 AND 500),
  request_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(task_id,position),
  UNIQUE(task_id,request_id)
);
-- A recruitment application is a conversation. Only a separate, current request can be approved.
CREATE TABLE IF NOT EXISTS project_join_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid NOT NULL REFERENCES projects(id),
  user_id uuid NOT NULL REFERENCES users(id),
  member boolean NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved','declined','cancelled','closed')),
  created_at timestamptz NOT NULL DEFAULT now(),
  closed_at timestamptz,
  CHECK ((status='pending') = (closed_at IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS one_pending_project_join
  ON project_join_requests(project_id,user_id) WHERE status='pending';
CREATE INDEX IF NOT EXISTS join_requests_by_user ON project_join_requests(user_id,project_id,created_at DESC);
ALTER TABLE projects ADD COLUMN IF NOT EXISTS admission_revision integer NOT NULL DEFAULT 0;
ALTER TABLE project_join_requests ADD COLUMN IF NOT EXISTS close_reason text;
CREATE TABLE IF NOT EXISTS project_invitations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid NOT NULL REFERENCES projects(id),
  user_id uuid NOT NULL REFERENCES users(id),
  member boolean NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','accepted','declined','cancelled','closed')),
  created_at timestamptz NOT NULL DEFAULT now(),
  closed_at timestamptz,
  close_reason text,
  CHECK ((status='pending') = (closed_at IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS project_invite_pending ON project_invitations(project_id,user_id) WHERE status='pending';
CREATE INDEX IF NOT EXISTS my_project_invites ON project_invitations(user_id) WHERE status='pending';
CREATE TABLE IF NOT EXISTS project_auto_exclusions (
  project_id uuid NOT NULL REFERENCES projects(id),
  user_id uuid NOT NULL REFERENCES users(id),
  PRIMARY KEY (project_id,user_id)
);

-- Switching back to approval must never revive a request from a previous policy or membership.
CREATE OR REPLACE FUNCTION close_changed_project_requests() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  UPDATE project_join_requests SET status='closed',closed_at=now(),
    close_reason=CASE WHEN member AND NEW.member_mode='automatic' THEN 'automatic' ELSE 'policy' END
    WHERE project_id=NEW.id AND status='pending' AND
      ((member AND OLD.member_mode IS DISTINCT FROM NEW.member_mode)
        OR (NOT member AND OLD.external_mode IS DISTINCT FROM NEW.external_mode));
  UPDATE project_invitations SET status='closed',closed_at=now(),
    close_reason=CASE WHEN member AND NEW.member_mode='automatic' THEN 'automatic' ELSE 'policy' END
    WHERE project_id=NEW.id AND status='pending' AND
      ((member AND OLD.member_mode IS DISTINCT FROM NEW.member_mode)
        OR (NOT member AND OLD.external_mode IS DISTINCT FROM NEW.external_mode));
  IF OLD.member_mode IS DISTINCT FROM NEW.member_mode THEN
    DELETE FROM project_auto_exclusions WHERE project_id=NEW.id;
    IF NEW.member_mode='automatic' THEN
      INSERT INTO project_participants(project_id,user_id)
        SELECT NEW.id,user_id FROM studio_members WHERE studio_id=NEW.studio_id ON CONFLICT DO NOTHING;
    END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE OR REPLACE TRIGGER close_changed_project_requests AFTER UPDATE OF member_mode,external_mode ON projects
FOR EACH ROW EXECUTE FUNCTION close_changed_project_requests();
CREATE OR REPLACE FUNCTION close_changed_membership_requests() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  UPDATE project_join_requests r SET status='closed',closed_at=now(),close_reason='membership' FROM projects p
    WHERE r.project_id=p.id AND r.status='pending' AND p.studio_id=coalesce(NEW.studio_id,OLD.studio_id)
      AND r.user_id=coalesce(NEW.user_id,OLD.user_id);
  UPDATE project_invitations r SET status='closed',closed_at=now(),close_reason='membership' FROM projects p
    WHERE r.project_id=p.id AND r.status='pending' AND p.studio_id=coalesce(NEW.studio_id,OLD.studio_id)
      AND r.user_id=coalesce(NEW.user_id,OLD.user_id);
  RETURN NULL;
END $$;
CREATE OR REPLACE TRIGGER close_changed_membership_requests AFTER INSERT OR DELETE ON studio_members
FOR EACH ROW EXECUTE FUNCTION close_changed_membership_requests();
CREATE TABLE IF NOT EXISTS project_pages (
  project_id uuid NOT NULL REFERENCES projects(id),
  section text NOT NULL CHECK (section IN ('intro','recruit')),
  content text NOT NULL DEFAULT '',
  published boolean NOT NULL DEFAULT false,
  revision integer NOT NULL DEFAULT 0,
  PRIMARY KEY(project_id, section),
  CHECK (NOT published OR length(trim(content))>0)
);
ALTER TABLE project_pages ADD COLUMN IF NOT EXISTS first_published_at timestamptz;
-- Preserve the earliest known publication even for an introduction currently hidden.
UPDATE project_pages page SET first_published_at=history.first_time
FROM (SELECT target_id,min(created_at) AS first_time FROM audit_events
      WHERE action='project.page.saved' AND detail @> '{"section":"intro","published":true}'
      GROUP BY target_id) history
WHERE page.section='intro' AND page.first_published_at IS NULL AND page.project_id::text=history.target_id;
UPDATE project_pages page SET first_published_at=p.created_at FROM projects p
WHERE page.section='intro' AND page.published AND page.first_published_at IS NULL AND p.id=page.project_id;
-- Existing introductions stay link-free. A stored address is private until explicitly selected.
ALTER TABLE project_pages ADD COLUMN IF NOT EXISTS external_url text
  CHECK (external_url IS NULL OR (section='intro' AND external_url LIKE 'https://%' AND length(external_url)<=2048));
ALTER TABLE project_pages ADD COLUMN IF NOT EXISTS link_published boolean NOT NULL DEFAULT false
  CHECK (NOT link_published OR external_url IS NOT NULL);
CREATE TABLE IF NOT EXISTS project_feedback (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  position bigserial NOT NULL,
  project_id uuid NOT NULL REFERENCES projects(id),
  user_id uuid NOT NULL REFERENCES users(id),
  request_id uuid NOT NULL,
  intro_revision integer NOT NULL,
  game_id uuid,
  result text NOT NULL,
  message text NOT NULL CHECK (length(trim(message)) BETWEEN 1 AND 500),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(user_id,request_id)
);
CREATE INDEX IF NOT EXISTS feedback_by_project ON project_feedback(project_id,position DESC);
ALTER TABLE project_feedback ADD COLUMN IF NOT EXISTS output_id uuid;
CREATE TABLE IF NOT EXISTS project_subscriptions (
  user_id uuid NOT NULL REFERENCES users(id),
  project_id uuid NOT NULL REFERENCES projects(id),
  PRIMARY KEY(user_id,project_id)
);
CREATE INDEX IF NOT EXISTS subscribers_by_project ON project_subscriptions(project_id);
CREATE TABLE IF NOT EXISTS project_news (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  position bigint GENERATED ALWAYS AS IDENTITY UNIQUE,
  project_id uuid NOT NULL REFERENCES projects(id),
  request_id uuid NOT NULL,
  title text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 80),
  content text NOT NULL CHECK (char_length(content) BETWEEN 1 AND 2000),
  published boolean NOT NULL DEFAULT true,
  revision integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(project_id,request_id)
);
CREATE INDEX IF NOT EXISTS news_by_project ON project_news(project_id,position DESC);
CREATE TABLE IF NOT EXISTS project_applications (
  project_id uuid NOT NULL REFERENCES projects(id),
  user_id uuid NOT NULL REFERENCES users(id),
  message text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(project_id, user_id)
);

-- Give existing applications an opaque address without exposing applicant account IDs.
ALTER TABLE project_applications ADD COLUMN IF NOT EXISTS id uuid NOT NULL DEFAULT gen_random_uuid();
CREATE UNIQUE INDEX IF NOT EXISTS application_address ON project_applications(id);
CREATE INDEX IF NOT EXISTS applications_by_sender ON project_applications(user_id);
CREATE TABLE IF NOT EXISTS application_replies (
  application_id uuid NOT NULL REFERENCES project_applications(id) ON DELETE CASCADE,
  position integer NOT NULL CHECK (position > 0),
  side text NOT NULL CHECK (side IN ('applicant','manager')),
  message text NOT NULL CHECK (length(message) BETWEEN 1 AND 500),
  request_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(application_id, position),
  UNIQUE(application_id, request_id)
);

-- user_id is the recipient. A proposal never creates an application or a membership.
CREATE TABLE IF NOT EXISTS project_proposals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid NOT NULL REFERENCES projects(id),
  user_id uuid NOT NULL REFERENCES users(id),
  request_id uuid NOT NULL,
  candidate_id uuid NOT NULL,
  message text NOT NULL CHECK (length(message) BETWEEN 1 AND 500),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(project_id,user_id),
  UNIQUE(project_id,request_id)
);
CREATE INDEX IF NOT EXISTS proposals_by_recipient ON project_proposals(user_id);
CREATE TABLE IF NOT EXISTS proposal_replies (
  proposal_id uuid NOT NULL REFERENCES project_proposals(id) ON DELETE CASCADE,
  position integer NOT NULL CHECK (position > 0),
  side text NOT NULL CHECK (side IN ('recipient','manager')),
  message text NOT NULL CHECK (length(message) BETWEEN 1 AND 500),
  request_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(proposal_id,position),
  UNIQUE(proposal_id,request_id)
);

-- DEC-0317: apply automatic participation only when this membership starts.
CREATE OR REPLACE FUNCTION join_automatic_projects() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO project_participants(project_id,user_id)
    SELECT p.id,NEW.user_id FROM projects p JOIN studios s ON s.id=p.studio_id
    WHERE p.studio_id=NEW.studio_id AND s.ended_at IS NULL AND p.member_mode='automatic'
      AND NOT EXISTS (SELECT 1 FROM project_auto_exclusions e WHERE e.project_id=p.id AND e.user_id=NEW.user_id)
    ON CONFLICT DO NOTHING;
  RETURN NEW;
END $$;
CREATE OR REPLACE TRIGGER studio_project_enrolment AFTER INSERT ON studio_members
FOR EACH ROW EXECUTE FUNCTION join_automatic_projects();

-- An optional existing personal game. Never infer a relationship from names.
ALTER TABLE projects ADD COLUMN IF NOT EXISTS game_id uuid REFERENCES apps(id) ON DELETE SET NULL;
ALTER TABLE projects ADD COLUMN IF NOT EXISTS game_revision integer NOT NULL DEFAULT 0;
ALTER TABLE projects ADD COLUMN IF NOT EXISTS original_game_id uuid REFERENCES apps(id) ON DELETE SET NULL;
CREATE TABLE IF NOT EXISTS project_transfers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid NOT NULL UNIQUE REFERENCES projects(id) ON DELETE CASCADE,
  studio_id uuid NOT NULL REFERENCES studios(id) ON DELETE CASCADE,
  game_revision integer NOT NULL
);
CREATE INDEX IF NOT EXISTS project_transfers_studio ON project_transfers(studio_id);
CREATE UNIQUE INDEX IF NOT EXISTS projects_game ON projects(game_id) WHERE game_id IS NOT NULL;
-- Preserve the project affected at the moment of a stop, even if its owner edits the link.
CREATE TABLE IF NOT EXISTS project_news_stops (
  game_id uuid PRIMARY KEY REFERENCES apps(id) ON DELETE CASCADE,
  project_id uuid NOT NULL REFERENCES projects(id)
);
CREATE INDEX IF NOT EXISTS stopped_news_by_project ON project_news_stops(project_id);
INSERT INTO project_news_stops(game_id,project_id)
  SELECT a.id,p.id FROM projects p JOIN apps a ON a.id=p.game_id WHERE a.availability='stopped'
  ON CONFLICT DO NOTHING;

-- Stable IDs keep a recruitment post linked across role renames and temporary pauses.
CREATE TABLE IF NOT EXISTS recruitment_roles (
  id uuid PRIMARY KEY,
  name text NOT NULL,
  active boolean NOT NULL DEFAULT true,
  revision integer NOT NULL DEFAULT 1
);
CREATE UNIQUE INDEX IF NOT EXISTS recruitment_role_name ON recruitment_roles(lower(name));
-- Only initialize an empty catalog. Operators can rename and retire roles.
INSERT INTO recruitment_roles(id,name)
SELECT gen_random_uuid(), label FROM (VALUES ('기획'),('개발'),('UI/UX 디자인'),
  ('그래픽·애니메이션'),('음악·음향'),('글·번역'),('테스트')) AS initial(label)
WHERE NOT EXISTS (SELECT 1 FROM recruitment_roles);
CREATE TABLE IF NOT EXISTS project_recruitment_roles (
  project_id uuid NOT NULL,
  section text NOT NULL DEFAULT 'recruit' CHECK (section='recruit'),
  role_id uuid NOT NULL REFERENCES recruitment_roles(id),
  PRIMARY KEY(project_id, role_id),
  FOREIGN KEY(project_id, section) REFERENCES project_pages(project_id, section) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS recruitment_by_role ON project_recruitment_roles(role_id, project_id);

-- Studio registration never changes a personal game's owner (DEC-0373).
ALTER TABLE apps ADD COLUMN IF NOT EXISTS studio_project_id uuid REFERENCES projects(id);
ALTER TABLE apps ADD COLUMN IF NOT EXISTS original_game_id uuid REFERENCES apps(id);
ALTER TABLE apps ALTER COLUMN owner_id DROP NOT NULL;
DO $$ BEGIN
  IF NOT EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid='apps'::regclass AND conname='game_proprietor') THEN
    ALTER TABLE apps ADD CONSTRAINT game_proprietor CHECK (
      (owner_id IS NOT NULL AND studio_project_id IS NULL AND original_game_id IS NULL)
      OR (owner_id IS NULL AND studio_project_id IS NOT NULL AND app_type='developer'));
  END IF;
END $$;
CREATE UNIQUE INDEX IF NOT EXISTS one_active_studio_game ON apps(studio_project_id) WHERE deleted_at IS NULL;
CREATE TABLE IF NOT EXISTS project_publishers (
  participant_id uuid PRIMARY KEY REFERENCES project_participants(id) ON DELETE CASCADE,
  membership_id uuid NOT NULL REFERENCES studio_members(id) ON DELETE CASCADE,
  assigned_at timestamptz NOT NULL DEFAULT now()
);
CREATE OR REPLACE VIEW studio_game_roles AS
  SELECT p.id AS project_id, m.user_id, s.name AS studio_name, m.role='admin' AS admin,
    m.role='admin' OR pub.participant_id IS NOT NULL AS can_publish
  FROM projects p JOIN studios s ON s.id=p.studio_id AND s.ended_at IS NULL
  JOIN studio_members m ON m.studio_id=s.id
  LEFT JOIN project_participants pp ON pp.project_id=p.id AND pp.user_id=m.user_id
  LEFT JOIN project_publishers pub ON pub.participant_id=pp.id AND pub.membership_id=m.id
  WHERE p.kind='game' AND (m.role='admin' OR pp.id IS NOT NULL);
CREATE TABLE IF NOT EXISTS studio_releases (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  app_id uuid NOT NULL REFERENCES apps(id),
  version_id uuid NOT NULL REFERENCES versions(id),
  actor_id uuid NOT NULL REFERENCES users(id),
  confirmed_at timestamptz NOT NULL DEFAULT now(),
  wording text NOT NULL
);
CREATE INDEX IF NOT EXISTS studio_releases_by_actor ON studio_releases(actor_id,app_id);
CREATE INDEX IF NOT EXISTS studio_releases_by_version ON studio_releases(version_id);
ALTER TABLE versions ADD COLUMN IF NOT EXISTS notes_revision integer NOT NULL DEFAULT 0;

-- Rejoining must not make a previously revoked session usable again.
CREATE OR REPLACE FUNCTION end_lost_studio_previews() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  UPDATE app_sessions r SET status='revoked' FROM apps a
    WHERE r.app_id=a.id AND r.user_id=OLD.user_id AND r.status='active' AND r.is_preview
      AND a.studio_project_id IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM studio_game_roles g WHERE g.project_id=a.studio_project_id AND g.user_id=r.user_id);
  RETURN NULL;
END $$;
CREATE OR REPLACE TRIGGER preview_membership AFTER DELETE OR UPDATE OF role ON studio_members
  FOR EACH ROW EXECUTE FUNCTION end_lost_studio_previews();
CREATE OR REPLACE TRIGGER preview_participation AFTER DELETE ON project_participants
  FOR EACH ROW EXECUTE FUNCTION end_lost_studio_previews();

-- A historical period is evidence of participation only. It never grants access.
CREATE TABLE IF NOT EXISTS project_work_periods (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  participation uuid UNIQUE,
  user_id uuid REFERENCES users(id),
  project_id uuid NOT NULL REFERENCES projects(id),
  joined_at timestamptz NOT NULL DEFAULT now(),
  left_at timestamptz
);
CREATE INDEX IF NOT EXISTS periods_by_project ON project_work_periods(project_id, user_id);
-- No invented start date for participants who predate this migration.
INSERT INTO project_work_periods(participation,user_id,project_id)
  SELECT id,user_id,project_id FROM project_participants ON CONFLICT DO NOTHING;
CREATE OR REPLACE FUNCTION record_work_period() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP='INSERT' THEN
    INSERT INTO project_work_periods(participation,user_id,project_id) VALUES(NEW.id,NEW.user_id,NEW.project_id);
  ELSE
    UPDATE project_work_periods SET left_at=now(), participation=NULL WHERE participation=OLD.id;
  END IF;
  RETURN NULL;
END $$;
CREATE OR REPLACE TRIGGER work_period AFTER INSERT OR DELETE ON project_participants
  FOR EACH ROW EXECUTE FUNCTION record_work_period();
CREATE TABLE IF NOT EXISTS game_credits (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  version_id uuid NOT NULL REFERENCES versions(id),
  user_id uuid REFERENCES users(id),
  work text NOT NULL CHECK(length(trim(work)) BETWEEN 1 AND 240),
  retained_work text NOT NULL,
  choice text NOT NULL DEFAULT 'pending' CHECK(choice IN ('pending','accepted','hidden')),
  display_name text CHECK(length(trim(display_name)) BETWEEN 1 AND 40),
  selected boolean NOT NULL DEFAULT false,
  revision integer NOT NULL DEFAULT 0,
  UNIQUE(version_id,user_id),
  CHECK (choice<>'accepted' OR (user_id IS NOT NULL AND display_name IS NOT NULL)),
  CHECK (NOT selected OR choice='accepted'),
  CHECK (user_id IS NOT NULL OR (display_name IS NULL AND work=retained_work))
);
CREATE INDEX IF NOT EXISTS game_credits_by_member ON game_credits(user_id);

-- Distribution objections. Intake is independent of membership and of the target's visibility.
CREATE TABLE IF NOT EXISTS rights_cases (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email text NOT NULL, target text NOT NULL, work text NOT NULL, reason text NOT NULL,
  token_hash text NOT NULL UNIQUE, created_at timestamptz NOT NULL DEFAULT now(), verified_at timestamptz,
  app_id uuid REFERENCES apps(id), version_id uuid REFERENCES versions(id),
  revision integer NOT NULL DEFAULT 0,
  evidence_at timestamptz, attached_at timestamptz, asked_at timestamptz, answered_at timestamptz,
  outcome text CHECK(outcome IN ('missing','insufficient')), closed_at timestamptz,
  stopped boolean NOT NULL DEFAULT false,
  CHECK ((closed_at IS NULL)=(outcome IS NULL))
);
CREATE INDEX IF NOT EXISTS rights_by_game ON rights_cases(app_id);
CREATE TABLE IF NOT EXISTS rights_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  case_id uuid NOT NULL REFERENCES rights_cases(id), actor_id uuid NOT NULL REFERENCES users(id),
  kind text NOT NULL, content text NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
-- Local transport only. Same transaction as each action, so rolled-back actions never send notices.
CREATE TABLE IF NOT EXISTS rights_mail (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), case_id uuid NOT NULL REFERENCES rights_cases(id),
  recipient text NOT NULL, subject text NOT NULL, content text NOT NULL, link text,
  can_reply boolean NOT NULL DEFAULT false, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS rights_replies (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), mail_id uuid NOT NULL REFERENCES rights_mail(id),
  content text NOT NULL, arrived_at timestamptz NOT NULL DEFAULT now(), attached_at timestamptz
);
