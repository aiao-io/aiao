/**
 * 打印托管 Supabase 项目要执行的完整 SQL，包在一个事务里。整段粘贴进 SQL Editor 执行，或 `psql --single-transaction -f`。
 *
 *   node scripts/supabase-setup-sql.mjs             # 新项目：从空库建起
 *   node scripts/supabase-setup-sql.mjs --upgrade   # 已经在用的库：升级到当前版本，保留数据，可重复执行
 *
 * - 新建：rx 系统表与同步函数、dev-rx-p2p 表结构、生产权限，顺序与 docker/init-db.sh 的初始化链一致；
 *   不含 docker/sql/00（本地 realtime 容器专用）与 03（示例业务表）。
 * - 升级：先把旧名的系统对象原地改名，再补齐系统对象、重放同步函数，顺序见
 *   website/docs/migration/persisted-identifiers.md。不含 01：它末尾的整库授权会放宽 public 下业务表的权限；
 *   在旧名的库上跑新建那一份，会另起一套新名的系统表，旧的触发器与日志都接不上。
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../..', import.meta.url));

const FUNCTIONS = ['docker/sql/02-rx-sync-functions.sql', 'docker/sql/04-rx-utils-functions.sql'];
const APPLICATION = ['apps/dev-rx-p2p/supabase/p2p-schema.sql', 'docker/sql/production/rx-change-grants.sql'];
const SETUP = ['docker/sql/01-rx-system-tables.sql', ...FUNCTIONS, ...APPLICATION];
const UPGRADE = [
  'docker/sql/production/rx-rename-upgrade.sql',
  'docker/sql/production/rx-sync-access-upgrade.sql',
  ...FUNCTIONS,
  ...APPLICATION
];

const args = process.argv.slice(2);
const unknown = args.find(arg => arg !== '--upgrade');
if (unknown) throw new Error(`unknown argument ${unknown}: the only option is --upgrade`);

const files = args.includes('--upgrade') ? UPGRADE : SETUP;
const sections = files.map(file => `-- ==== ${file} ====\n${readFileSync(`${root}${file}`, 'utf8')}`);
process.stdout.write(['BEGIN;', ...sections, 'COMMIT;', "NOTIFY pgrst, 'reload schema';", ''].join('\n'));
