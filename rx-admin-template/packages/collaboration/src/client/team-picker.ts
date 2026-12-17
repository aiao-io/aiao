/**
 * 「还不是成员」页上的邀请入口（ADMIN-US-237，D-25 改写）。空间列表页与空间卡片随 D-25 下线；ADMIN-US-245 把预填的「接受邀请」表单
 * 换成粘贴邀请链接的输入框，加入与拒绝都在落地卡片上（`invitation-card.ts`）。离线冷启动时实体页上方原有的「离线可继续的分支」列表随
 * D-28 撤下：离线时在此设备已有的分支之间切换走分支芯片的下拉（ADMIN-US-252 AC#2）。
 */
import { section } from './elements.js';
import { invitationPasteBox } from './invitation-card.js';

/**
 * 「还不是成员」页上的邀请入口（说明之下）：粘贴工作台管理员发来的邀请链接，解析成功就打开页面上的落地卡片。
 * 离线时同样可用，卡片写明查看邀请需要联网，联网后不用刷新即显示内容。
 *
 * @param open 打开落地卡片（解析成功的邀请链接）。
 */
export function invitationEntry(open: (link: string) => void): HTMLElement {
  const entry = section('接受工作台邀请', {
    icon: 'user-plus',
    description: '粘贴邀请链接后会显示这份邀请的内容，由你决定加入或拒绝；邀请只对受邀邮箱有效'
  });
  entry.append(invitationPasteBox({ open }));
  return entry;
}
