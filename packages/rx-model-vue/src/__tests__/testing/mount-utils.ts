/**
 * @fileoverview Vue 组件测试的挂载辅助。
 *
 * `useInfiniteScroll` / `useAiaoRx` 依赖 `provideAiaoRx` 的注入键（包内 Symbol，
 * 测试无法经 `global.provide` 提供），因此这里用宿主组件在 setup 里
 * `provideAiaoRx(rx)` 后再渲染目标组件 —— 等价 Angular 侧
 * TestBed `{ provide: AiaoRx, useValue: rx }`。props 经 attrs 透传、事件在
 * `wrapper.findComponent(Child)` 上断言。
 */
import type { AiaoRx } from '@aiao/rx';
import { provideAiaoRx } from '@aiao/rx-vue';
import { mount, type VueWrapper } from '@vue/test-utils';
import { defineComponent, h, provide, useAttrs, type Component, type InjectionKey } from 'vue';
import { ENTITY_DIALOG_CONTEXT } from '../../entity-dialog/dialog-context';

/** 提供 AiaoRx 的宿主（props/插槽经 attrs / slots 透传给目标组件）。 */
export function createAiaoRxHost(rx: AiaoRx, child: Component): Component {
  return defineComponent({
    setup(_props, { slots }) {
      provideAiaoRx(rx);
      const attrs = useAttrs();
      return () => h(child, attrs, slots);
    }
  });
}

/** 提供 AiaoRx + 对话框关闭上下文（CDK `DialogRef` 的包内替代）的宿主。 */
export function createAiaoRxDialogHost(rx: AiaoRx, close: (result?: unknown) => unknown, child: Component): Component {
  return defineComponent({
    setup(_props, { slots }) {
      provideAiaoRx(rx);
      provide(ENTITY_DIALOG_CONTEXT, { close });
      const attrs = useAttrs();
      return () => h(child, attrs, slots);
    }
  });
}

/** 提供任意 inject 键值对的宿主。 */
export function createProvidedHost(provides: Array<[InjectionKey<unknown>, unknown]>, child: Component): Component {
  return defineComponent({
    setup(_props, { slots }) {
      for (const [key, value] of provides) {
        provide(key, value);
      }
      const attrs = useAttrs();
      return () => h(child, attrs, slots);
    }
  });
}

/** 带 AiaoRx provider 挂载目标组件。 */
export function mountWithAiaoRx(
  component: Component,
  rx: AiaoRx,
  options?: Record<string, unknown>
): { wrapper: VueWrapper; child: VueWrapper } {
  const host = createAiaoRxHost(rx, component);
  const wrapper = mount(host, options as never);
  const child: VueWrapper = wrapper.findComponent(component as never) as never;
  return { wrapper, child };
}
