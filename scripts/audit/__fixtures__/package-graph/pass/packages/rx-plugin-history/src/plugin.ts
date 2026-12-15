export class AiaoRxPluginHistory {
  name = 'history';
  readonly inject = [] as const;
}
export const aiaoRxPluginHistory = () => new AiaoRxPluginHistory();
