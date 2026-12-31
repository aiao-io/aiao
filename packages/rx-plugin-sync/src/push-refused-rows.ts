/**
 * @packageDocumentation
 * 推一批时，本机补记的里面有服务端不肯收的：拒掉它们，其余照推。
 *
 * @remarks
 * 服务端逐条交回的拒绝只有三种：没有权限、已经没有这一行、外键指着的行不在。别的约束或者触发器不肯收一行时，整批都失败，
 * 之后每次推送都停在这里，后面的也轮不到。用户自己写的就该这样：不能替他扔掉，留着等人改好。
 *
 * 补记的不同（见 `pending-parents.ts` 与 `pending-fit.ts`）：没有人动手写过，只是本机还留着别人删掉的行，想让远端也跟着留下。
 * 服务端不肯收，就和改一条已经没有的记录一样：拒掉，本地照远端的来，放在里面的随后以外键指着的行不在拒掉。
 *
 * 整批失败时只说第一处错，看不出是哪一行，所以把补记的一行一行单独送：
 *
 * - 放回父行下面的子行最后送，没有谁等着它。用户自己也改过这一行的，他改的那部分和别的一起先送
 * - 别的先送：重新建的行里面放着东西，再删一次的行占着别的行要用的唯一值。它们自己也可能要靠同一批里别的行，
 *   唯一值等着让出来，外键指着刚新建的行：这样的和别的行一起再送一次才算数
 */
import type { RemoteChangeRejection } from '@aiao/rx';

/** 服务端为什么不肯收一行 */
export type RefusalCause = Pick<RemoteChangeRejection, 'code' | 'message'>;

/** 一批的回执里这里要看的部分 */
interface BatchReceipt {
  readonly rejected: readonly { readonly rejection: RemoteChangeRejection }[];
}

/** 一批怎么送、结果记到哪 */
export interface PushChannel<Entry extends object, Receipt extends BatchReceipt> {
  /** 是本机补记的，没有人动手写过 */
  readonly isRestatement: (entry: Entry) => boolean;
  /**
   * 一条里补记的修改：放回父行下面的子行；没有的交回 `undefined`
   *
   * @remarks
   * 整条都是补记的，交回它自己。用户自己也改过这一行的，拆出来的另成一条，原来那条只留下他改的。
   */
  readonly takePutBack: (entry: Entry) => Entry | undefined;
  /** 送一批；整批失败时抛出 */
  readonly send: (entries: Entry[]) => Promise<Receipt>;
  /** 记下一批的回执 */
  readonly record: (entries: readonly Entry[], receipt: Receipt) => void;
  /** 记下服务端不肯收的一行 */
  readonly refuse: (entry: Entry, cause: RefusalCause) => void;
}

/** 数据库的错误码；`NETWORK_ERROR`、`PGRST116` 这样的不是数据库说的 */
const SQLSTATE = /^[0-9A-Z]{5}$/;

/**
 * 说的不是这一行，再推一次可能就好了，或者要等人改服务端
 *
 * @remarks
 * 没有连上（08、26）、没有登录（0P、28）、没有权限或者没有这张表、这一列（3D、3F、42）、不支持这样的请求（0A）、
 * 事务要重来（25、40）、资源不够、被打断或者服务端自己出错（53～55、57、58、72、F0、HV、XX）、同步协议自己的（RX），
 * 以及应用说服务端出了问题的（PT5）。
 *
 * 其余的都算不肯收这一行，应用在触发器里自己定的错误码也在内：认漏了，这台设备就再也推不上去。
 */
const NOT_THE_ROW = /^(?:08|0A|0P|2[568]|3[DF]|4[02]|5[34578]|72|F0|HV|PT5|RX|XX)/;

/** 外键指着的行不在 */
const MISSING_PARENT = '23503';

/** 可能是同一批里别的行造成的：外键指着它们新建的行，或者唯一值等着它们让出来 */
const NEEDS_OTHERS: ReadonlySet<string> = new Set([MISSING_PARENT, '23505', '23P01']);

/** 别的行都写好了，没有什么要等的 */
const NEEDS_NOTHING: ReadonlySet<string> = new Set();

function refusalOf(error: unknown): RefusalCause | undefined {
  if (!(error instanceof Error)) return undefined;
  const code: unknown = Reflect.get(error, 'code');
  if (typeof code !== 'string' || !SQLSTATE.test(code) || NOT_THE_ROW.test(code)) return undefined;
  return { code, message: error.message };
}

type Attempt<Receipt> = { readonly receipt: Receipt } | { readonly cause: RefusalCause; readonly error: unknown };

/** 送一批：收下的交回回执，因为其中一行写不进去而整批失败的交回原因；别的错误照抛 */
async function attempt<Entry extends object, Receipt extends BatchReceipt>(
  entries: Entry[],
  { send }: PushChannel<Entry, Receipt>
): Promise<Attempt<Receipt>> {
  try {
    return { receipt: await send(entries) };
  } catch (error) {
    const cause = refusalOf(error);
    if (!cause) throw error;
    return { cause, error };
  }
}

/** 单独送补记的一行，记下结果；错误码在 `awaited` 里的不算数，不记，交回错误码 */
async function pushAlone<Entry extends object, Receipt extends BatchReceipt>(
  entry: Entry,
  channel: PushChannel<Entry, Receipt>,
  awaited: ReadonlySet<string>
): Promise<string | undefined> {
  const sent = await attempt([entry], channel);
  const cause = 'cause' in sent ? sent.cause : sent.receipt.rejected[0]?.rejection;
  if (cause && awaited.has(cause.code)) return cause.code;
  if ('receipt' in sent) channel.record([entry], sent.receipt);
  else channel.refuse(entry, sent.cause);
  return undefined;
}

/** 重新建的、再删一次的一行一行单独送，再送其余的 */
async function pushApart<Entry extends object, Receipt extends BatchReceipt>(
  entries: readonly Entry[],
  channel: PushChannel<Entry, Receipt>
): Promise<void> {
  const settled = new Set<Entry>();
  const clashing = new Set<Entry>();
  for (const entry of entries.filter(channel.isRestatement)) {
    const awaited = await pushAlone(entry, channel, NEEDS_OTHERS);
    if (!awaited) settled.add(entry);
    else if (awaited !== MISSING_PARENT) clashing.add(entry);
  }
  const rest = entries.filter(entry => !settled.has(entry));
  if (rest.length === 0) return;
  const sent = await attempt(rest, channel);
  if ('receipt' in sent) return channel.record(rest, sent.receipt);
  // 没有等着唯一值的，写不进去的就是用户自己写的行
  if (clashing.size === 0) throw sent.error;
  const others = rest.filter(entry => !clashing.has(entry));
  if (others.length > 0) channel.record(others, await channel.send(others));
  for (const entry of clashing) await pushAlone(entry, channel, NEEDS_NOTHING);
}

/**
 * 推一批；本机补记的里面服务端不肯收的拒掉，其余照推
 *
 * @param entries - 这一批的条目，被引用的新行在前
 * @param channel - 见 {@link PushChannel}
 * @throws 服务端不肯收用户自己写的行，或者推送本身出了问题：这一批没有推完
 */
export async function pushBatch<Entry extends object, Receipt extends BatchReceipt>(
  entries: Entry[],
  channel: PushChannel<Entry, Receipt>
): Promise<void> {
  const sent = await attempt(entries, channel);
  if ('receipt' in sent) return channel.record(entries, sent.receipt);
  const putBack = new Set(entries.flatMap(entry => channel.takePutBack(entry) ?? []));
  if (putBack.size > 0) {
    const others = entries.filter(entry => !putBack.has(entry));
    if (others.length > 0) await pushBatch(others, channel);
    for (const entry of putBack) await pushAlone(entry, channel, NEEDS_NOTHING);
    return;
  }
  if (!entries.some(channel.isRestatement)) throw sent.error;
  if (entries.length === 1) return channel.refuse(entries[0], sent.cause);
  await pushApart(entries, channel);
}
