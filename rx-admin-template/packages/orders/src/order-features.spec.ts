import { rolePresets } from '@aiao/rx-collaboration/auth';
import { appFeatureState } from '@aiao/rx-collaboration/page';
import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { orderFeatures, type OrderFeatureKey } from './order-features.js';

const keys = Object.keys(orderFeatures) as OrderFeatureKey[];
const available = (permissions: readonly string[], status: 'known' | 'unknown' = 'known') =>
  keys.filter(key => appFeatureState(orderFeatures[key], { status, permissions }).state === 'available');

describe('订单页的功能权限（ADMIN-US-284、ADMIN-US-287）', () => {
  it('五个预设可用的功能：查看者与审核者只能浏览，编辑者与合并者可写，管理员另能看完整邮箱、清理已取消的用户订单', () => {
    expect(available(rolePresets.viewer)).toEqual(['orders-browse']);
    expect(available(rolePresets.reviewer)).toEqual(['orders-browse']);
    expect(available(rolePresets.editor)).toEqual(['orders-browse', 'orders-write']);
    expect(available(rolePresets.merger)).toEqual(['orders-browse', 'orders-write']);
    expect(available(rolePresets.admin)).toEqual(keys);
  });

  it('授权未知时只能浏览；没有编辑权时写入口停用、原因码 no-edit', () => {
    expect(available([], 'unknown')).toEqual(['orders-browse']);
    expect(appFeatureState(orderFeatures['orders-write'], { status: 'known', permissions: ['read'] })).toEqual({
      state: 'disabled',
      reason: 'no-edit'
    });
  });

  it('表里登记的入口标识都在订单包的源码里', () => {
    const root = new URL('.', import.meta.url);
    const text = readdirSync(root)
      .filter(name => name.endsWith('.ts') && !/\.(spec|testing)\.ts$/.test(name) && name !== 'order-features.ts')
      .map(name => readFileSync(new URL(name, root), 'utf8'))
      .join('\n');
    for (const entry of keys.flatMap(key => orderFeatures[key].entries)) expect(text).toContain(`'${entry}'`);
  });
});
