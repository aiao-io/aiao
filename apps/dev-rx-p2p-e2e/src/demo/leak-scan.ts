/**
 * 泄漏扫描（POOL-US-102 AC#9）：在一堆字节里找秘密，不论它是原样写下的，还是被编码过。
 *
 * @remarks
 * 日志与存储里的字节多半经过一层编码才落盘：拼成十进制列表，或在 JSON 里放 base64、hex。
 * 只搜原文会漏掉这些，所以每个秘密都按这几种写法各搜一遍。
 * 直接 `console.log` 一个字节数组时，`wrangler dev` 连内容都不打印，按写法搜不到，由 {@link elidedValues} 拦。
 */

/** 要找的秘密。 */
export interface Secret {
  readonly name: string;
  readonly bytes: Uint8Array;
}

/** 被扫描的一份内容。 */
export interface Haystack {
  readonly name: string;
  readonly bytes: Uint8Array;
}

/** 秘密短于这个长度时，编码后的片段会与普通内容偶然相同。 */
const MIN_SECRET_BYTES = 16;

/**
 * 秘密夹在一段更长的内容里被 base64 编码时，编码结果取决于它前面有几个字节（模 3）。
 * 三种位置各编码一次，去掉两端受邻居影响的字符，剩下的是一定会出现的部分。
 */
const base64Forms = (bytes: Uint8Array): string[] =>
  [0, 1, 2].map(offset => {
    const encoded = Buffer.concat([Buffer.alloc(offset), bytes])
      .toString('base64')
      .replace(/=+$/, '');
    return encoded.slice(Math.ceil((offset * 4) / 3), (offset + bytes.length) % 3 === 0 ? undefined : -1);
  });

const toBase64Url = (value: string): string => value.replaceAll('+', '-').replaceAll('/', '_');

const formsOf = (bytes: Uint8Array): readonly { readonly encoding: string; readonly needles: readonly Buffer[] }[] => {
  const base64 = base64Forms(bytes);
  const hex = Buffer.from(bytes).toString('hex');
  const text = (...values: readonly string[]): Buffer[] => values.map(value => Buffer.from(value));
  return [
    { encoding: '原文', needles: [Buffer.from(bytes)] },
    { encoding: 'hex', needles: text(hex, hex.toUpperCase()) },
    // 两套字母表算同一种写法：编码里没有 +、/ 时，两者的字节完全相同
    { encoding: 'base64', needles: text(...base64, ...base64.map(toBase64Url)) },
    { encoding: '十进制列表', needles: text(bytes.join(','), bytes.join(', ')) }
  ];
};

/**
 * `wrangler dev` 打印时省略了内容的值：字节数组与嵌套对象只剩类型名（`Uint8Array(64)`、`body: Object`）。
 * 线上的日志不一定省略，所以出现一处就说明有内容被交给了日志，而这里看不到是什么。
 */
const ELIDED_VALUE = /\w*(?:Array|Buffer|DataView)\(\d+\)|(?<=: |, |\[ )Object(?=[,\s]|$)/g;

/** 日志里被省略了内容的值，原样列出；没有时为空。 */
export const elidedValues = (log: string): string[] => [...log.matchAll(ELIDED_VALUE)].map(match => match[0]);

/** 找到的泄漏，每条写明在哪里、是什么、以什么写法出现；没有时为空。 */
export const findLeaks = (haystacks: readonly Haystack[], secrets: readonly Secret[]): string[] => {
  const short = secrets.find(secret => secret.bytes.length < MIN_SECRET_BYTES);
  if (short) throw new Error(`${short.name} is too short to search for: ${short.bytes.length} bytes`);
  return haystacks.flatMap(haystack => {
    // util.inspect 每行只放几个数字，十进制列表会折行
    const bytes = Buffer.from(haystack.bytes);
    const unwrapped = Buffer.from(bytes.toString('latin1').replace(/,\s+/g, ', '), 'latin1');
    return secrets.flatMap(secret =>
      formsOf(secret.bytes)
        .filter(form => form.needles.some(needle => bytes.includes(needle) || unwrapped.includes(needle)))
        .map(form => `${haystack.name} 含${secret.name}（${form.encoding}）`)
    );
  });
};
