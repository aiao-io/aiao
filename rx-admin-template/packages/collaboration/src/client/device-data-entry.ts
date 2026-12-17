/**
 * 「此设备上的数据」的入口登记（ADMIN-US-233 AC#4、ADMIN-US-234）：对话框由账号菜单按需打开（它持有移除入口与本机存储），无权访问页
 * 上「到此设备上的数据移除这份副本」的入口只调用这里登记的打开函数，不另带一份配置。账号菜单卸载时撤销登记；没有登记时入口不出现。
 */

let opener: (() => void) | undefined;
let logout: (() => Promise<void>) | undefined;

/**
 * 登记打开「此设备上的数据」的函数（账号菜单挂载时）。
 *
 * @param open - 打开对话框
 * @returns 撤销登记（只撤自己登记的那一个）
 */
export function registerDeviceDataOpener(open: () => void): () => void {
  opener = open;
  return () => {
    if (opener === open) opener = undefined;
  };
}

/**
 * 当前登记的打开函数；账号菜单没有给出移除入口时为 undefined。
 *
 * @returns 打开函数
 */
export function deviceDataOpener(): (() => void) | undefined {
  return opener;
}

/**
 * 登记账号菜单的清理并退出动作，供邀请页的「换用其他账号」共用。
 *
 * @param run - 清理当前账号的本机数据并退出
 * @returns 撤销登记
 */
export function registerDeviceDataLogout(run: () => Promise<void>): () => void {
  logout = run;
  return () => {
    if (logout === run) logout = undefined;
  };
}

/**
 * 运行当前登记的账号清理并退出动作。
 *
 * @returns 清理并退出；账号菜单尚未挂载时为 null
 */
export function deviceDataLogout(): (() => Promise<void>) | null {
  return logout ?? null;
}
