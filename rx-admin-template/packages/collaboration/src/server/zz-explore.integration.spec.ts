import { writeFile } from 'node:fs/promises';
import { afterAll, beforeAll, it } from 'vitest';
import { startTestDatabase, type TestDatabase } from './test-database.testing.js';

let db: TestDatabase;
beforeAll(async () => {
  db = await startTestDatabase({ name: 'admin-explore' });
}, 180_000);
afterAll(async () => {
  await db?.stop();
});
it('explore', { timeout: 60_000 }, async () => {
  const views = await db.pool.query(`
    SELECT c.relname, c.relkind, c.reloptions, pg_get_userbyid(c.relowner) AS owner,
      (SELECT json_agg(json_build_object('n', a.attname, 't', format_type(a.atttypid, a.atttypmod)) ORDER BY a.attnum)
       FROM pg_attribute a WHERE a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped) AS cols,
      c.relacl::text AS acl
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND (c.relname LIKE 'admin\\_%' OR c.relname LIKE 'rx\\_team\\_%') ORDER BY c.relname`);
  const fns = await db.pool.query(`
    SELECT n.nspname, p.proname, pg_get_function_identity_arguments(p.oid) AS args, pg_get_function_result(p.oid) AS result,
      p.prosecdef, p.provolatile, p.proconfig, pg_get_userbyid(p.proowner) AS owner, p.proacl::text AS acl, p.proretset
    FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE (n.nspname = 'public' AND (p.proname LIKE 'admin\\_%' OR p.proname LIKE 'rx\\_team\\_%')) OR (n.nspname = 'admin_private' AND p.proname IN ('owned_work','can_read'))
    ORDER BY 1, 2`);
  await writeFile(
    '/private/tmp/claude-501/s/485229582602/scratchpad/s0-explore.json',
    JSON.stringify({ views: views.rows, fns: fns.rows }, null, 2)
  );
});
