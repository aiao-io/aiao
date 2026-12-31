import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { loadDeclaration, runSchemaManifest, serialize } from './schema-manifest.mjs';

/**
 * 数据模式清单的生成命令与门禁（ADMIN-US-246 AC#2 第四种、AC#10）：夹具是临时目录里的注册清单模块（与三端
 * `workbench-entities.ts` 同样导出 `ENTITIES` 与 `WORKBENCH_SCHEMA_VERSION`），清单与指纹表也写在临时目录里。
 */

/** 一个属性的声明源码。 */
const property = (name, type, extra = {}) =>
  `{ name: ${JSON.stringify(name)}, type: PropertyType.${type}${Object.entries(extra)
    .map(([key, value]) => `, ${key}: ${JSON.stringify(value)}`)
    .join('')} }`;
/** 一个实体的声明源码；`uniques` 是表级的组合唯一，每项列出属性名。 */
const entity = (name, namespace, properties, uniques = []) => `
@Entity({ name: '${name}', namespace: '${namespace}', tableName: '${namespace}_${name.toLowerCase()}', properties: [${properties.join(', ')}], indexes: ${JSON.stringify(
  uniques.map(names => ({ name: `by_${names.join('_')}`, properties: names, unique: true }))
)} })
class ${name} extends EntityBase {}`;

/** 资产（名称、状态）与项目（标题、进行中）：AC#10 的「已登记编号 2 的清单含资产与项目两个工作台实体」。 */
const asset = (extra = [], uniques = []) =>
  entity(
    'Asset',
    'assets',
    [property('name', 'string', { required: true }), property('status', 'string', { nullable: true }), ...extra],
    uniques
  );
const project = (namespace = 'planning', active = 'boolean') =>
  entity('Project', namespace, [property('title', 'string', { required: true }), property('active', active)]);

/** 一份注册清单模块：实体声明、`ENTITIES` 与内置编号。 */
const declaration = (version, classes, bodies) => `
import { Entity, EntityBase, PropertyType } from '@aiao/rx';
${bodies.join('\n')}
export const ENTITIES = [${classes.join(', ')}] as const;
export const WORKBENCH_SCHEMA_VERSION = ${version};
`;

async function withWorkspace(run) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'admin-schema-manifest-'));
  const files = { manifest: path.join(dir, 'collaboration-schema.json'), lock: path.join(dir, 'lock.json') };
  let count = 0;
  const declare = async (source, name = `declaration-${count++}`) => {
    const file = path.join(dir, `${name}.ts`);
    await writeFile(file, source);
    return file;
  };
  /** 用一份或几份注册清单跑一次生成（或门禁）。 */
  const runWith = async (sources, check = false) =>
    runSchemaManifest({ entities: await Promise.all(sources.map(source => declare(source))), ...files, check });
  const read = async () => ({
    manifest: await readFile(files.manifest, 'utf8'),
    lock: await readFile(files.lock, 'utf8')
  });
  try {
    return await run({ runWith, declare, read, files });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

const v1 = declaration(1, ['Asset'], [asset()]);
const v2 = declaration(2, ['Asset', 'Project'], [asset(), project()]);

/** 先登记编号 1（资产）与编号 2（资产与项目）。 */
async function lockedV2(runWith) {
  assert.equal((await runWith([v1])).ok, true);
  const second = await runWith([v2]);
  assert.equal(second.ok, true, second.lines.join('\n'));
  assert.equal(second.appended, true);
}

test('生成：三端注册清单逐字相同才写出；新编号追加一行指纹，同一编号重跑没有改动；门禁随之通过', async () => {
  await withWorkspace(async ({ runWith, read }) => {
    await lockedV2(runWith);
    const written = await read();
    const manifest = JSON.parse(written.manifest);
    assert.equal(manifest.schemaVersion, 2);
    assert.deepEqual(
      manifest.entities.map(item => `${item.namespace}/${item.entity}`),
      ['assets/Asset', 'planning/Project']
    );
    assert.equal(written.manifest, serialize(manifest));
    const lock = JSON.parse(written.lock);
    assert.deepEqual(
      lock.versions.map(entry => entry.schemaVersion),
      [1, 2]
    );
    assert.deepEqual(lock.versions[1].entities, {
      'assets/Asset': { name: 'string', status: 'string' },
      'planning/Project': { title: 'string', active: 'boolean' }
    });
    const again = await runWith([v2, v2, v2]);
    assert.deepEqual([again.ok, again.wrote], [true, []]);
    assert.deepEqual(await read(), written);
    assert.deepEqual(await runWith([v2], true), { ok: true, lines: [], wrote: [] });
    const differ = await runWith([v2, declaration(2, ['Asset'], [asset()])]);
    assert.equal(differ.ok, false);
    assert.match(differ.lines[0], /declaration-\d+\.ts generates a different manifest than .*declaration-\d+\.ts:/);
    assert.deepEqual(differ.lines.slice(1), ['  planning/Project: missing']);
  });
});

test('AC#10：删实体、删字段、给已有实体加不可空的字段、改取值类型、换命名空间，五次都判为失败并写明本轮不支持；不写出清单，指纹表不追加', async () => {
  await withWorkspace(async ({ runWith, read }) => {
    await lockedV2(runWith);
    const before = await read();
    const cases = [
      ['删掉项目实体', declaration(3, ['Asset'], [asset()]), ['planning/Project: workbench entity removed']],
      [
        '删掉资产的一个字段',
        declaration(3, ['Asset', 'Project'], [entity('Asset', 'assets', [property('name', 'string')]), project()]),
        ['assets/Asset.status: field removed']
      ],
      [
        '给资产加一个不可空的字段',
        declaration(3, ['Asset', 'Project'], [asset([property('serial', 'string')]), project()]),
        ['assets/Asset.serial: field added to an existing workbench entity must be nullable and not required']
      ],
      [
        '把项目的一个字段改成另一种取值类型',
        declaration(3, ['Asset', 'Project'], [asset(), project('planning', 'string')]),
        ['planning/Project.active: value type changed from "boolean" to "string"']
      ],
      [
        '把项目实体换一个命名空间',
        declaration(3, ['Asset', 'Project'], [asset(), project('projects')]),
        ['planning/Project: workbench entity moved to namespace "projects"']
      ]
    ];
    for (const [name, source, expected] of cases) {
      for (const check of [false, true]) {
        const result = await runWith([source], check);
        assert.equal(result.ok, false, name);
        assert.deepEqual(
          result.lines.filter(line => line.includes('not supported in this release')).map(line => line.split(' — ')[0]),
          expected,
          name
        );
        assert.deepEqual(result.wrote, [], name);
      }
      assert.deepEqual(await read(), before, `${name}：清单与指纹表都没有改动`);
    }
  });
});

test('ADMIN-US-292：给已有实体加可空字段照常写出清单、追加一行指纹，门禁通过；带默认值时生成与门禁都拒绝，不写任何文件', async () => {
  await withWorkspace(async ({ runWith, read }) => {
    await lockedV2(runWith);
    const before = await read();
    const added = extra =>
      declaration(
        3,
        ['Asset', 'Project'],
        [asset([property('serial', 'string', { nullable: true, ...extra })]), project()]
      );
    for (const check of [false, true]) {
      const refused = await runWith([added({ default: '无' })], check);
      assert.equal(refused.ok, false);
      assert.match(refused.lines.at(-1), /^assets\/Asset\.serial: .* cannot have a default value/);
    }
    assert.deepEqual(await read(), before);
    const written = await runWith([added()]);
    assert.deepEqual([written.ok, written.appended, written.version], [true, true, 3], written.lines.join('\n'));
    assert.equal(JSON.parse((await read()).lock).versions[2].entities['assets/Asset'].serial, 'string');
    assert.deepEqual(await runWith([added()], true), { ok: true, lines: [], wrote: [] });
  });
});

test('后加字段的默认值与存储约束逐端判定：清单里看不出，只有某一端写了时生成与门禁都拒绝，并写明是哪一端；不写任何文件', async () => {
  await withWorkspace(async ({ runWith, declare, read, files }) => {
    await lockedV2(runWith);
    const before = await read();
    const added = (extra = {}, uniques = []) =>
      declaration(
        3,
        ['Asset', 'Project'],
        [asset([property('serial', 'string', { nullable: true, ...extra })], uniques), project()]
      );
    const names = ['first', 'second', 'third'];
    /** 三端都加 `serial`，只有 `wrong` 里列出的那几端另外写了 `source`。 */
    const runThree = async (wrong, source, check) => {
      const entities = names.map(name => declare(wrong.includes(name) ? source : added(), name));
      return runSchemaManifest({ entities: await Promise.all(entities), ...files, check });
    };
    const withDefault = added({ default: '无' });
    const withUnique = added({}, [['name', 'serial']]);
    const cases = [
      [['second'], withDefault, 'cannot have a default value'],
      [['third'], withDefault, 'cannot have a default value'],
      [['first', 'third'], withDefault, 'cannot have a default value'],
      [['third'], withUnique, 'cannot be used in a storage constraint']
    ];
    for (const [wrong, source, reason] of cases) {
      for (const check of [false, true]) {
        const label = `${wrong.join('、')}：${reason}${check ? '（门禁）' : ''}`;
        const result = await runThree(wrong, source, check);
        assert.equal(result.ok, false, label);
        const late = result.lines.filter(line => line.includes('a field added to an existing entity'));
        assert.deepEqual(
          late.map(line => /([a-z]+)\.ts: assets\/Asset\.serial: (.*) \(/.exec(line)?.slice(1)),
          wrong.map(name => [name, `a field added to an existing entity ${reason}`]),
          label
        );
        assert.deepEqual(result.wrote, [], label);
      }
    }
    // 三端都写了：清单一级的同一个问题只列一次
    const everywhere = await runThree(names, withDefault, false);
    assert.equal(everywhere.lines.length, 1);
    assert.match(everywhere.lines[0], /^assets\/Asset\.serial: .* cannot have a default value/);
    assert.deepEqual(await read(), before);
    assert.equal((await runThree([], '', false)).appended, true);
  });
});

test('AC#2 第四种：清单与按注册清单生成的结果不同时门禁失败并指出差异；内容改了而编号不变，生成与门禁都失败', async () => {
  await withWorkspace(async ({ runWith, read, files }) => {
    await lockedV2(runWith);
    const written = await read();
    const edited = JSON.parse(written.manifest);
    edited.entities[0].fields.find(field => field.field === 'name').required = false;
    await writeFile(files.manifest, serialize(edited));
    const drift = await runWith([v2], true);
    assert.equal(drift.ok, false);
    assert.deepEqual(drift.lines, [
      'schema/collaboration-schema.json differs from what the registration list generates:',
      '  assets/Asset.name.required: expected true, found false'
    ]);
    // 重新生成即恢复成注册清单的结果
    assert.equal((await runWith([v2])).ok, true);
    assert.deepEqual(await read(), written);

    const tightened = declaration(
      2,
      ['Asset', 'Project'],
      [
        asset(),
        entity('Project', 'planning', [
          property('title', 'string', { required: true, unique: true }),
          property('active', 'boolean')
        ])
      ]
    );
    for (const check of [false, true]) {
      const result = await runWith([tightened], check);
      assert.equal(result.ok, false);
      assert.match(result.lines.at(-1), /content changed but the schema version was not raised: version 2/);
    }
    assert.deepEqual(await read(), written);
    // 提高编号之后，只收紧约束是本轮支持的变更
    const raised = await runWith([tightened.replace('WORKBENCH_SCHEMA_VERSION = 2', 'WORKBENCH_SCHEMA_VERSION = 3')]);
    assert.deepEqual([raised.ok, raised.appended], [true, true]);
  });
});

test('注册清单过不了启动期校验（含提交通道放不下的字段）时不生成，报出是哪一份、哪个实体与字段', async () => {
  await withWorkspace(async ({ runWith }) => {
    const bad = declaration(1, ['Asset'], [asset([property('payload', 'json', { nullable: true })])]);
    const result = await runWith([bad]);
    assert.equal(result.ok, false);
    assert.match(result.lines[0], /declaration-0\.ts: Workbench entity declaration is invalid/);
    assert.match(result.lines[0], /workbench entity "assets\/Asset" field "payload": value type "json"/);
  });
});

test('注册清单按包名引用的协作包与生成函数是同一份模块：错误类与模块级的登记表两边通用', async () => {
  await withWorkspace(async ({ declare }) => {
    // 注册清单这一侧把它按包名引用到的交出来，与脚本装进同一份模块的生成函数逐个比；三端从 `./auth` 取启动期校验
    const entry = await declare(`
import { WorkbenchEntityError } from '@aiao/rx-collaboration/auth';
import * as schema from '@aiao/rx-collaboration/schema';
export const ENTITIES = [WorkbenchEntityError, schema];
export const WORKBENCH_SCHEMA_VERSION = 1;
`);
    const { ENTITIES, WORKBENCH_SCHEMA_VERSION, ...tools } = await loadDeclaration(entry, path.dirname(entry), 0);
    const [errorFromAuth, schema] = ENTITIES;
    assert.equal(WORKBENCH_SCHEMA_VERSION, 1);
    assert.equal(tools.WorkbenchEntityError, errorFromAuth, 'two copies of the collaboration package: ./auth');
    for (const [name, tool] of Object.entries(tools))
      assert.equal(tool, schema[name], `two copies of the collaboration package: ${name}`);
  });
});
