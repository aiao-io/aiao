import { type AiaoRx } from '@aiao/rx';
import { defineComponent, h, type Component } from 'vue';
import { provideAiaoRx, type AiaoRxInput } from '../rx-vue';

export const createAiaoRxProviderHarness = (database: AiaoRxInput<AiaoRx>, child: Component): Component =>
  defineComponent({
    setup() {
      provideAiaoRx(database);
      return () => h(child);
    }
  });
