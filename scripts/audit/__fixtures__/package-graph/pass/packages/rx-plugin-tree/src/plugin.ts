export class AiaoRxPluginTree {
  name = 'tree';
  readonly inject = [] as const;
}
export const aiaoRxPluginTree = () => new AiaoRxPluginTree();
