export class AiaoRxPluginSync {
  name = 'sync';
  readonly inject = ['plugin:history'] as const;
}
export const aiaoRxPluginSync = () => new AiaoRxPluginSync();
