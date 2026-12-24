/**
 * 去掉地址或路径末尾的全部斜杠。不用 `replace(/\/+$/, '')`：值来自浏览器地址或宿主配置，长串斜杠上这条正则按平方回溯
 * （三万个斜杠要一秒多），CodeQL 把它报成高危的 `js/polynomial-redos`；循环是线性的。
 *
 * @param path - 不带查询与片段的地址或路径
 * @returns 去掉末尾斜杠后的值；全是斜杠时为空串
 */
export function trimTrailingSlashes(path: string): string {
  let end = path.length;
  while (end > 0 && path[end - 1] === '/') end -= 1;
  return path.slice(0, end);
}
