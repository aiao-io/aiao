import { getEntityMetadata } from '@aiao/rx';
import { channelManifest, checkSchemaManifest, parseSchemaLock } from '@aiao/rx-collaboration/testing';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { appConfig } from '../app-config';
import { createWorkbenchI18n } from '../i18n/workbench-i18n';
import { collaborationLabels } from './collaboration-labels';
import { ENTITIES, WORKBENCH_SCHEMA_VERSION } from './workbench-entities';

/**
 * 读取产品根 `schema/` 下的文件：数据模式清单（`collaboration-schema.json`，部署登记为工作台的数据模式）与只追加的指纹表
 * （`collaboration-schema.lock.json`）。三端各有这组用例（ADMIN-US-246），保证清单就是本端注册清单生成的结果。
 * 路径相对当前用例文件（happy-dom 环境下 `import.meta.url` 不是文件地址）。
 */
function readSchemaFile(name: string): unknown {
  const testPath = expect.getState().testPath;
  if (!testPath) throw new Error('当前用例的文件路径不可用');
  return JSON.parse(readFileSync(resolve(dirname(testPath), '../../../../../schema', name), 'utf8'));
}

describe('数据模式清单与注册清单一致（ADMIN-US-246）', () => {
  it('清单就是注册清单按注册顺序生成的结果、编号是内置编号；指纹表登记了这个编号且内容相同，相对上一编号没有本轮不支持的变更', async () => {
    const generated = channelManifest(ENTITIES, WORKBENCH_SCHEMA_VERSION);
    const lock = parseSchemaLock(readSchemaFile('collaboration-schema.lock.json'));
    expect(await checkSchemaManifest(generated, readSchemaFile('collaboration-schema.json'), lock, ENTITIES)).toEqual(
      []
    );
  });

  it('注册清单就是工作台实体的唯一声明：清单里的实体逐个就是注册的实体，资产、planning 与商品都在，没有只在本机的实体', () => {
    const manifest = readSchemaFile('collaboration-schema.json') as {
      entities: { namespace: string; entity: string }[];
    };
    const registered = ENTITIES.map(entity => getEntityMetadata(entity)).map(item => `${item.namespace}/${item.name}`);
    expect(manifest.entities.map(item => `${item.namespace}/${item.entity}`)).toEqual(registered);
    expect(registered).toEqual(
      expect.arrayContaining(['assets/Asset', 'planning/Project', 'planning/Milestone', 'catalog/CatalogItem'])
    );
  });

  it('注册的每个实体在协作界面都有标签（中文原文），实体与字段的标签在英文界面都有译文', () => {
    const manifest = readSchemaFile('collaboration-schema.json') as {
      entities: { entity: string; fields: { field: string; displayName: string; source: string }[] }[];
    };
    const runtime = createWorkbenchI18n(appConfig, 'en');
    const english = (label: string) => runtime.t(`collaboration.${label}`);
    for (const { entity, fields } of manifest.entities) {
      const label = collaborationLabels.entity(entity);
      expect(label, entity).not.toBe(entity);
      expect(english(label), label).not.toMatch(/\p{Script=Han}/u);
      for (const { field, displayName } of fields.filter(({ source }) => source !== 'system')) {
        const shown = collaborationLabels.field(entity, field, displayName);
        expect(english(shown), `${entity}.${field}`).not.toMatch(/\p{Script=Han}/u);
      }
    }
    runtime.destroy();
  });

  it('内置编号是从 1 开始的整数，就是指纹表里最高的编号', () => {
    const lock = parseSchemaLock(readSchemaFile('collaboration-schema.lock.json'));
    expect(Number.isSafeInteger(WORKBENCH_SCHEMA_VERSION) && WORKBENCH_SCHEMA_VERSION >= 1).toBe(true);
    expect(lock.versions.at(-1)?.schemaVersion).toBe(WORKBENCH_SCHEMA_VERSION);
  });
});
