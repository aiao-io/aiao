/**
 * 应用自己的本机数据：应用在工作台副本之外另开的本机库（例如一个服务端优先的业务库），登记之后与工作台副本一起列在「此设备上的数据」、
 * 一起移除，未推送的操作写进退出确认与退出工作台的确认框（ADMIN-US-284 AC#11、AC#12）。
 *
 * @remarks
 * 这里只读应用写下的本机记录，不打开应用的库：账号菜单在首屏的轻量入口里。文案是带 `{v0}`（未推送的操作数）的中文原文，经
 * `tx()` 翻译，译文由应用用 `registerMessages()` 补进词条表。
 */
import type { AiaoRx, AiaoRxIdentity } from '@aiao/rx';
import type { LedgerStorage, SpaceScope } from './task-ledger.js';

/** 应用的一份本机数据在此设备上的记录：一个工作台一条。 */
export interface AppLocalCopy {
  readonly teamId: string;
  readonly appId: string;
  /** 未推送（含结果待确认）的操作数：移除时将永久丢失的条数 */
  readonly unpushed: number;
}

/** 各处显示的文案；`{v0}` 是未推送的操作数，`name` 除外。 */
export interface AppLocalDataTexts {
  /** 「此设备上的数据」里那一行的名称 */
  readonly name: string;
  /** 那一行的未推送条数 */
  readonly unpushed: string;
  /** 移除工作台副本的确认框里，将一起丢失的条数 */
  readonly removed: string;
  /** 全部移除并退出的确认框里，将丢失的条数 */
  readonly removedAll: string;
  /** 退出账号的确认框里的一行 */
  readonly signOut: string;
  /** 退出工作台的确认框里的一行：退出之后这些操作会怎样 */
  readonly leave: string;
}

/** 应用登记的一份本机数据。 */
export interface AppLocalData {
  /** 标识：小写字母、数字与连字符。同时是各处测试标识与 `data-row-kind`、`data-effect` 的取值 */
  readonly key: string;
  readonly texts: AppLocalDataTexts;
  /** 去推送的页面（应用内的路径，以 `/` 开头）：只有这份数据有未推送的操作时，退出确认的「先去推送」到这里 */
  readonly page: string;
  /** 读这个账号在此设备上的记录；别的账号的不返回 */
  readonly copies: (storage: LedgerStorage, userId: string) => readonly AppLocalCopy[];
  /** 删掉一个工作台的记录：库已经删掉之后、清当前账号的本机记录时调用 */
  readonly clear: (storage: LedgerStorage, scope: SpaceScope) => void;
  /**
   * 建一个未连接的库实例的工厂（按需加载），移除工作台副本时用它一起删库。不给时那一行照常列出，移除工作台副本时不动这份数据
   */
  readonly database?: () => Promise<(scope: SpaceScope, identity: AiaoRxIdentity) => AiaoRx>;
}

/** 有未推送操作的一份应用数据与它的条数。 */
export interface UnpushedAppData {
  readonly data: AppLocalData;
  readonly unpushed: number;
}

const registered = new Map<string, AppLocalData>();

/**
 * 登记应用的一份本机数据；应用启动时（挂载账号菜单之前）调用一次。同一个标识再次登记时换成新的那份。
 *
 * @param data - 应用的本机数据
 * @returns 取消登记
 * @throws Error 标识不合格
 */
export function registerAppLocalData(data: AppLocalData): () => void {
  if (!/^[a-z][a-z0-9-]*$/.test(data.key))
    throw new Error(`app local data ${JSON.stringify(data.key)}: key must be lowercase letters, digits and hyphens`);
  registered.set(data.key, data);
  return () => {
    if (registered.get(data.key) === data) registered.delete(data.key);
  };
}

/** 已登记的各份应用数据，按登记的先后。 */
export const appLocalData = (): readonly AppLocalData[] => [...registered.values()];

/**
 * 有未推送操作的各份应用数据。
 *
 * @param storage - 本机记录所在的存储
 * @param userId - 当前账号
 * @param workbench - 只看这一个工作台；不给时是这个账号在此设备上的全部工作台
 * @returns 未推送操作数大于 0 的各份，按登记的先后
 */
export function unpushedAppData(
  storage: LedgerStorage,
  userId: string,
  workbench?: { readonly teamId: string; readonly appId: string }
): UnpushedAppData[] {
  return appLocalData()
    .map(data => ({
      data,
      unpushed: data
        .copies(storage, userId)
        .filter(copy => !workbench || (copy.teamId === workbench.teamId && copy.appId === workbench.appId))
        .reduce((sum, copy) => sum + copy.unpushed, 0)
    }))
    .filter(({ unpushed }) => unpushed > 0);
}
