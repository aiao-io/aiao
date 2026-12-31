import { describe, expect, it } from 'vitest';

import * as publicApi from '../index.js';

describe('图插件 angular 绑定的公开入口', () => {
  // 桶文件里全是 `export ... from`，只有真 import 它才抓得到导出名写错 / 漏导出。
  it('三个 hook 都以运行时值导出，且三端同名', () => {
    expect(Object.keys(publicApi).sort()).toEqual(['useCountNeighbors', 'useGraphNeighbors', 'useGraphPaths']);
    expect(publicApi.useGraphNeighbors).toBeTypeOf('function');
    expect(publicApi.useCountNeighbors).toBeTypeOf('function');
    expect(publicApi.useGraphPaths).toBeTypeOf('function');
  });
});
