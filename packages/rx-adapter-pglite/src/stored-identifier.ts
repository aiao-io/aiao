/**
 * @fileoverview PostgreSQL 标识符的长度上限：超过的在建对象时被截断，按名字比对目录前要照同样的规则截。
 */

/** `NAMEDATALEN - 1` */
export const MAX_IDENTIFIER_BYTES = 63;
const utf8 = new TextEncoder();

/**
 * 按 UTF-8 字节截短，不拆字符。
 *
 * @param value - 名字
 * @param maxBytes - 最多几个字节
 */
export const truncateIdentifier = (value: string, maxBytes: number): string => {
  let result = '';
  let bytes = 0;
  for (const character of value) {
    bytes += utf8.encode(character).length;
    if (bytes > maxBytes) break;
    result += character;
  }
  return result;
};

/** 截断处最多空出不到一个字符（UTF-8 最长 4 字节），所以名字到了这么长，就可能是截短过的。 */
const MAYBE_TRUNCATED_BYTES = MAX_IDENTIFIER_BYTES - 3;

/**
 * 库里的这个名字有没有可能是截短过的。
 *
 * @param name - 库里存的名字，不带引号
 */
export const isMaybeTruncated = (name: string): boolean => utf8.encode(name).length >= MAYBE_TRUNCATED_BYTES;

/**
 * 名字存进库里之后的样子，与 PostgreSQL 建对象时的截断一致。
 *
 * @param name - 名字，不带引号
 */
export const asStoredIdentifier = (name: string): string => truncateIdentifier(name, MAX_IDENTIFIER_BYTES);
