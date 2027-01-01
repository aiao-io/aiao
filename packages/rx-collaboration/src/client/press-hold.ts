/**
 * 指针按着时推迟重绘。
 *
 * 协作界面的视图在数据变化时整块换掉里面的元素。这次更换落在按下与松开之间时，按下的按钮已经离开文档，浏览器不派发点击，
 * 用户点了没有反应。所以数据变化引起的重绘等松开、点击落定之后再做，几次变化只画一次最新的；用户自己的动作（点击、输入）引起的
 * 重绘照常马上画。
 */

/**
 * 触屏与手写笔抬起之后最多等点击这么久（毫秒）。真实 Chromium 里触屏的点击在 pointerup 之后另派一个任务，重绘抢在前面的话，点击会落在
 * 新换上的按钮上，带的就是用户没看过的数据。划过一段才抬起这类没有点击的，等满为止。
 */
const tapWait = 1000;

/** 一处界面上的指针是否按着，见 {@link pressHold}。 */
export interface PressHold {
  /** 正按着，或刚松开、点击还没落定 */
  readonly held: boolean;
  /** 撤下监听；之后不再通知 */
  readonly dispose: () => void;
}

/**
 * 跟踪指针有没有按在这几处上。等不到松开时（指针被取消、弹出系统菜单、切走窗口、按着移出窗口）同样按已松开算，不会一直卡在按着。
 *
 * @param settled - 松开并且点击落定之后调用一次
 * @param areas - 哪几处（里面的元素会被重绘换掉）
 * @returns 是否按着，以及撤下监听的函数
 */
export function pressHold(settled: () => void, ...areas: readonly [HTMLElement, ...HTMLElement[]]): PressHold {
  const page = areas[0].ownerDocument;
  const listening = new AbortController();
  const { signal } = listening;
  /** 按着的指针；没有按着时为 null。只记最近按下的那个：两个手指同时按着时浏览器不派发点击。 */
  let pressed: number | null = null;
  /** 松开之后等点击落定的定时器。 */
  let settling: ReturnType<typeof setTimeout> | undefined;
  /**
   * 左键（触摸、笔尖）按下，或中键（在新标签页打开链接）按下；右键弹出菜单，不算。上一次松开还没落定时一并作废，等这一次松开。
   */
  const press = ({ button, pointerId }: PointerEvent) => {
    if (button > 1) return;
    clearTimeout(settling);
    settling = undefined;
    pressed = pointerId;
  };
  /** 已松开：等 `wait` 毫秒算落定；不写时是下一个任务，点击已经派发。 */
  const settle = (wait = 0) => {
    if (pressed === null) return;
    clearTimeout(settling);
    settling = setTimeout(() => {
      settling = undefined;
      pressed = null;
      settled();
    }, wait);
  };
  /** 指针抬起：鼠标的 click 与 pointerup 在同一个任务里派发；触屏与手写笔等点击到了再算（{@link tapWait}）。 */
  const lift = ({ pointerId, pointerType }: PointerEvent) => {
    if (pointerId === pressed) settle(pointerType === 'touch' || pointerType === 'pen' ? tapWait : 0);
  };
  /** 抬起之后等的点击到了。 */
  const tapped = () => {
    if (settling !== undefined) settle();
  };
  /** 指针被取消（开始滚动、原生拖放）：不会再有点击。 */
  const cancel = ({ pointerId }: PointerEvent) => {
    if (pointerId === pressed) settle();
  };
  /** 弹出系统菜单、切走窗口：松开不一定送到本页。 */
  const interrupt = () => settle();
  /** 按着的指针移动时已没有键按下：松开没有送到本页，按已松开算，免得界面一直不刷新。 */
  const move = ({ pointerId, buttons }: PointerEvent) => {
    if (pointerId === pressed && buttons === 0 && settling === undefined) settle();
  };
  /** 按着移出窗口：在外面松开不一定送到本页，不再等。触屏抬起之后也派发它，那时已经在等点击，不算。 */
  const leave = ({ pointerId, relatedTarget }: PointerEvent) => {
    if (pointerId === pressed && relatedTarget === null && settling === undefined) settle();
  };
  for (const area of areas) area.addEventListener('pointerdown', press, { signal });
  // 捕获阶段：别处拦下冒泡的松开也要收到
  const captured = { signal, capture: true };
  page.addEventListener('pointerup', lift, captured);
  page.addEventListener('pointermove', move, captured);
  page.addEventListener('pointerout', leave, captured);
  page.addEventListener('click', tapped, captured);
  page.addEventListener('pointercancel', cancel, captured);
  page.addEventListener('contextmenu', interrupt, captured);
  page.defaultView?.addEventListener('blur', interrupt, { signal });
  return {
    get held() {
      return pressed !== null;
    },
    dispose: () => {
      listening.abort();
      clearTimeout(settling);
      pressed = null;
    }
  };
}

/** 指针按着时不换元素的重绘，见 {@link steadyPaint}。 */
export interface SteadyPaint {
  /** 马上画：首次挂载，以及用户自己的动作引起的重绘 */
  readonly now: () => void;
  /** 数据、联网、语言或窗口宽窄变了：没有按着就马上画；按着就等松开，几次变化只画一次最新的 */
  readonly follow: () => void;
  /** 撤下监听；推迟着的那一次不再画 */
  readonly dispose: () => void;
}

/**
 * 给自己订阅变化、自己重绘的视图用：变化经 `follow()` 来，指针按着时推迟（{@link pressHold}）。
 *
 * @param draw - 照此刻的现场画一遍
 * @param areas - 会被 `draw` 换掉元素的几处
 * @returns 两种重绘与撤下监听的函数
 */
export function steadyPaint(draw: () => void, ...areas: readonly [HTMLElement, ...HTMLElement[]]): SteadyPaint {
  /** 按着时来过变化，松开之后要补画。 */
  let stale = false;
  const now = () => {
    stale = false;
    draw();
  };
  const hold = pressHold(
    () => {
      if (stale) now();
    },
    ...areas
  );
  return {
    now,
    follow: () => {
      if (hold.held) stale = true;
      else now();
    },
    dispose: hold.dispose
  };
}
