/**
 * @packageDocumentation
 * 重新建到远端的一行，在远端日志里的时间。
 *
 * @remarks
 * 别人删掉、本机留着的一行会重新建到远端，见 `pending-parents.ts` 与 `pending-fit.ts`。还没升级的客户端不知道有这回事：
 * 它自己也删了这一行、还没推时，拿自己删的时间去比这一行最后一条日志的时间，自己更晚就不要这一行；放在里面的东西照样
 * 拉下来，撞上外键，整个事务回滚。之后每次拉取都停在同一个地方，推送也轮不到，要等它升级才好。
 *
 * 所以这一行推上去的时间整个往后挪几千年，旧客户端怎么比都是远端更晚，这一行就回来。拉下来时挪回去，合并与裁决器
 * 看到的还是真正的时间，补记的照旧看得出是补记的，见 `restatedAt`。
 */
import type { RemoteChange } from '@aiao/rx';

/** 挪多远：从 1970 年到 6970 年。挪过之后年份还是四位数，写法不变 */
const POSTPONED_MS = Date.UTC(6970, 0);

/** 推上去之前往后挪：没升级的客户端怎么比都是它更晚 */
export const postponed = (createdAt: Date): Date => new Date(createdAt.getTime() + POSTPONED_MS);

/** 挪过的都不早于它，真正的时间都早于它 */
const POSTPONED_FROM = new Date(POSTPONED_MS);

/** 拉下来的一条换回真正的时间；没有挪过的原样交回，见 {@link postponed} */
export const withActualTime = (change: RemoteChange): RemoteChange =>
  change.createdAt >= POSTPONED_FROM ? retimed(change, new Date(change.createdAt.getTime() - POSTPONED_MS)) : change;

/** 照抄一条变更，换个时间；留着原型 */
export const retimed = <T extends Pick<RemoteChange, 'createdAt'>>(change: T, createdAt: Date): T =>
  Object.assign(Object.create(Object.getPrototypeOf(change) as object) as T, change, { createdAt });
