import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, it } from 'node:test';
import { pathToFileURL } from 'node:url';
import { collaborationRoot, migrationsRoot, teamSqlRoot, workspaceRoot } from './lib/paths.mjs';
import { installedSql, migrationManifest, migrationNotes, teamManifestPrefix, teamSqlFiles } from './lib/stack.mjs';

/**
 * 迁移的回滚说明门禁（ADMIN-US-217 AC#8）：安装集里的每个迁移——团队 SQL 01～07（ADMIN-US-290 阶段 A）与 `supabase/migrations/`
 * 里的产品迁移——都必须在协作包的 `supabase/migrations.json` 登记能否回滚、对数据的影响、回滚办法与前向修复办法，且不多不少、顺序与安装顺序一致。
 * 新增迁移不补说明，产品根的 test 就不通过。
 */
const fields = ['name', 'summary', 'reversible', 'previousRelease', 'dataImpact', 'rollback', 'forwardFix'];

describe('迁移清单（ADMIN-US-290 AC#1）', () => {
  it('按安装顺序先列团队 SQL 01～07（不含平台默认的授权函数 08），再列产品迁移；每项带文件内容的 sha256', async () => {
    const team = await teamSqlFiles();
    assert.equal(teamSqlRoot, path.join(workspaceRoot, 'packages', 'rx-plugin-team'));
    assert.deepEqual(
      team.map(file => path.basename(file).slice(0, 2)),
      ['01', '02', '03', '04', '05', '06', '07']
    );
    assert.ok(!team.includes('sql/08-default-grants.sql'));
    const files = (await readdir(migrationsRoot)).filter(name => name.endsWith('.sql')).sort();
    const manifest = await migrationManifest();
    assert.deepEqual(
      manifest.map(entry => entry.name),
      [...team.map(file => `${teamManifestPrefix}${file}`), ...files]
    );
    const sha256 = async file =>
      createHash('sha256')
        .update(await readFile(file))
        .digest('hex');
    const installed = [
      ...team.map(file => path.join(teamSqlRoot, file)),
      ...files.map(name => path.join(migrationsRoot, name))
    ];
    assert.deepEqual(
      (await installedSql()).map(({ file }) => file),
      installed
    );
    assert.equal(manifest[0].sha256, await sha256(installed[0]));
    assert.equal(manifest.at(-1).sha256, await sha256(installed.at(-1)));
  });

  it('清单里的团队 SQL 就是协作包的安装清单装的那七个文件，目录也是同一个包', async () => {
    const installer = path.join(collaborationRoot, 'dist', 'server', 'server', 'install.js');
    const { teamScripts, teamSqlDirectory } = await import(pathToFileURL(installer).href);
    assert.deepEqual(await teamSqlFiles(), teamScripts);
    assert.equal(teamSqlRoot, await teamSqlDirectory());
  });
});

describe('迁移的回滚说明', () => {
  it('每个迁移都有完整的说明，与迁移清单一一对应（团队 SQL 在前、产品迁移在后）', async () => {
    const { migrations } = JSON.parse(
      await readFile(path.join(collaborationRoot, 'supabase', 'migrations.json'), 'utf8')
    );
    assert.deepEqual(
      migrations.map(note => note.name),
      (await migrationManifest()).map(entry => entry.name)
    );
    for (const note of migrations) {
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
});
