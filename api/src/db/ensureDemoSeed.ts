import { pool, query } from "./pool.js";
import { seedDatabase } from "./seed.js";

/** Seed demo data once when the database has no users (Docker first boot). */
async function ensureDemoSeed() {
  const existing = await query<{ count: string }>("SELECT COUNT(*)::text AS count FROM users");
  const userCount = Number(existing.rows[0]?.count ?? 0);

  if (userCount > 0) {
    console.log(`Database already has ${userCount} user(s) — skipping demo seed.`);
    return;
  }

  console.log("Empty database — loading demo seed…");
  await seedDatabase();
}

ensureDemoSeed().catch(async (err) => {
  console.error(err);
  process.exitCode = 1;
}).finally(async () => {
  await pool.end();
});
