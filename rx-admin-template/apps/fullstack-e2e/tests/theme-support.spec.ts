import { testedThemes, themesOf } from '@aiao/rx-collaboration/testing/source';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/**
 * 协作界面的对比度由协作包按它自己的主题清单核对（`theme-contrast.spec.ts`）。三端启用的主题与覆盖的色值和那份清单一致，核对的结论才
 * 适用于三端；要启用别的主题或改色值，先改协作包的清单。
 */
describe('三端启用的主题都在协作包核对过的范围里', () => {
  it.each(['react', 'angular', 'vue'])('%s', app => {
    const css = readFileSync(new URL(`../../${app}/src/styles.css`, import.meta.url), 'utf8');
    expect(themesOf(css)).toEqual(testedThemes());
  });
});
