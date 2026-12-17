/**
 * JSON 传输编码的契约测试（US-210 AC#2 / AC#3）。
 *
 * @remarks
 * 这些 fixture 同时被 Rust 侧的 `packages/rx-adapter-tauri/rust/src/value.rs` 单测逐字复刻。
 * 两边只要有一处走形，Tauri 传输就会在 rowId 或 blob 上悄悄丢数据——
 * 因此这里断言的是**编码后的 JSON 文本**，而不只是往返相等。
 */

import { AiaoRxAdapterDesktopError } from '@aiao/rx-adapter-sqlite-core/desktop-host';
import { describe, expect, it } from 'vitest';
import { decodeDesktopJsonPayload, encodeDesktopJsonPayload } from '../desktop-json-codec.js';

const roundTrip = (value: unknown): unknown =>
  decodeDesktopJsonPayload(JSON.parse(JSON.stringify(encodeDesktopJsonPayload(value))));

describe('desktop json codec', () => {
  it('leaves JSON native values untouched', () => {
    const value = { a: 1, b: 'two', c: true, d: null, e: [1, 'x', false, null], f: 1.5, g: -0.25 };
    expect(encodeDesktopJsonPayload(value)).toEqual(value);
    expect(roundTrip(value)).toEqual(value);
  });

  it('tags bigint as a decimal string so 2^53 boundaries survive JSON', () => {
    const huge = 9_007_199_254_740_993n;
    expect(encodeDesktopJsonPayload(huge)).toEqual({ $bigint: '9007199254740993' });
    expect(roundTrip(huge)).toBe(huge);
    expect(roundTrip(-1n)).toBe(-1n);
    expect(roundTrip(0n)).toBe(0n);
  });

  it('tags Uint8Array as standard padded base64', () => {
    expect(encodeDesktopJsonPayload(new Uint8Array([]))).toEqual({ $u8: '' });
    expect(encodeDesktopJsonPayload(new Uint8Array([102]))).toEqual({ $u8: 'Zg==' });
    expect(encodeDesktopJsonPayload(new Uint8Array([102, 111]))).toEqual({ $u8: 'Zm8=' });
    expect(encodeDesktopJsonPayload(new Uint8Array([102, 111, 111]))).toEqual({ $u8: 'Zm9v' });
    expect(encodeDesktopJsonPayload(new Uint8Array([251, 255, 190]))).toEqual({ $u8: '+/++' });
  });

  it('round trips every byte value through base64', () => {
    const bytes = Uint8Array.from({ length: 256 }, (_, index) => index);
    const decoded = roundTrip(bytes);
    expect(decoded).toBeInstanceOf(Uint8Array);
    expect([...(decoded as Uint8Array)]).toEqual([...bytes]);
  });

  it('tags Date as epoch milliseconds', () => {
    const recordAt = new Date('2026-08-15T01:02:03.456Z');
    expect(encodeDesktopJsonPayload(recordAt)).toEqual({ $date: recordAt.getTime() });
    const decoded = roundTrip(recordAt);
    expect(decoded).toBeInstanceOf(Date);
    expect((decoded as Date).toISOString()).toBe(recordAt.toISOString());
  });

  it('encodes a change event payload end to end', () => {
    const event = {
      kind: 'change',
      sessionId: 'a',
      event: { type: 18, dbName: 'main', tableName: 't', rowIds: [1n, 2n], recordAt: new Date(7) }
    };
    expect(encodeDesktopJsonPayload(event)).toEqual({
      kind: 'change',
      sessionId: 'a',
      event: {
        type: 18,
        dbName: 'main',
        tableName: 't',
        rowIds: [{ $bigint: '1' }, { $bigint: '2' }],
        recordAt: { $date: 7 }
      }
    });
    expect(roundTrip(event)).toEqual(event);
  });

  it('escapes user objects that happen to look like a tag', () => {
    const value = { $bigint: 5 };
    expect(encodeDesktopJsonPayload(value)).toEqual({ $esc: { $bigint: 5 } });
    expect(roundTrip(value)).toEqual(value);
    expect(roundTrip({ $esc: { $u8: 'not base64' } })).toEqual({ $esc: { $u8: 'not base64' } });
    // 两个键就不是标签形状，无需转义。
    expect(encodeDesktopJsonPayload({ $bigint: 5, other: 1 })).toEqual({ $bigint: 5, other: 1 });
  });

  it('drops undefined properties and normalizes undefined array slots to null', () => {
    expect(encodeDesktopJsonPayload({ a: 1, b: undefined })).toEqual({ a: 1 });
    expect(encodeDesktopJsonPayload([1, undefined])).toEqual([1, null]);
  });

  /**
   * `Infinity` / `NaN` 在 JSON 里没有写法，`JSON.stringify` 把它们变成 `null`。
   * 于是一条 `INSERT ... VALUES (?)` 绑了 `Infinity` 会在 SQLite 里落成 NULL——
   * 写进去的值不是调用方给的那个，而且全程没有任何报错。
   *
   * Rust 侧的 `encode_real` 早就在应答方向拒了这类值（`value.rs`）；这里补的是请求方向，
   * 让同一条不可搬运的性质在两个方向上同口径。
   */
  it('refuses non-finite numbers instead of letting JSON turn them into null', () => {
    for (const value of [Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, Number.NaN]) {
      expect(() => encodeDesktopJsonPayload(value)).toThrow(AiaoRxAdapterDesktopError);
      expect(() => encodeDesktopJsonPayload(value)).toThrow(/cannot be carried over JSON/);
      // 真正的出现位置：绑定数组里、请求对象的字段上。
      expect(() => encodeDesktopJsonPayload({ kind: 'execute', bindings: [1, value] })).toThrow(
        AiaoRxAdapterDesktopError
      );
    }
    expect(() => encodeDesktopJsonPayload(Number.NaN)).toThrow(expect.objectContaining({ code: 'protocol_violation' }));
    // 边界值仍然过得去：只有非有限值被拦。
    expect(encodeDesktopJsonPayload(Number.MAX_VALUE)).toBe(Number.MAX_VALUE);
    expect(encodeDesktopJsonPayload(-0)).toBe(-0);
  });

  it('rejects malformed tags instead of guessing', () => {
    expect(() => decodeDesktopJsonPayload({ $bigint: 5 })).toThrow(AiaoRxAdapterDesktopError);
    expect(() => decodeDesktopJsonPayload({ $bigint: 'not a number' })).toThrow(AiaoRxAdapterDesktopError);
    expect(() => decodeDesktopJsonPayload({ $date: 'yesterday' })).toThrow(AiaoRxAdapterDesktopError);
    expect(() => decodeDesktopJsonPayload({ $u8: '!!!!' })).toThrow(AiaoRxAdapterDesktopError);
    // 4n+1 个有效字符解不出整字节数：载荷被截断了。
    expect(() => decodeDesktopJsonPayload({ $u8: 'Zm9vZ' })).toThrow(AiaoRxAdapterDesktopError);
    expect(() => decodeDesktopJsonPayload({ $esc: 5 })).toThrow(AiaoRxAdapterDesktopError);
    expect(() => decodeDesktopJsonPayload({ $esc: [1] })).toThrow(AiaoRxAdapterDesktopError);
  });

  /**
   * `$u8` 载荷是用户的 blob。宽松解码会把截断当成一条更短的 blob 安静地收下，
   * 等到它被读出来解析失败时现场早已不在——所以只认规范形式。
   */
  it('only accepts canonical base64, so a truncated blob cannot pass as a shorter one', () => {
    // "Zm9vYmFy" 掉两个字符：宽松解码会还原成 4 字节，规范化后长度对不齐 4，直接拒。
    expect(() => decodeDesktopJsonPayload({ $u8: 'Zm9vYm' })).toThrow(/multiple of 4/);
    expect(() => decodeDesktopJsonPayload({ $u8: 'Zg=' })).toThrow(/multiple of 4/);
    expect(() => decodeDesktopJsonPayload({ $u8: 'Zg===' })).toThrow(/multiple of 4/);
    expect(() => decodeDesktopJsonPayload({ $u8: '====' })).toThrow(/more than two padding/);
    // `Zm9=` 与 `Zm8=` 解出同一串字节，只有后者是编码器会产出的写法。
    expect(() => decodeDesktopJsonPayload({ $u8: 'Zm9=' })).toThrow(/not canonical/);
    expect(() => decodeDesktopJsonPayload({ $u8: 'Zh==' })).toThrow(/not canonical/);
  });

  /**
   * `$bigint` 与 `$u8` 在同一个 codec 里，松紧度必须一致。
   *
   * @remarks
   * `BigInt()` 的字符串转换比「十进制整数」宽得多：它认 `0x` / `0o` / `0b` 前缀、认前后空白、
   * 认 `+` 号、认前导零，还把空串读成 `0n`。而编码器只产出 `value.toString()`，也就是
   * `/^(0|-?[1-9]\d*)$/` 这一种写法——多认的每一种都不可能由本协议的编码器产生，只可能来自
   * 手写或被篡改的载荷。rowId 恰恰是这条通道上最要紧的值：`{"$bigint":"0x10"}` 被读成 `16n`
   * 而不是拒绝，等于让对端替本地决定了刷新哪一行。
   *
   * 与 `decodeBase64` 同一个理由：编码是单射的，同一个数只有一种合法写法。
   */
  it.each([
    ['hex', '0x10'],
    ['octal', '0o17'],
    ['binary', '0b101'],
    ['leading whitespace', ' 1'],
    ['trailing whitespace', '1 '],
    ['an explicit plus', '+1'],
    ['a leading zero', '007'],
    ['negative zero', '-0'],
    ['the empty string', ''],
    ['a lone minus', '-'],
    ['an exponent', '1e3'],
    ['a decimal point', '1.0']
  ])('rejects %s as a $bigint payload', (_label, payload) => {
    expect(() => decodeDesktopJsonPayload({ $bigint: payload })).toThrow(AiaoRxAdapterDesktopError);
    expect(() => decodeDesktopJsonPayload({ $bigint: payload })).toThrow(/protocol_violation/);
  });

  it('keeps accepting every shape the encoder produces', () => {
    for (const value of [0n, 1n, -1n, 9_007_199_254_740_993n, -9_007_199_254_740_993n]) {
      expect(decodeDesktopJsonPayload({ $bigint: value.toString() })).toBe(value);
    }
  });

  it('keeps accepting every canonical padding shape', () => {
    expect(decodeDesktopJsonPayload({ $u8: '' })).toEqual(new Uint8Array([]));
    expect(decodeDesktopJsonPayload({ $u8: 'Zg==' })).toEqual(new Uint8Array([102]));
    expect(decodeDesktopJsonPayload({ $u8: 'Zm8=' })).toEqual(new Uint8Array([102, 111]));
    expect(decodeDesktopJsonPayload({ $u8: 'Zm9v' })).toEqual(new Uint8Array([102, 111, 111]));
    expect(decodeDesktopJsonPayload({ $u8: 'Zm9vYmFy' })).toEqual(new Uint8Array([102, 111, 111, 98, 97, 114]));
  });

  it('reports protocol_violation for malformed tags', () => {
    try {
      decodeDesktopJsonPayload({ $u8: '!!!!' });
      expect.unreachable('malformed base64 must throw');
    } catch (error) {
      expect((error as AiaoRxAdapterDesktopError).code).toBe('protocol_violation');
    }
  });

  /**
   * `__proto__` 是合法的 JSON 数据键：`JSON.parse` 把它建成自有属性，`JSON.stringify` 也照样写出。
   * 编解码若用赋值填结果对象，这个键会走原型 setter——值从自有键里消失，结果对象反倒继承了载荷。
   */
  describe('keys named like Object.prototype members', () => {
    /** 用 `JSON.parse` 造数据：对象字面量里的 `__proto__: x` 是设原型的语法，造不出数据键 */
    const parse = (text: string): Record<string, unknown> => JSON.parse(text) as Record<string, unknown>;

    const expectPlainObjectWithOwnKeys = (value: unknown, keys: string[]): void => {
      expect(Object.getPrototypeOf(value)).toBe(Object.prototype);
      expect(Object.keys(value as object)).toEqual(keys);
    };

    it.each([
      ['__proto__', '{"__proto__":{"fromPayload":true},"safe":1}'],
      ['constructor', '{"constructor":{"fromPayload":true},"safe":1}'],
      ['prototype', '{"prototype":{"fromPayload":true},"safe":1}']
    ])('encodes and decodes a %s data key as an own key without replacing the prototype', (key, text) => {
      for (const result of [encodeDesktopJsonPayload(parse(text)), decodeDesktopJsonPayload(parse(text))]) {
        expectPlainObjectWithOwnKeys(result, [key, 'safe']);
        expect((result as { fromPayload?: unknown }).fromPayload).toBeUndefined();
        expect(JSON.stringify(result)).toBe(text);
      }
      expect(JSON.stringify(roundTrip(parse(text)))).toBe(text);
    });

    it('keeps nested __proto__ keys own, with tagged values under them', () => {
      const text = '{"outer":{"__proto__":{"$bigint":"5"}},"list":[{"__proto__":{"$date":7}}]}';
      const decoded = decodeDesktopJsonPayload(parse(text)) as { outer: object; list: object[] };

      expectPlainObjectWithOwnKeys(decoded.outer, ['__proto__']);
      expect(Object.getOwnPropertyDescriptor(decoded.outer, '__proto__')?.value).toBe(5n);
      expectPlainObjectWithOwnKeys(decoded.list[0], ['__proto__']);
      expect(Object.getOwnPropertyDescriptor(decoded.list[0], '__proto__')?.value).toEqual(new Date(7));
      // 再编码回去，逐字还原成同一段 JSON
      expect(JSON.stringify(encodeDesktopJsonPayload(decoded))).toBe(text);
    });

    it('round trips a tag-shaped object that carries a __proto__ key through $esc', () => {
      // 外层只有一个 `$esc` 键、内层的值又长得像 `$u8` 标签：两层都要转义
      const text = '{"$esc":{"__proto__":{"$u8":"not base64"}}}';
      const encodedText = JSON.stringify(encodeDesktopJsonPayload(parse(text)));
      expect(encodedText).toBe('{"$esc":{"$esc":{"__proto__":{"$esc":{"$u8":"not base64"}}}}}');

      const decoded = decodeDesktopJsonPayload(JSON.parse(encodedText)) as { $esc: object };
      expect(JSON.stringify(decoded)).toBe(text);
      expectPlainObjectWithOwnKeys(decoded.$esc, ['__proto__']);
    });
  });
});
