// 从 git 历史取出旧版的安装用 SQL，压成 `sql.json.br`，并在 `releases.json` 里写下每个文件的 sha256。要有 aiao-io/aiao 的完整历史。
//
//   node build.mjs           按 releases.json 里登记的提交与目录重新生成
//   node build.mjs --check   只核对：登记的 sha256 与提交里的文件一致，压缩包里的内容也一致；不一致就失败
//
// 压缩包是「sha256 → 文件内容」的 JSON，几版里内容相同的文件只存一份。旧版不会再变，只有增减版本时才重新生成。
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { brotliCompressSync, brotliDecompressSync, constants } from 'node:zlib';

/** 首次安装执行的平台脚本，升级与退回的用例用到的旧版脚本也都在里面。 */
const platformScripts = [
  '01-rx-system-tables.sql',
  '02-rx-sync-functions.sql',
  '04-rx-utils-functions.sql',
  'production/rx-change-grants.sql'
];
/** 团队 SQL：三版与现在逐字相同，不存内容，只记下合起来的 sha256。 */
const teamScripts = [
  '01-teams.sql',
  '02-members-scopes.sql',
  '03-invitations.sql',
  '04-members.sql',
  '05-realtime.sql',
  '06-commits.sql',
  '07-pulls.sql'
].map(script => `packages/rx-plugin-team/sql/${script}`);
const at = file => new URL(file, import.meta.url);
const git = (...args) => execFileSync('git', args, { cwd: import.meta.dirname, encoding: 'utf8', maxBuffer: 2 ** 26 });
const sha256 = text => createHash('sha256').update(text).digest('hex');

/** 一个版本要存的文件：存下来的名字 → 内容。 */
function filesOf({ commit, sources }) {
  const migrations = git('ls-tree', '--full-tree', '--name-only', commit, `${sources.migrations}/`)
    .split('\n')
    .filter(file => file.endsWith('.sql'))
    .map(file => file.slice(sources.migrations.length + 1));
  const wanted = { platform: platformScripts, migrations };
  return Object.entries(wanted).flatMap(([directory, names]) =>
    names.map(name => [`${directory}/${name}`, git('show', `${commit}:${sources[directory]}/${name}`)])
  );
}

const teamSqlOf = ({ commit }) => sha256(teamScripts.map(script => git('show', `${commit}:${script}`)).join(''));

const registered = JSON.parse(await readFile(at('releases.json'), 'utf8'));
const contents = new Map();
const releases = {};
for (const [name, release] of Object.entries(registered.releases)) {
  const files = filesOf(release).map(([file, text]) => [file, sha256(text), text]);
  // 同一个文件的几版挨着存，压得最小
  for (const [file, digest, text] of files) if (!contents.has(digest)) contents.set(digest, [file, text]);
  releases[name] = { ...release, files: Object.fromEntries(files.map(([file, digest]) => [file, digest])) };
}
const [teamSql, ...others] = new Set(Object.values(releases).map(teamSqlOf));
assert.deepEqual(others, [], '几版的团队 SQL 不一样：要把旧的也存进来，造旧库时经安装选项的 team 给出');
const ordered = [...contents].sort(([, [one]], [, [other]]) => (one < other ? -1 : Number(one > other)));
const sql = Object.fromEntries(ordered.map(([digest, [, text]]) => [digest, text]));

if (process.argv.includes('--check')) {
  assert.deepEqual(registered, { ...registered, teamSql, releases }, 'releases.json 与提交里的文件对不上');
  assert.deepEqual(JSON.parse(brotliDecompressSync(await readFile(at('sql.json.br')))), sql, '压缩包的内容对不上');
} else {
  const text = JSON.stringify(sql);
  const packed = brotliCompressSync(text, {
    params: {
      [constants.BROTLI_PARAM_LGWIN]: constants.BROTLI_MAX_WINDOW_BITS,
      [constants.BROTLI_PARAM_SIZE_HINT]: text.length
    }
  });
  await writeFile(at('sql.json.br'), packed);
  await writeFile(at('releases.json'), `${JSON.stringify({ ...registered, teamSql, releases }, null, 2)}\n`);
  console.info(`${contents.size} 份 SQL，${text.length} 字节，压缩后 ${packed.length} 字节`);
}
