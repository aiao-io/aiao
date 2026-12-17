export class AiaoRxPluginQueryCache {
  name = 'queryCache';
  readonly inject = [] as const;
}
export const aiaoRxPluginQueryCache = () => new AiaoRxPluginQueryCache();
