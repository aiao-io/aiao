import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const migrations = fileURLToPath(new URL('../../../supabase/migrations/', import.meta.url));

/** 全部产品迁移的 SQL：去掉整行注释，按名称排序。 */
async function statements(): Promise<{ name: string; sql: string }[]> {
  const names = (await readdir(migrations)).filter(name => name.endsWith('.sql')).sort();
  return Promise.all(
    names.map(async name => ({
      name,
      sql: (await readFile(path.join(migrations, name), 'utf8')).replace(/^\s*--.*$/gm, '')
    }))
  );
}

describe('产品迁移不碰别人的对象（ADMIN-US-291）', () => {
  it('只删自己建过的：public 里被删的表、视图、函数，名字都由某个产品迁移建出。库可能与别的应用共用，删一个自己不再建的名字，删到的只会是别人的数据', async () => {
    const files = await statements();
    const created = new Set(
      files.flatMap(({ sql }) =>
        [
          ...sql.matchAll(
            /CREATE (?:OR REPLACE )?(?:TABLE|VIEW|MATERIALIZED VIEW|FUNCTION|SEQUENCE|TYPE)(?: IF NOT EXISTS)? public\.(\w+)/g
          )
        ].map(([, object]) => object)
      )
    );
    const foreign = files.flatMap(({ name, sql }) =>
      [
        ...sql.matchAll(
          /(?<!PUBLICATION \w+ )DROP (?:TABLE|VIEW|MATERIALIZED VIEW|FUNCTION|SEQUENCE|TYPE)(?: IF EXISTS)? public\.(\w+)/g
        )
      ]
        .filter(([, object]) => !created.has(object))
        .map(([statement]) => `${name}：${statement}`)
    );
    expect(created.size).toBeGreaterThan(10);
    expect(foreign).toEqual([]);
  });
});
