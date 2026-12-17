/** 页面可以先于外壳挂载。每个提供方只负责撤下自己的节点。 */
export function createPageSlot() {
  let target: HTMLElement | undefined;
  let content: HTMLElement | undefined;
  return {
    attach(host: HTMLElement) {
      target = host;
      if (content) host.replaceChildren(content);
      return () => {
        if (target !== host) return;
        host.replaceChildren();
        target = undefined;
      };
    },
    show(node: HTMLElement) {
      content = node;
      target?.replaceChildren(node);
      return () => {
        if (content !== node) return;
        node.remove();
        content = undefined;
      };
    }
  };
}

/** 工作台状态栏右侧的当前页面信息，生命周期与页面一致。 */
export const pageStatusSlot = createPageSlot();
