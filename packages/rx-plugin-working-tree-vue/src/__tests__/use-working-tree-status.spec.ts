/**
 * `useWorkingTreeStatus` —— Vue 侧（US-330 AC#5）。与 Angular / React 的同名 spec 逐条对齐，只有容器形态不同。
 */
import { createWorkingTreeHookStubs, liveStatusWith } from '@aiao/rx-plugin-working-tree/testing';
import { mount } from '@vue/test-utils';
import { afterEach, describe, expect, it } from 'vitest';
import type { ComputedRef } from 'vue';
import { useWorkingTreeStatus } from '../use-working-tree-status';
import { createAiaoRxProviderHarness } from './rx-provider-harness';
import { createSetupHarness } from './setup-harness';

const mounted: { unmount(): void }[] = [];

const createFixture = () => {
  const { workingTree, rx } = createWorkingTreeHookStubs();
  let state!: ComputedRef<unknown>;
  const wrapper = mount(
    createAiaoRxProviderHarness(
      rx,
      createSetupHarness(() => (state = useWorkingTreeStatus()))
    )
  );
  mounted.push(wrapper);
  return { workingTree, status: () => state.value, destroy: () => wrapper.unmount() };
};

afterEach(() => {
  while (mounted.length > 0) mounted.pop()?.unmount();
});

describe('useWorkingTreeStatus（US-330）', () => {
  it('订阅即 loading；推一份干净的落 empty，有未提交的落 success', () => {
    const { workingTree, status } = createFixture();
    expect(status()).toEqual({ phase: 'loading' });

    workingTree.status$.next(liveStatusWith(0));
    expect(status()).toEqual({ phase: 'empty', value: liveStatusWith(0) });

    workingTree.status$.next(liveStatusWith(3));
    expect(status()).toEqual({ phase: 'success', value: liveStatusWith(3) });
  });

  it('流以错误结束落 error', () => {
    const { workingTree, status } = createFixture();
    const failure = new Error('未启用');

    workingTree.status$.error(failure);

    expect(status()).toEqual({ phase: 'error', error: failure });
  });

  it('所在作用域销毁时退订', () => {
    const { workingTree, destroy } = createFixture();
    expect(workingTree.status$.observed).toBe(true);

    destroy();

    expect(workingTree.status$.observed).toBe(false);
  });
});
