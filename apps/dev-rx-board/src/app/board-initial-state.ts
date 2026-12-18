/**
 * 打开看板外壳之前准备初态。
 *
 * @remarks
 * 正式构建什么都不做：演示数据只装进新库（US-537）。开发者专用的 `build-preexisting` 构建用
 * `board-initial-state.preexisting.ts` 换掉本文件，在一个已有非看板实体数据的库上装看板（US-540 AC#7）。
 */
export const prepareBoardInitialState = async (): Promise<void> => undefined;
