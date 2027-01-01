import { element } from './elements.js';

/**
 * 展开状态的读取与「首次展开」通知，由挂载层提供：展开状态取自上一次重绘前各 details 的实际状态
 * （也含重绘后恢复为展开的），通知用来触发一次重绘。
 */
export interface Disclosures {
  /** 该键的 details 是否处于展开状态。 */
  isOpen(key: string): boolean;
  /** 用户展开了一个尚未生成内容的 details，需要重绘以生成并加载它的内容。 */
  reveal(): void;
}

/**
 * 重绘会换掉内容的视图记着哪些折叠项展开着：换掉之前 `remember()`，换完 `restore()`（或用 `isOpen()` 照原样生成）。
 * 读的是页面上此刻的 `open`，不等 `toggle`：浏览器另派一个任务才派发它，松开之后的补画可能赶在它前面，那时旧元素已经离开文档。
 */
export class OpenDisclosures {
  readonly #open = new Set<string>();
  /** @param host - 会被换掉的折叠项在它里面，带 `data-disclosure-key` 的才管 */
  constructor(private readonly host: Element) {}
  /** 换掉内容之前：照页面记下每个折叠项展开着没有。 */
  remember(): void {
    for (const { key, details } of this.#keyed()) {
      if (details.open) this.#open.add(key);
      else this.#open.delete(key);
    }
  }
  /** 换上新内容之后：照记下的展开或收起。 */
  restore(): void {
    for (const { key, details } of this.#keyed()) details.open = this.#open.has(key);
  }
  /** 上一次记下时这个键的折叠项是否展开着。 */
  isOpen(key: string): boolean {
    return this.#open.has(key);
  }
  /** 全部忘掉。 */
  clear(): void {
    this.#open.clear();
  }
  #keyed(): { key: string; details: HTMLDetailsElement }[] {
    return [...this.host.querySelectorAll<HTMLDetailsElement>('details[data-disclosure-key]')].map(details => ({
      key: details.dataset['disclosureKey']!,
      details
    }));
  }
}

/**
 * 节点是不是 `<details>`，并据此把类型收窄到 `HTMLDetailsElement`（才能读写 `open`）。
 * 按标签名判断，不用 `instanceof HTMLDetailsElement`：挂载点所在的文档不一定是全局 `window` 的那一份，构造器对不上时会误判为否。
 */
export function isDetails(node: Element | null): node is HTMLDetailsElement {
  return node?.tagName === 'DETAILS';
}

/**
 * 创建内容较大的 `<details>`：只有它处于展开状态（含重绘后恢复为展开）时 `open` 才为 true，
 * 调用方此时才生成并加载内容；折叠时只放 summary 等轻量内容。
 * 用户首次展开一个折叠项时通知 `reveal` 重绘一次，重绘时按展开状态生成内容；
 * 重绘后的元素若已带着内容展开，不会再重复通知。
 */
export function lazyDetails(key: string, disclosures: Disclosures): { details: HTMLDetailsElement; open: boolean } {
  const details = element('details');
  details.dataset['disclosureKey'] = key;
  const open = disclosures.isOpen(key);
  let built = open;
  details.addEventListener('toggle', () => {
    if (!details.open || built) return;
    built = true;
    disclosures.reveal();
  });
  return { details, open };
}
