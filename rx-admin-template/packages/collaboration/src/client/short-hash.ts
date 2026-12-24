/**
 * 字符串的 80 位散列（20 位十六进制）：cyrb128（四路 `Math.imul` 混合，逐个 UTF-16 码元输入）的前 80 位，同步计算，
 * 浏览器与 Node 结果相同。只用来得到短名字（库名、迁移名），不是密码学散列。
 *
 * @param text - 要散列的字符串
 * @returns 20 位十六进制
 */
export function shortHash(text: string): string {
  let [h1, h2, h3, h4] = [1779033703, 3144134277, 1013904242, 2773480762];
  for (let index = 0; index < text.length; index++) {
    const code = text.charCodeAt(index);
    h1 = h2 ^ Math.imul(h1 ^ code, 597399067);
    h2 = h3 ^ Math.imul(h2 ^ code, 2869860233);
    h3 = h4 ^ Math.imul(h3 ^ code, 951274213);
    h4 = h1 ^ Math.imul(h4 ^ code, 2716044179);
  }
  h1 = Math.imul(h3 ^ (h1 >>> 18), 597399067);
  h2 = Math.imul(h4 ^ (h2 >>> 22), 2869860233);
  h3 = Math.imul(h1 ^ (h3 >>> 17), 951274213);
  h4 = Math.imul(h2 ^ (h4 >>> 19), 2716044179);
  h1 ^= h2 ^ h3 ^ h4;
  h2 ^= h1;
  h3 ^= h1;
  return [h1, h2, h3]
    .map(word => (word >>> 0).toString(16).padStart(8, '0'))
    .join('')
    .slice(0, 20);
}
