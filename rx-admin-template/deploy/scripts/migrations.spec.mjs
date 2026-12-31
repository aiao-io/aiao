import { migrationsDirectory, teamSqlDirectory } from '@aiao/rx-collaboration/server';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, it } from 'node:test';
import { pathToFileURL } from 'node:url';
import { collaborationRoot, shopRoot } from './lib/paths.mjs';
import {
  installedSql,
  migrationManifest,
  migrationNotes,
  readMigrationNotes,
  teamManifestPrefix,
  teamSqlFiles
} from './lib/stack.mjs';

/**
 * 迁移的回滚说明门禁（ADMIN-US-217 AC#8）：安装集里的每个迁移——团队 SQL 01～07（ADMIN-US-290 阶段 A）、协作包的迁移与商城的迁移——都必须
 * 登记能否回滚、对数据的影响、回滚办法与前向修复办法，且不多不少、顺序与安装顺序一致。前两种写在协作包的 `supabase/migrations.json`，商城的
 * 写在它自己目录的 `migrations.json`。新增迁移不补说明，产品根的 test 就不通过。
 *
 * 三种各有几份写死在这里：清单与说明读的是同样几个目录，漏读一个目录时两边一起少，互相比对看不出来。
 */
const fields = ['name', 'summary', 'reversible', 'previousRelease', 'dataImpact', 'rollback', 'forwardFix'];

describe('迁移清单（ADMIN-US-290 AC#1）', () => {
  it('按安装顺序列出 7 份团队 SQL（不含平台默认的授权函数 08）、21 份协作包迁移与 6 份商城迁移；每项带文件内容的 sha256', async () => {
    const directories = [await teamSqlDirectory(), await migrationsDirectory(), path.join(shopRoot, 'migrations')];
    const sqlIn = async directory => (await readdir(directory)).filter(name => name.endsWith('.sql')).sort();
    const [team, own, shop] = [await teamSqlFiles(), await sqlIn(directories[1]), await sqlIn(directories[2])];
    assert.deepEqual(
      team.map(file => path.basename(file).slice(0, 2)),
      ['01', '02', '03', '04', '05', '06', '07']
    );
    assert.deepEqual([own.length, shop.length], [21, 6]);
    const manifest = await migrationManifest();
    assert.equal(manifest.length, 34);
    assert.deepEqual(
      manifest.map(entry => entry.name),
      [...team.map(file => `${teamManifestPrefix}${file}`), ...own, ...shop]
    );
    const installed = [team, own, shop].flatMap((names, index) =>
      names.map(name => path.join(directories[index], name))
    );
    assert.deepEqual(
      (await installedSql()).map(({ file }) => file),
      installed
    );
    const sha256 = async file =>
      createHash('sha256')
        .update(await readFile(file))
        .digest('hex');
    for (const at of [0, 7, 28, 33]) assert.equal(manifest[at].sha256, await sha256(installed[at]), manifest[at].name);
  });

  it('清单里的团队 SQL 就是协作包的安装清单装的那七个文件', async () => {
    const installer = path.join(collaborationRoot, 'dist', 'server', 'install.js');
    const { teamScripts } = await import(pathToFileURL(installer).href);
    assert.deepEqual(await teamSqlFiles(), teamScripts);
  });
});

describe('迁移的回滚说明', () => {
  it('34 份迁移都有完整的说明，与迁移清单一一对应（团队 SQL、协作包、商城）', async () => {
    const notes = await readMigrationNotes();
    assert.equal(notes.length, 34);
    assert.deepEqual(
      notes.map(note => note.name),
      (await migrationManifest()).map(entry => entry.name)
    );
    for (const note of notes) {
      assert.deepEqual(Object.keys(note), fields, note.name);
      assert.equal(typeof note.reversible, 'boolean', note.name);
      for (const field of fields.filter(name => name !== 'reversible'))
        assert.ok(typeof note[field] === 'string' && note[field].trim().length > 0, `${note.name} 缺少 ${field}`);
    }
  });
});

describe('回滚时列出比目标发布新的迁移', () => {
  it('目标发布没有的迁移与同名但内容不同的迁移都列出（附回滚说明），两边相同的不列', async () => {
    const current = {
      migrations: [
        { name: '202611180001_service_role.sql', sha256: 'a' },
        { name: '202611290001_team_grants.sql', sha256: 'b-new' },
        { name: '202611180003_audit_archive.sql', sha256: 'c' }
      ]
    };
    const target = {
      migrations: [
        { name: '202611180001_service_role.sql', sha256: 'a' },
        { name: '202611290001_team_grants.sql', sha256: 'b-old' }
      ]
    };
    const notes = await migrationNotes(current, target);
    assert.deepEqual(
      notes.map(note => [note.name, note.change, note.reversible]),
      [
        ['202611290001_team_grants.sql', 'changed', false],
        ['202611180003_audit_archive.sql', 'added', true]
      ]
    );
    assert.ok(notes.every(note => note.rollback && note.forwardFix));
    assert.deepEqual(await migrationNotes(current, current), []);
  });

  it('商城的迁移同样附上它自己目录里的说明；两边都没登记的写明没有登记', async () => {
    const current = {
      migrations: [
        { name: '202612130284_orders.sql', sha256: 'a' },
        { name: '202699999999_unknown.sql', sha256: 'b' }
      ]
    };
    const [orders, unknown] = await migrationNotes(current, null);
    assert.match(orders.rollback, /DROP TABLE IF EXISTS public\.admin_order_items/);
    assert.equal(unknown.rollback, '没有登记回滚说明');
  });
});
