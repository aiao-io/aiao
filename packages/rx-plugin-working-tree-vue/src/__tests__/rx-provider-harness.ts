import { type AiaoRx } from '@aiao/rx';
import { provideAiaoRx, type AiaoRxInput } from '@aiao/rx-vue';
import { defineComponent, h, type Component } from 'vue';

export const createAiaoRxProviderHarness = (database: AiaoRxInput<AiaoRx>, child: Component): Component =>
  defineComponent({
    setup() {
      provideAiaoRx(database);
      return () => h(child);
    }
  });
