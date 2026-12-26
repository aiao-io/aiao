/**
 * 打印托管 Supabase 项目要执行的完整 SQL，包在一个事务里。整段粘贴进 SQL Editor 执行，或 `psql --single-transaction -f`。
 *
 *   node scripts/supabase-setup-sql.mjs             # 新项目：从空库建起
 *   node scripts/supabase-setup-sql.mjs --upgrade   # 已经在用的库：升级到当前版本，保留数据，可重复执行
 *
 * - 新建：rx 系统表与同步函数、dev-rx-p2p 表结构、生产权限，顺序与 docker/init-db.sh 的初始化链一致；
 *   不含 docker/sql/00（本地 realtime 容器专用）与 03（示例业务表）。
 * - 升级：先把旧名的系统对象原地改名，再补齐系统对象、重放同步函数，最后照业务表重做一次变更日志，顺序见
 *   website/docs/migration/supabase-server-change-log.md。不含 01：它末尾的整库授权会放宽 public 下业务表的权限；
 *   在旧名的库上跑新建那一份，会另起一套新名的系统表，旧的触发器与日志都接不上。
 *   重做日志是一整条语句，Supabase 默认只给两分钟，所以开头关掉这个事务的语句时限。
 *   重做日志时有要人看过才能继续的，会列全再报错，这时什么都没改；看过没问题，在 BEGIN; 后面加一行
 *   SET LOCAL rx.change_log_confirmed = 'on'; 整段再执行一次。
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../..', import.meta.url));

const FUNCTIONS = ['docker/sql/02-rx-sync-functions.sql', 'docker/sql/04-rx-utils-functions.sql'];
const APPLICATION = 'apps/dev-rx-p2p/supabase/p2p-schema.sql';
const GRANTS = 'docker/sql/production/rx-change-grants.sql';
const SETUP = ['docker/sql/01-rx-system-tables.sql', ...FUNCTIONS, APPLICATION, GRANTS];
const UPGRADE = [
  'docker/sql/production/rx-rename-upgrade.sql',
  'docker/sql/production/rx-sync-access-upgrade.sql',
  ...FUNCTIONS,
  APPLICATION,
  'docker/sql/production/rx-change-log-rebuild.sql',
  GRANTS
];

const args = process.argv.slice(2);
const unknown = args.find(arg => arg !== '--upgrade');
if (unknown) throw new Error(`unknown argument ${unknown}: the only option is --upgrade`);

const upgrading = args.includes('--upgrade');
const files = upgrading ? UPGRADE : SETUP;
const sections = files.map(file => `-- ==== ${file} ====\n${readFileSync(`${root}${file}`, 'utf8')}`);
const opening = upgrading ? ['BEGIN;', 'SET LOCAL statement_timeout = 0;'] : ['BEGIN;'];
process.stdout.write([...opening, ...sections, 'COMMIT;', "NOTIFY pgrst, 'reload schema';", ''].join('\n'));
