/**
 * @fileoverview `change-codec` 的抛错与降级分支。
 *
 * 与 `change-codec.spec.ts` 分工：那份验的是**走得通**的往返（编码→解码→原值），
 * 本份验的是**走不通时会怎样**。分开是因为两者的失败含义不同——往返用例红了说明
 * 编解码不自洽，本份红了说明非法输入被静默放行，后者的现场要到很远的地方才炸：
 * 版本对不上的信封若不在解码处抛，旧格式就会一路流进实体，直到某次 `BigInt(undefined)`
 * 才报错，而那时早已看不出是哪条 change 带进来的。
 *
 * 这些路径在生产里都由**对端数据**触发（跨版本同步、老库里的遗留行、被截断的字节），
 * 恰好是最难在现场复盘的一类，所以按输入形状逐条钉死。
 */

import { describe, expect, it } from 'vitest';
import { PropertyType } from '../../entity/metadata-options.interface.js';
import type { EntityMetadata } from '../../entity/metadata.interface.js';
import {
  decodeAiaoRxChangeEntityId,
  decodeAiaoRxChangePatch,
  decodeAiaoRxEntityIdentity,
  encodeAiaoRxChangePatch,
  encodeAiaoRxEntityIdentity,
  RX_CHANGE_CODEC_VERSION,
  RX_CHANGE_ENTITY_ID_PREFIX,
  RX_CHANGE_SCHEMA_VERSION,
  RX_CHANGE_VALUE_ENVELOPE_KEY,
  UnsupportedAiaoRxChangeVersionError,
  UnsupportedAiaoRxEntityIdentityVersionError
} from '../../system/change-codec.js';

const metadata = {
  namespace: 'public',
  name: 'Asset',
  propertyMap: new Map([
    ['id', { name: 'id', columnName: 'id', type: PropertyType.bigint, primary: true }],
    ['amount', { name: 'amount', columnName: 'amount', type: PropertyType.bigint }],
    ['payload', { name: 'payload', columnName: 'payload', type: PropertyType.binary }]
  ]),
  foreignKeyRelationMap: new Map([
    ['accountId', { name: 'account', mappedEntity: 'Account', mappedNamespace: 'public' }]
  ])
} as unknown as EntityMetadata;

/** 只声明 `id`，用来当外键反查的对端。 */
const accountMetadata = {
  namespace: 'public',
  name: 'Account',
  propertyMap: new Map([['id', { name: 'id', columnName: 'id', type: PropertyType.bigint, primary: true }]])
} as unknown as EntityMetadata;

const resolveEntityMetadata = (entity: string, namespace: string): EntityMetadata | undefined =>
  entity === accountMetadata.name && namespace === accountMetadata.namespace ? accountMetadata : undefined;

/** 按当前版本造一个合法信封，再由各用例按需破坏其中一个字段。 */
const envelope = (fields: Record<string, unknown>) => ({
  [RX_CHANGE_VALUE_ENVELOPE_KEY]: {
    codecVersion: RX_CHANGE_CODEC_VERSION,
    schemaVersion: RX_CHANGE_SCHEMA_VERSION,
    ...fields
  }
});

/** entityId 信封是「前缀 + JSON」，这里只负责拼，合法性由用例决定。 */
const entityIdEnvelope = (payload: unknown) => RX_CHANGE_ENTITY_ID_PREFIX + JSON.stringify(payload);

describe('encodeAiaoRxChangePatch 的二进制入参形态', () => {
  it('接受 ArrayBuffer，并与入参解耦', () => {
    const source = Uint8Array.of(1, 2, 3, 4);
    const encoded = encodeAiaoRxChangePatch(metadata, { payload: source.buffer })!;

    source[0] = 9;

    expect(decodeAiaoRxChangePatch(metadata, encoded)!['payload']).toEqual(Uint8Array.of(1, 2, 3, 4));
  });

  it('接受非 Uint8Array 的视图，按其 byteOffset / byteLength 取字节', () => {
    // Int16Array 的两个元素在小端下正是 [1,0,2,0]；这里要的是「视图那一段」而不是整个 buffer。
    const backing = Int16Array.of(7, 1, 2, 7);
    const view = new DataView(backing.buffer, 2, 4);
    const encoded = encodeAiaoRxChangePatch(metadata, { payload: view })!;

    expect(decodeAiaoRxChangePatch(metadata, encoded)!['payload']).toEqual(Uint8Array.of(1, 0, 2, 0));
  });

  it('既不是 buffer 也不是视图时抛错，而不是落一段乱码进库', () => {
    expect(() => encodeAiaoRxChangePatch(metadata, { payload: 42 })).toThrow(TypeError);
    expect(() => encodeAiaoRxChangePatch(metadata, { payload: 42 })).toThrow('Invalid AiaoRX binary change value');
  });

  it('bigint 列收到非 bigint 时抛错', () => {
    expect(() => encodeAiaoRxChangePatch(metadata, { amount: '1' })).toThrow(
      'AiaoRX bigint change value must be a bigint'
    );
  });

  it('null / undefined 原样透传，不包信封', () => {
    expect(encodeAiaoRxChangePatch(metadata, { amount: null, payload: undefined })).toEqual({
      amount: null,
      payload: undefined
    });
  });

  it('patch 为 null / undefined 时返回 null', () => {
    expect(encodeAiaoRxChangePatch(metadata, null)).toBeNull();
    expect(encodeAiaoRxChangePatch(metadata, undefined)).toBeNull();
    expect(decodeAiaoRxChangePatch(metadata, null)).toBeNull();
    expect(decodeAiaoRxChangePatch(metadata, undefined)).toBeNull();
  });

  it('外键反查表里没有这个 key 时不编码，原值透传', () => {
    // `unknownId` 既不在 propertyMap，也不在 foreignKeyRelationMap：解析器给了也没处可查。
    const encoded = encodeAiaoRxChangePatch(metadata, { unknownId: 'as-is' }, resolveEntityMetadata)!;

    expect(encoded).toEqual({ unknownId: 'as-is' });
  });
});

describe('decodeAiaoRxChangePatch 的信封校验', () => {
  it('信封位上不是对象时抛错', () => {
    expect(() => decodeAiaoRxChangePatch(metadata, { amount: { [RX_CHANGE_VALUE_ENVELOPE_KEY]: 'nope' } })).toThrow(
      'Invalid AiaoRX change value envelope'
    );
  });

  it('版本对不上时抛 UnsupportedAiaoRxChangeVersionError，而不是按当前版本硬解', () => {
    const stale = { amount: envelope({ codecVersion: 0, type: 'bigint', value: '1' }) };

    expect(() => decodeAiaoRxChangePatch(metadata, stale)).toThrow(UnsupportedAiaoRxChangeVersionError);
  });

  it.each([
    ['未知的 type', { type: 'uuid', value: '1' }],
    ['payload 不是字符串', { type: 'bigint', value: 1 }]
  ])('%s 时抛错', (_label, fields) => {
    expect(() => decodeAiaoRxChangePatch(metadata, { amount: envelope(fields) })).toThrow(
      'Invalid AiaoRX change value envelope'
    );
  });

  it('信封 type 与列类型不符时抛错，并把两者都写进消息', () => {
    // 一条 binary 列上收到了 bigint 信封：两边都是合法信封，错的是配对。
    expect(() => decodeAiaoRxChangePatch(metadata, { payload: envelope({ type: 'bigint', value: '1' }) })).toThrow(
      'AiaoRx change value type mismatch: expected binary, received bigint'
    );
  });

  it('null / undefined 在解码侧同样原样透传', () => {
    expect(decodeAiaoRxChangePatch(metadata, { amount: null, payload: undefined })).toEqual({
      amount: null,
      payload: undefined
    });
  });

  describe('legacy（无信封）分支', () => {
    it('bigint 列上的 bigint 原样返回', () => {
      expect(decodeAiaoRxChangePatch(metadata, { amount: 7n })!['amount']).toBe(7n);
    });

    it.each([
      ['非安全整数', 2 ** 53],
      ['对象', {}],
      ['布尔', true]
    ])('bigint 列上的 %s 抛错', (_label, value) => {
      expect(() => decodeAiaoRxChangePatch(metadata, { amount: value })).toThrow(
        'Invalid legacy AiaoRX bigint change value'
      );
    });

    it.each([
      ['几个字节', Uint8Array.of(9, 0, 255)],
      ['十个以上', Uint8Array.from({ length: 12 }, (_, index) => 255 - index)],
      ['空的', new Uint8Array(0)]
    ])('binary 列上被 JSON.stringify 存成对象的字节还原回来：%s', (_label, bytes) => {
      const stored = JSON.parse(JSON.stringify({ payload: bytes })) as Record<string, unknown>;

      expect(decodeAiaoRxChangePatch(metadata, stored)).toEqual({ payload: bytes });
    });

    it.each([
      ['序号断了', { 0: 1, 2: 3 }],
      ['不从 0 开始', { 1: 1 }],
      ['多出别的键', { 0: 1, length: 1 }],
      ['超过 255', { 0: 256 }],
      ['负数', { 0: -1 }],
      ['小数', { 0: 1.5 }],
      ['值是字符串', { 0: '1' }],
      ['数组', [1, 2]],
      ['字符串', '0102'],
      ['数字', 1]
    ])('binary 列上认不出来的值抛错，说清是哪个字段：%s', (_label, value) => {
      expect(() => decodeAiaoRxChangePatch(metadata, { payload: value })).toThrow(
        'Invalid legacy AiaoRX binary change value: public.Asset.payload'
      );
    });

    it('bigint 列上认不出来的值同样说清是哪个字段', () => {
      expect(() => decodeAiaoRxChangePatch(metadata, { amount: true })).toThrow('public.Asset.amount');
    });
  });
});

describe('decodeAiaoRxChangeEntityId', () => {
  it.each([[1], [2n]])('数值与 bigint 直接返回：%s', value => {
    expect(decodeAiaoRxChangeEntityId(value)).toBe(value);
  });

  it('既不是字符串也不是数值时抛错', () => {
    expect(() => decodeAiaoRxChangeEntityId({})).toThrow('Invalid AiaoRX change entityId');
  });

  it('带前缀但 JSON 解不开时抛错，并保留原始异常作为 cause', () => {
    let caught: unknown;
    try {
      decodeAiaoRxChangeEntityId(`${RX_CHANGE_ENTITY_ID_PREFIX}{oops`);
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(TypeError);
    expect((caught as Error).message).toBe('Invalid AiaoRX change entityId envelope');
    expect((caught as Error).cause).toBeInstanceOf(Error);
  });

  it.each([
    ['JSON 解出来不是对象', entityIdEnvelope(123)],
    ['JSON 解出来是 null', entityIdEnvelope(null)]
  ])('%s 时抛错', (_label, value) => {
    expect(() => decodeAiaoRxChangeEntityId(value)).toThrow('Invalid AiaoRX change entityId envelope');
  });

  it('版本对不上时抛 UnsupportedAiaoRxChangeVersionError', () => {
    const stale = entityIdEnvelope({
      codecVersion: RX_CHANGE_CODEC_VERSION,
      schemaVersion: 0,
      type: 'string',
      value: 'x'
    });

    expect(() => decodeAiaoRxChangeEntityId(stale)).toThrow(UnsupportedAiaoRxChangeVersionError);
  });

  it.each([
    [
      'payload 不是字符串',
      {
        codecVersion: RX_CHANGE_CODEC_VERSION,
        schemaVersion: RX_CHANGE_SCHEMA_VERSION,
        type: 'string',
        value: 1
      }
    ],
    [
      '未知的 type',
      {
        codecVersion: RX_CHANGE_CODEC_VERSION,
        schemaVersion: RX_CHANGE_SCHEMA_VERSION,
        type: 'uuid',
        value: 'x'
      }
    ]
  ])('%s 时抛错', (_label, payload) => {
    expect(() => decodeAiaoRxChangeEntityId(entityIdEnvelope(payload))).toThrow(
      'Invalid AiaoRX change entityId envelope'
    );
  });

  it('number 型 payload 不是有限数时抛错，而不是返回 NaN', () => {
    const notFinite = entityIdEnvelope({
      codecVersion: RX_CHANGE_CODEC_VERSION,
      schemaVersion: RX_CHANGE_SCHEMA_VERSION,
      type: 'number',
      value: 'not-a-number'
    });

    expect(() => decodeAiaoRxChangeEntityId(notFinite)).toThrow('Invalid numeric AiaoRX change entityId');
  });
});

describe('AiaoRX entity identity 的字节格式', () => {
  it.each([[Number.NaN], [Number.POSITIVE_INFINITY]])('编码非有限数值 id（%s）时抛错', id => {
    expect(() => encodeAiaoRxEntityIdentity(id)).toThrow('AiaoRX entity number id must be finite');
  });

  it('魔数对上但版本字节不认识时，抛的是 identity 那条版本轴的错', () => {
    const encoded = encodeAiaoRxEntityIdentity(1);
    encoded[3] = 0x7f;

    expect(() => decodeAiaoRxEntityIdentity(encoded)).toThrow(UnsupportedAiaoRxEntityIdentityVersionError);
  });

  it('类型字节不认识时抛错', () => {
    const encoded = encodeAiaoRxEntityIdentity(1);
    encoded[4] = 0x7a;

    expect(() => decodeAiaoRxEntityIdentity(encoded)).toThrow('Invalid AiaoRX entity identity type');
  });

  it('number 型 payload 不是有限数时抛错', () => {
    // 保留 number 的类型字节，只把 payload 换成解不成数的字节。
    const prefix = encodeAiaoRxEntityIdentity(1).subarray(0, 5);
    const payload = new TextEncoder().encode('not-a-number');
    const corrupted = new Uint8Array(prefix.byteLength + payload.byteLength);
    corrupted.set(prefix);
    corrupted.set(payload, prefix.byteLength);

    expect(() => decodeAiaoRxEntityIdentity(corrupted)).toThrow('Invalid numeric AiaoRX entity identity');
  });
});
