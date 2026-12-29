import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { pool } from "./pool.js";

const __dirname = dirname(fileURLToPath(import.meta.url));

async function migrate() {
  const sql = readFileSync(join(__dirname, "schema.sql"), "utf8");
  await pool.query("BEGIN");
  try {
    await pool.query(sql);
    await pool.query(`
      ALTER TABLE case_evidence
        ALTER COLUMN size_bytes TYPE BIGINT USING size_bytes::BIGINT;
      ALTER TABLE submission_files
        ALTER COLUMN size_bytes TYPE BIGINT USING size_bytes::BIGINT;
      ALTER TABLE audit_logs
        ALTER COLUMN resource_id TYPE TEXT USING resource_id::TEXT;
      ALTER TABLE deliverables
        ADD COLUMN IF NOT EXISTS max_score INTEGER NOT NULL DEFAULT 100;
      ALTER TABLE cases
        ADD COLUMN IF NOT EXISTS sort_order INTEGER NOT NULL DEFAULT 0;
      CREATE INDEX IF NOT EXISTS idx_cases_org_sort
        ON cases(organization_id, sort_order, created_at);
      ALTER TABLE users
        ADD COLUMN IF NOT EXISTS must_change_password BOOLEAN NOT NULL DEFAULT false;
      ALTER TABLE users
        ADD COLUMN IF NOT EXISTS password_changed_at TIMESTAMPTZ;
      ALTER TABLE users
        ADD COLUMN IF NOT EXISTS phone TEXT,
        ADD COLUMN IF NOT EXISTS mfa_channel TEXT NOT NULL DEFAULT 'email'
          CHECK (mfa_channel IN ('email', 'sms'));
      CREATE TABLE IF NOT EXISTS login_challenges (
        id UUID PRIMARY KEY,
        user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        code_hash TEXT NOT NULL,
        attempts INTEGER NOT NULL DEFAULT 0,
        sends INTEGER NOT NULL DEFAULT 1,
        last_sent_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        expires_at TIMESTAMPTZ NOT NULL,
        consumed_at TIMESTAMPTZ,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS idx_login_challenges_user ON login_challenges(user_id);
    `);
    await pool.query(`
      CREATE TABLE IF NOT EXISTS award_definitions (
        code TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        kind TEXT NOT NULL CHECK (kind IN ('milestone', 'score', 'rank')),
        tier TEXT NOT NULL DEFAULT 'bronze' CHECK (tier IN ('bronze', 'silver', 'gold', 'platinum')),
        sort_order INTEGER NOT NULL DEFAULT 0
      );
      CREATE TABLE IF NOT EXISTS user_awards (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
        award_code TEXT NOT NULL REFERENCES award_definitions(code) ON DELETE CASCADE,
        granted_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        UNIQUE (user_id, award_code)
      );
      CREATE INDEX IF NOT EXISTS idx_user_awards_org ON user_awards(organization_id, granted_at DESC);
      CREATE INDEX IF NOT EXISTS idx_user_awards_user ON user_awards(user_id);
      ALTER TABLE award_definitions
        ADD COLUMN IF NOT EXISTS tier TEXT NOT NULL DEFAULT 'bronze';
    `);
    await pool.query("COMMIT");
    const { ensureAwardDefinitions } = await import("../lib/awards.js");
    await ensureAwardDefinitions();
    const { approveAccessForExistingWork } = await import("../lib/caseAccess.js");
    await approveAccessForExistingWork();
    console.log("Migration complete (non-destructive v2 schema update).");
  } catch (error) {
    await pool.query("ROLLBACK");
    throw error;
  }
  await pool.end();
}

migrate().catch(async (err) => {
  console.error(err);
  await pool.end();
  process.exit(1);
});
