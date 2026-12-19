import { trialAccountEmail } from "@zm/platform-contracts";
import { config } from "./config.js";
import { Database, one, audit } from "./db.js";
import { ensure } from "./common.js";
import { resolveIdentity } from "./auth.js";

// Public local-test fixture verifier. The web server and signup code do not import this script.
const fixtureHash = "scrypt$131072$8$1$B8wleJl3xKamQbnXDM5hkQ$E50EOMg_LVfBVJZRWpktbG_lMXE5ws8JR50oCGdUBnAHqARPun5yV18YQFLeMEDAepL2LM7UBIlwayj4SbHUTw";
const cfg = config();
const loopback = new Set(["localhost", "127.0.0.1", "[::1]"]);
ensure(cfg.testAuth && loopback.has(new URL(cfg.databaseUrl).hostname) && loopback.has(new URL(cfg.webOrigin).hostname),
  400, "LOCAL_TRIAL_REQUIRED");
const db = new Database(cfg.databaseUrl);
try {
  await db.migrate();
  await db.transaction(async tx => {
    const fixtures = await tx.query<{provider:string; subject:string}>(
      `SELECT DISTINCT ON (u.id) i.provider,i.subject FROM identities i JOIN users u ON u.id=i.user_id
       WHERE u.status<>'withdrawn' AND u.account_email IS NULL AND i.provider IN ('google','github')
         AND i.subject IN ('trial:owner','trial:alice','trial:bob','trial:leaver')
       ORDER BY u.id,(i.provider='google') DESC`);
    for (const {provider,subject} of fixtures.rows) {
      await resolveIdentity(tx, cfg, provider, subject, false, trialAccountEmail(subject.slice(6), provider));
    }
    const email = trialAccountEmail("owner", "google");
    const id = await resolveIdentity(tx, cfg, "google", "trial:owner", true, email, true);
    const owner = await one(tx, "SELECT 1 FROM users WHERE id=$1 AND operator AND status='active' AND account_email=$2", [id,email]);
    if (!owner) return;
    if (await one(tx, "SELECT 1 FROM audit_events WHERE action='trial.admin_seeded' AND target_id=$1", [id])) return;
    const credential = await one(tx, "SELECT 1 FROM email_credentials WHERE user_id=$1", [id]);
    if (credential) return;
    await tx.query("INSERT INTO identities(provider,subject,user_id) VALUES('email',$1,$2)", [email,id]);
    await tx.query("INSERT INTO email_credentials(user_id,password_hash) VALUES($1,$2)", [id,fixtureHash]);
    await audit(tx, null, "trial.admin_seeded", id);
  });
} finally {
  await db.close();
}
