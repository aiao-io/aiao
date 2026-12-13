import { enableAutoUnmount, mount } from '@vue/test-utils';
import { afterEach, expect, it, vi } from 'vitest';
import { h, nextTick, ref } from 'vue';
import DialogPortal from '../../entity-dialog/DialogPortal.vue';

enableAutoUnmount(afterEach);

it('Escape 只关闭栈顶弹窗，并将焦点还给父弹窗中的触发按钮', async () => {
  const childOpen = ref(false);
  const closeParent = vi.fn();
  const closeChild = vi.fn(() => {
    childOpen.value = false;
  });

  mount(DialogPortal, {
    attachTo: document.body,
    props: { onClosed: closeParent },
    slots: {
      default: () => [
        h('button', { type: 'button', onClick: () => (childOpen.value = true) }, '新建分类'),
        childOpen.value ? h(DialogPortal, { onClosed: closeChild }) : null
      ]
    }
  });

  const parent = document.querySelector<HTMLElement>('.rxdb-dialog-pane')!;
  const trigger = parent.querySelector('button')!;
  await vi.waitFor(() => expect(document.activeElement).toBe(parent));
  trigger.focus();
  trigger.click();
  await nextTick();

  const child = document.querySelectorAll<HTMLElement>('.rxdb-dialog-pane')[1];
  expect(document.activeElement).toBe(child);
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', cancelable: true }));
  await nextTick();

  expect(closeChild).toHaveBeenCalledTimes(1);
  expect(closeParent).not.toHaveBeenCalled();
  expect(child.isConnected).toBe(false);
  await vi.waitFor(() => expect(document.activeElement).toBe(trigger));

  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', cancelable: true }));
  expect(closeParent).toHaveBeenCalledTimes(1);
});
