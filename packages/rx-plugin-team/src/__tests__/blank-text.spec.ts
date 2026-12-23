/**
 * US-340 的后续（Admin D-45 第 4 项）：清单的 `blankText` 开关决定只含空白的文本算取值还是算空。
 * 不设或设为 `'value'` 时照旧当取值（必填不报，类型、取值集合、格式、唯一与引用照查）；设为 `'empty'` 时与不存在、`null`、空串
 * 同样算空：必填报 `required`，其余规则一概不查。空白的口径同 `String.prototype.trim()`。
 */
import { TeamCommitError } from '../commit-protocol.js';
import { assertTeamSchema, checkTeamRecords, teamRecordLookupOf } from '../pull-checks.js';
import type { TeamSchemaManifest } from '../pull-protocol.js';
import type { TeamRecord } from '../pull-records.js';

const entities: TeamSchemaManifest['entities'] = [
  {
    namespace: 'forms',
    entity: 'Form',
    fields: [
      { name: 'title', required: true, unique: true, type: 'string' },
      { name: 'count', type: 'integer' },
      { name: 'kind', type: 'string', values: ['a', 'b'] },
      { name: 'mail', type: 'string', format: 'email' },
      { name: 'code', unique: true, type: 'string' },
      { name: 'peerId', references: { namespace: 'forms', entity: 'Form' } }
    ]
  }
];
const schemaOf = (blankText?: 'value' | 'empty'): TeamSchemaManifest =>
  blankText === undefined ? { version: 1, entities } : { version: 1, entities, blankText };

const form = (entityId: string, fields: Record<string, unknown>): TeamRecord => ({
  namespace: 'forms',
  entity: 'Form',
  entityId,
  fields: { id: entityId, ...fields }
});

/** 两条记录：可选字段都是只含空白的文本（含制表、换行与全角空格），`code` 两条相同。 */
const blankRecords = [
  form('f1', { title: 'x', count: '  ', kind: ' ', mail: '\t', code: '  ', peerId: '\n' }),
  form('f2', { title: 'y', count: '\u3000', code: '  ' })
];
const requiredBlank = [form('f3', { title: ' \t\n ' })];

/** 检查记录，交回发现的位置。 */
async function placesOf(schema: TeamSchemaManifest, records: readonly TeamRecord[]): Promise<string[]> {
  const findings = await checkTeamRecords(schema, records, [], teamRecordLookupOf(records));
  return findings.map(item => `${item.entityId}/${item.field ?? ''}/${item.problem}`);
}

describe('US-340 后续：只含空白的文本（blankText）', () => {
  it('不设开关时照旧当取值：类型、取值集合、格式、唯一与引用照查，必填不报', async () => {
    for (const schema of [schemaOf(), schemaOf('value')]) {
      expect(await placesOf(schema, blankRecords)).toEqual([
        'f1/code/unique',
        'f1/count/type',
        'f1/kind/value',
        'f1/mail/format',
        'f1/peerId/reference',
        'f2/code/unique',
        'f2/count/type'
      ]);
      expect(await placesOf(schema, requiredBlank)).toEqual([]);
    }
  });

  it("设为 'empty' 时与空同样对待：必填报 required，其余规则都不查", async () => {
    expect(await placesOf(schemaOf('empty'), blankRecords)).toEqual([]);
    expect(await placesOf(schemaOf('empty'), requiredBlank)).toEqual(['f3/title/required']);
  });

  it("设为 'empty' 时非空白的取值照查：前后带空白的文本不是空", async () => {
    const records = [form('f4', { title: ' t ', count: ' 1 ', kind: ' a ' })];
    expect(await placesOf(schemaOf('empty'), records)).toEqual(['f4/count/type', 'f4/kind/value']);
  });

  it("形状校验：只收 'value' 与 'empty'，别的取值指出 $.blankText", () => {
    expect(() => assertTeamSchema(schemaOf('empty'))).not.toThrow();
    expect(() => assertTeamSchema(schemaOf('value'))).not.toThrow();
    for (const blankText of ['blank', true, null, 1]) {
      let error: unknown;
      try {
        assertTeamSchema({ version: 1, entities, blankText });
      } catch (caught) {
        error = caught;
      }
      expect(error).toBeInstanceOf(TeamCommitError);
      expect((error as TeamCommitError).details).toEqual({ problem: 'invalid_schema', path: '$.blankText' });
    }
  });
});
