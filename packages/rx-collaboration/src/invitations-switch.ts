/**
 * 这个部署用不用邀请：没有邮箱登录、成员由管理员或部署方直接加入（`bootstrap.ts --add-member`）的部署，由宿主在启动时关掉一次。
 *
 * @remarks
 * 关掉之后界面上不再有邀请：侧栏的「邀请成员」「邀请记录」与它们的地址、变更请求与主干保护页上缺人时的邀请出路、「还不是成员」页的落地卡片
 * 与粘贴框、登录页的邀请提示，提到邀请的说明换成「请管理员加为成员」。只管界面，不是安全边界：平台的邀请命令（`rx_team_invite` 等）仍按
 * 成员权限放行。单独成一个模块、不导入别的，首屏入口与协作界面读到的是同一份登记。
 */
let enabled = true;

/**
 * 登记这个部署用不用邀请；要在挂载登录页、侧栏与协作界面之前调用。
 *
 * @param value - `false` 关掉邀请的入口与文案；默认是 `true`
 */
export function setInvitationsEnabled(value: boolean): void {
  enabled = value;
}

/** 这个部署用不用邀请。 */
export function invitationsEnabled(): boolean {
  return enabled;
}
