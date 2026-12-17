export class AiaoRxPluginGraph {
  name = 'graph';
  readonly inject = [] as const;
}
export const aiaoRxPluginGraph = () => new AiaoRxPluginGraph();
