/**
 * 订单入口的用词（ADMIN-US-284 技术笔记，契约 C14「订单：服务端优先」）：订单页的推送与拉取与工作台的推送区分开，入口旁常驻一句写明
 * 直接生效、不经变更请求。订单页的两个按钮与这句说明取这里的中文，英文与词条表一致。
 */
export const orderWords: Readonly<Record<'push' | 'pull' | 'direct', { zh: string; en: string }>> = Object.freeze({
  push: { zh: '推送订单', en: 'Push orders' },
  pull: { zh: '拉取订单', en: 'Pull orders' },
  direct: { zh: '直接生效，不经变更请求', en: 'Applies directly, no change request' }
});
