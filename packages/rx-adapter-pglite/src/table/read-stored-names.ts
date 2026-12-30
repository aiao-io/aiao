import type { StoredNames } from '@aiao/rx';
import { asStoredIdentifier } from '../stored-identifier.js';
import type { PGliteRowReader } from '../version/read_current_branch_id.js';

/** 改表名不换 `oid`，迁移前后靠它认出是同一张表。 */
const STORED_NAMES_SQL = `
  SELECT n.nspname::text AS "schema", c.relname::text AS "name", c.oid::integer AS "id",
    c.relkind IN ('i', 'I') AS "isIndex"
  FROM pg_catalog.pg_class AS c
  JOIN pg_catalog.pg_namespace AS n ON n.oid = c.relnamespace
  WHERE c.relkind IN ('r', 'p', 'i', 'I')
    AND n.nspname IN (SELECT s."name"::name FROM jsonb_array_elements_text($1::jsonb) AS s("name"))
`;

interface StoredNameRow {
  readonly schema: string;
  readonly name: string;
  readonly id: number;
  readonly isIndex: boolean;
}

/**
 * 读出几个 schema 里有哪些表与索引，给迁移前后比对（见核心的 `lostIndexes`）。
 *
 * @param reader - 当前事务的连接
 * @param schemas - 要看的 schema，不带引号
 * @returns 每个 schema 一份：索引名在一个 schema 里共用；比的时候按库里截短的规则
 */
export const readStoredNames = async (
  reader: PGliteRowReader,
  schemas: ReadonlySet<string>
): Promise<ReadonlyMap<string, StoredNames>> => {
  const { rows } = await reader.query<StoredNameRow>(STORED_NAMES_SQL, [JSON.stringify([...schemas])]);
  return new Map(
    Array.from(schemas, schema => {
      const stored = rows.filter(row => row.schema === asStoredIdentifier(schema));
      const indexes = new Set(stored.filter(({ isIndex }) => isIndex).map(({ name }) => name));
      const tables = new Map(stored.filter(({ isIndex }) => !isIndex).map(({ name, id }) => [name, id]));
      return [schema, { tables, hasIndex: name => indexes.has(asStoredIdentifier(name)) }];
    })
  );
};
