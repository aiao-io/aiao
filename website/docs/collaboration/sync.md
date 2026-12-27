# 同步策略

Aiao 支持在本地与远程之间灵活同步数据。通过配置 `sync` 选项，你可以实现从完全离线到实时同步的各种模式。

```ts
import { AiaoRx, SyncType } from '@aiao/rx';

const rx = new AiaoRx({
  dbName: 'demo',
  entities: [...],
  sync: {
    type: SyncType.None,          // 策略类型
    local: { adapter: 'wa-sqlite' }, // 本地存储（可选）
    // remote: { adapter: 'xxx' } // 远程存储（可选）
  }
});
```

## 策略类型

| 策略         | 数据流向 | 场景         |
| :----------- | :------- | :----------- |
| `None`       | 单向     | 离线应用     |
| `Full`       | 双向     | 完整离线访问 |
| `Filter`     | 双向     | 条件过滤     |
| `QueryCache` | 按需     | 海量数据缓存 |

:::tip 推荐配置
对于需要离线访问的应用，推荐使用 `SyncType.Full` 实现双向数据同步。
:::

## Full 同步快速入门

`SyncType.Full` 是最常用的同步策略，适用于需要完整离线访问能力的应用。

### 基本配置

推拉同步不在 core 里，需要装两个插件：

```bash
pnpm add @aiao/rx-plugin-history @aiao/rx-plugin-sync
```

`@aiao/rx-plugin-sync` 声明 `inject: ['plugin:history']`，历史插件是它进入 active 的硬前置——一次往返结束要作废 undo 边界、结算待拉计数，那些状态的主人在历史侧。没装历史插件时同步插件不会安装，`rx.syncManager` 这个槽位就不存在。

```ts
import { AiaoRx, SyncType } from '@aiao/rx';
import { aiaoRxPluginHistory } from '@aiao/rx-plugin-history';
import { aiaoRxPluginSync } from '@aiao/rx-plugin-sync';
import { AiaoRxAdapterWaSqlite } from '@aiao/rx-adapter-wa-sqlite';
import { AiaoRxAdapterSupabase } from '@aiao/rx-adapter-supabase';

const rx = new AiaoRx({
  dbName: 'my-app',
  entities: [Todo, User],
  sync: {
    type: SyncType.Full,
    local: { adapter: 'wa-sqlite' },
    remote: { adapter: 'supabase' }
  }
});

// 注册适配器
rx.adapter('wa-sqlite', db => new AiaoRxAdapterWaSqlite(db, { vfs: 'IDBBatchAtomicVFS' }));
rx.adapter(
  'supabase',
  db =>
    new AiaoRxAdapterSupabase(db, {
      supabaseUrl: 'YOUR_SUPABASE_URL',
      supabaseKey: 'YOUR_SUPABASE_KEY'
    })
);

// 注册插件。顺序随意：宿主按 `inject` 拓扑排序，历史插件一定先装完
rx.use(aiaoRxPluginHistory);
rx.use(aiaoRxPluginSync);

await rx.connect('wa-sqlite');
```

`use()` 传的是**插件工厂函数本身**，不要调用它（`rx.use(aiaoRxPluginSync)`，不是 `rx.use(aiaoRxPluginSync())`）。

### 执行同步

同步入口挂在 `rx.syncManager` 上，由同步插件在连接纪元内装配——**`await connect()` 之后才可用**。

```ts
const sync = rx.syncManager;

// 双向同步单个仓库
const result = await sync.syncRepository('public', 'Todo');
console.log(`拉取: ${result.pullResult.pulled}, 推送: ${result.pushResult.pushed}`);

// 批量同步所有仓库
const bulkResult = await sync.bulkSync();
console.log(`同步了 ${bulkResult.results.length} 个仓库`);

// 仅拉取远程数据
await sync.syncRepository('public', 'Todo', { direction: 'pull' });

// 仅推送本地变更
await sync.syncRepository('public', 'Todo', { direction: 'push' });
```

:::warning 从 `versionManager` 迁移
同步方法过去挂在 `rx.versionManager` 上，现在全部搬到 `rx.syncManager`。`versionManager` 仍然存在，但只保留历史与分支 API。对照表见[历史与同步拆包](../migration/history-sync-plugins.md)。
:::

### 拉取时删父行

别的设备把子行挪到新父行下面、又删了旧父行时，子行会留在新父行下面，不论这两条改动是不是同一次拉到的：

- 一轮拉取的改动在一个本地事务里合成一次写入，子行先离开，父行再删。没有挪走的子行照旧按外键的 `onDelete` 处理。
- 拉到的删除会连累本机还挂着的子行、而子表不在这一轮里时（例如 `pullRepository()` 只点名了父表），同步插件把子表的变更补拉到这条删除为止，放进同一个事务；子行引用的其他父表也一起补拉。带进来的条数计在点名的仓库上。
- 已知限制：父表或子表按区同步，或子表被单独关掉了同步时管不到，外键是 `CASCADE` 的，挪走的子行会跟着旧父行删掉。子表按区同步或关掉了同步、外键是 `RESTRICT`（必填外键的默认值）的，不论子行是挪走还是删掉，PGlite 每次拉取都报 `23001`，停在原地。避开的办法：按区同步的，先 `pullRepository(命名空间, 子表, { includeRelated: false })` 再 `pull()`，挪去的新父行本机还没有时不管用；关掉了同步的，打开子表的同步再拉取。
- 已知限制：父表和子表都按区同步、`config.entities` 里父表写在前面时，另外两种外键规则拉取后也会和远端不一致。`RESTRICT` 与 `NO_ACTION`：别人把子行挪走、再删掉旧父行，子行跟过去了，旧父行却留在本机；把子行连同父行一起删掉，本机这两行都会留着。两种都只在第一次拉取报 `kept … local row(s)`，之后不再报，再拉取也清不掉。`SET_NULL`：别人给父行换了区，本机子行的外键会变成空，再拉取也补不回来。

### 推送顺序

推送的顺序由外键与唯一值决定，与 `config.entities` 的书写顺序无关：删除子先父后，新建与修改父先子后，唯一值先让出后用上；外键与唯一值要求的先后冲突时，以外键为准。父行和引用它的子行同批新建时，父行一定先到远端，子行不会撞上外键被拒；同一张表引用自己（文件夹套文件夹）、几张表互相引用的也一样，一批装不下、分成几次请求时照样成立。例外是同一张表里两条新行互相引用，见下面的已知限制。

按区同步（业务表带 `rx_bucket`）与按条件同步（`SyncType.Filter`）的实体用同一个顺序。

- `push()`（以及 `bulkSync({ operation: 'push' })`）把所有要推的仓库合成一次推完，每个仓库只计一次，级联顺带推上去的仓库同样计入 `pushed` / `failed`，它们的失败也进 `failures`。系统表不在推送目标里。
- `pushRepository(namespace, entity)` 默认（`includeRelated: true`）推目标所在的整个连通分量：它引用的父仓、引用它的子仓，以及沿外键能连到的其余仓库。只推子仓时，父仓的新行会先推上去。
- `push({ repositoryFilter })` 与 `bulkSync` 点名仓库时同样连同连通分量一起推；带进来的关联仓在 `bulkSync` 的 `results` 里各占一条，排在点名的仓库之后。
- 外键取实体合并后的元数据：父类上声明的关系、实体级复合外键 `foreignKeys` 都算。
- 远端确实没有父行（例如已被别的客户端删掉）时，子行照旧以 `dependency` 被拒，本地对齐成远端的样子：新建的子行从本地删掉，挪过去的回到远端原来的父行下面，先拉取、已经随那个父行从本地消失的也补回来。看的是最后的父行：新行只在中途待过那个已经没了的父行、后来又挪到别处的，照常推上去；日志要分几段推送时例外，见下面的已知限制。
- 把子行挪到别的父行下面、又删了旧父行时，旧父行等子行挪走之后才删，外键是 `CASCADE` 的不会连带删掉挪走的子行。外键是 `SET_NULL`、`SET_DEFAULT` 的不用等。挪动被远端拒绝时，旧父行也不删：两条都算被拒（旧父行的 `reason` 是 `dependency`，`dependsOn` 指向没挪走的那一行），本地一起恢复。远端对看不到的行也只答被拒，分不清子行现在挂在哪里，所以从严：还没推过的新行挪走后被拒，它待过的父行也留下；子行只在本机中途经过、远端从没到过的父行也一样。多留的父行再删一次即可；子行没有退回原处的（见下面的已知限制），先别删。
- 唯一值换手时，先推让出的那一行，再推用上的那一行：删掉旧行后用它的名字新建、几行接力改名、两行经过临时名互换都推得完，几列一起唯一与带条件的唯一索引也算。排不出先后的（例如新行要用的名字，正被等着最后才删的旧父行占着），按本机写入的先后分段推送，每多一段，涉及的仓库各多一到三次请求。
- 同一个本地事务里的改动不拆成两段，整个事务可以和它前后的改动分开推：书先单独搬走，再在一个事务里删掉旧书架、建同名的新书架，推得完。让出、用上与它们之间的牵连全在一个事务里又排不出先后时（搬书也写在那个事务里），由远端以唯一冲突（`code` 为 `23505`）拒绝，这次推送报错、本地的改动都留着；看得出占着值的是哪一行时，报错会写明，先给其中一行换个值再推送即可。
- 一次推送分成几次请求、中途断掉时，已经被接受的变更记为推送过，再推只发剩下的；仓库的结果仍是失败，`failed` 是剩下的条数。被拒的新建，以及同一行还有改动没推完的，留到下一次推送再对齐本地。
- 推送途中又改了被拒的那一行时，这次照样报被拒，本地先不动；下一次推送连同后来的改动一起再推，仍被拒才对齐成远端的样子，后来对别的字段的改动也一起退回。因为引用它而被拒的新行跟它一起留到下一次。分几段推送、同一行后面一段的改动已经被接受时，前面被拒的那次不再重推，后来的改动照常推送。
- 在 `main` 上推送被拒时，这一行整行对齐成远端的样子，子分支接着改过它也一样；子分支改的还在，切过去就看得到。在子分支上推送、父分支的改动被拒时，子分支只退它看得见的部分：子分支自己改过的字段不动，推没推上去都算，其余字段对齐成远端的样子；分叉点之后父分支才改的，子分支的行不动。
- 有两种情况本地的行一个字段都不动，留着被拒的值：别的分支删掉或重建过这一行；被拒的是新建、别的分支又接着改过它。后一种有一个例外：它的父行已经被别人删掉时，照样从本地删掉。怎样处理见下面的已知限制。
- 子行的删除被拒、父行的删除却被接受时，外键是 `CASCADE` 的，远端把子行也一起删掉。子行照样报被拒，本地不把它补回来，这次推送就结清，待推数归零。
- 拿到回执的变更，不论被接受还是被拒，都不能再撤销，也不再计入待推数。
- 被拒的变更还在本地日志里，只是不再推送。切换分支、合并、对比照日志来，仍然算上它，见下面的已知限制。
- 已知限制：切走分支再切回来，被拒的改动可能又出现，待推数却是 0，再推送、再拉取都不恢复。`0.0.31` 也一样。按被拒的是什么分开处理：
  - 改过的又是被拒的值：自己再改一次同一个字段、再推送。别人改了同一个字段，拉取之后也对，但再切走切回来又是被拒的值；别人改的是别的字段，不恢复。
  - 删掉的又没了：用原来的 id 重建再推送，或者换一个新库重新拉取。别人再改它也不会回来。这时再删它的父行，远端那一行还在，外键是 `RESTRICT` 的推送会停住（见下面 PostgreSQL 18 的限制）；别人在远端把那一行删掉或挪走，再推送就好。
  - 新建的又回来了：再删一次、再推送。Supabase 服务端脚本早于 0.1.0 的，按区同步的表先别删：远端没有这一行，认不出它属于哪个区，这张表之后每次推送都失败，见下面按区同步的已知限制。[升级之后](../migration/supabase-server-change-log.md)直接删就行。
  - 在子分支上撤销更晚的那次改动，也会露出父分支被拒的值。
- 已知限制：分出一条分支之后，在原来的分支上新建、改名或挪动被拒，接着用同一个唯一值新建一行并推送成功，或者删掉了那次要挪去的父行：切到先前分出的那条分支，就切不回来了，每次都报唯一冲突或外键错误，本地停在那条分支上。被拒之后重建，换一个没用过的名字；那次要挪去的父行先别删。已经同名重建的，切走之前先给新的那一行改名，就能来回切，只是被拒的那一行会再出现。被拒之后才分出来的分支不受影响。`0.0.31` 也一样。
- 已知限制：在别人已经删掉的文件夹下新建一行、被拒之后，切到别的分支就切不回来了，每次都报外键错误，本地停在原来的分支上。先拉取，确认文件夹还在，再往里新建。`0.0.31` 也一样。
- 已知限制：分出一条分支之后，在原来的分支上把旧行挪进一个后来没有了的父行（被别人删掉了，或者它也是新建的、这次一起被拒），挪动被拒、退回原处：切到先前分出的那条分支，就切不回来了，每次都报外键错误。外键是 `RESTRICT` 的还有一种：先挪走子行，再分出分支，再回来删旧父行，挪动被拒。避开的办法：切走之前，在原来的分支上把那一行挪到另一个位置并推送，挪走再挪回来也行，只改名不行。`RESTRICT` 的那种切回来之后，本地可能没有旧父行、远端还在：已经有权限的，再把它删一次并推送。已经切不回来的，父行是你在本地新建的，用下面说的 `createBranch`；是别人建的，先推送没推送的改动，再换一个新库重新拉取。`0.0.31` 上外键是 `CASCADE` 的切得回来，但那一行已经从本地丢了。
- 已知限制：在 `main` 上改了一行、还没推送就分出子分支，又在子分支上删掉了它或它的父行。之后在 `main` 上推送、这次改动被拒，本地不退回，待推数是 0，拉取也不恢复；`0.0.31` 有时会退回。避开的办法：分出子分支之前先推送。已经遇到的，按本地的样子处理：
  - 一直显示被拒的值：把被拒的那个字段再改一次、再推送。仍然没有权限的，改成远端现在的值，这次推送照样报被拒，之后就与远端一致。
  - 子分支已经合并回 `main`，本地没有这一行、远端还在：用原来的 id 重建，再推送。
  - 被拒的是新建，这一行还留在本地：在 `main` 上再删一次、再推送。按区同步的表先别删，原因同上。
- 已知限制：新建因为没有权限被拒、别的分支又接着改过它，这一行就留在本地。之后别人删掉它所在的文件夹（外键是 `RESTRICT` 的），或者用了同一个唯一值，每次拉取都报错。先在子分支上把要留的内容抄到新建的一行里（按区同步的表不能这样抄，子分支上新建的行推不上去，先记到别处），再切到 `main`，把这一行挪走或改名，拉取就好。这之后子分支暂时切不过去，下一次推送会把这一行从所有分支删掉，抄的那份还在。不要在子分支上挪或改名，那样切不回 `main`；也不要删掉它，那样一直切不到子分支。
- 已知限制：被拒的行有三种退不回去，推送照样完成，那一行留在原处，显示的可能还是被拒的值，要等别人或你再改它：它在远端的父行，本地没有，包括别人刚建、你还没拉取的；它在远端的唯一值，本地被另一行占着；要从本地删掉它，下面却还挂着别的行（例如你已经看不到这个文件夹，给它改名就会被拒）。第一种，推送之前先拉取就不会遇到（`sync()` 就是先拉后推）；已经留下的，再拉再推没有用，要先拉取，再改一次被拒的那个字段、再推送，整行就对齐了。挪动被拒、又没有退回去时，先别删旧父行：子行在远端还挂在它下面，外键是 `CASCADE` 的会一起删掉。
- 已知限制：父分支上新建的行还没推送、子分支已经有行挂在它下面，而这次新建被拒。在子分支上推送，这几行都留在本地，切回 `main` 也还看得到被拒的那一行；别的设备拉取这条子分支时报外键错误，合并回 `main` 之后，挂着的行再推送也被拒。在 `main` 上推送，被拒的行从本地删掉，之后切不到这条子分支，合并也报外键错误。避开的办法：子分支自己挂上去的行，先在子分支上挪到别的父行下面，再推送。
- 已知限制：在子分支上往一个父行下面放了一行，`main` 上却把这个父行删掉、先推送了，子分支再推送：推送成功，别的设备拉取这条子分支却每次都报外键错误。子分支和 `main` 上各新建一行、用了同一个唯一值，也是这样，报的是唯一冲突。在子分支上把那一行挪走或删掉，撞名的改名或删掉，再推送，别的设备就拉得下来。`0.0.31` 也一样，只有子分支先改、`main` 后改却先推送的不报错：那时子分支的改动漏推了。
- 已知限制：在 `main` 上新建一行、还没推送就分出子分支，又在 `main` 上删掉它、推送：子分支上还看得到这一行，别的设备在子分支上却看不到，推送照样报成功，待推数是 0。子分支还要用的行，先别在 `main` 上删。`0.0.31` 也一样。
- 已知限制：在 `main` 上把旧行挪进新建的父行、还没推送就分出子分支，子分支又把它挪到别处，而新父行被拒：在 `main` 上推送之后，去一次子分支就切不回 `main`，每次都报外键错误。避开的办法：推送之前，在 `main` 上也把它挪出新父行；子分支不动它也没事。已经切不回来的，用 [`createBranch(名字, 变更 id)`](./branch.md) 从新父行出现之前另建一条分支，先切过去，再切回 `main`，把那一行再挪一次并推送。
- 已知限制：几个字段一起受 `checks` 约束（例如开始不晚于结束），父分支改了它们、被拒，子分支又改过其中一个：在子分支上推送，每次都报约束错误，本地的改动都留着。切回 `main` 推送就能结清，之后可能切不到那条子分支。
- 已知限制：删除被拒，它的唯一值却已经在子分支上给了新行，切不到那条子分支，每次都报唯一冲突，解锁后再删一次也没用。要用子分支上的内容：在 `main` 上给旧行改名，再把子分支合并回来。`0.0.31` 也一样。
- 已知限制：带 `normalized` 的唯一索引不分大小写，推送被拒时却只认得出一模一样的值。远端的名字与本地另一行只差大小写的，推送每次都报唯一冲突，本地的改动都留着。给那一行换个名字再推送。
- 已知限制：旧行的改名被拒，它的名字却已经给了新行，推送每次都以 `23505` 停下，本地的改动都留着。给新行换个名字再推送。接手旧名或互换名字的几行，自己又挪进了这次被拒的新父行时也一样，给其中一行换个没用过的名字。
- 已知限制：新建一行、放在别人已经删掉的父行下面，后来又挪到别处，同一次推送里还有唯一值换手、日志要分几段时，这一行以 `dependency` 被拒，它下面的新行也一起：远端没有写进去，本地也删掉了，被拒清单（`rejections`）里看得到，要重新建。那一行原来就在远端、是删掉后用原来的 id 重建的，不会没有，只是重建时写的值退回远端原来的。
- 已知限制：外键是 `SET_NULL`、`SET_DEFAULT`，唯一索引又把空值也算重复、或它的条件要看这一列时，把子行挪走或改名、再删掉旧父行，而旧父行外面已经有一行同名的，推送会以 `23505` 停下，本地的改动都留着，再推还是一样：远端先删旧父行，把子行的外键置空，就和外面那一行重名了。先用 `pushRepository(namespace, entity, { includeRelated: false })` 单独推子表，再 `push()`；同一张表自己引用自己的，就是单独推这张表。子表是另一张表、挪去的父行又还没推送过的，单独推子表会报被拒（本地不动），改成撤销这次删除，推送之后再删。
- 已知限制：远端写成了、响应却没收到的新建，本地不知道它已经在远端。接着在本地删掉它再推，新建与删除互相抵消，什么都不发，远端那一行会留下。
- 已知限制：顺序只看这一轮一起推的仓库。子表被单独关掉了同步，或用 `includeRelated: false` 只推父表时，看不到子表还没推的挪动，外键是 `CASCADE` 的，远端的子行会跟着旧父行删掉。
- 已知限制（Supabase 服务端脚本早于 0.1.0）：同一个库开着两个标签页、都在推送时，每个标签页各推各的。其中一个分成几次请求、推到一半停下，可能把另一个已经推好的几行退回中间的样子。这几行的回执已经齐了，不会再推，要重新改一次。[升级之后](../migration/supabase-server-change-log.md)服务端认得出已经推过的改动，不会写第二遍。
- 已知限制：同一张表里两条新行互相引用时，两条都以 `dependency` 被拒，本地都删掉。先各自新建、推送，再补上引用。
- 已知限制：同一行别人也挪过，不论本机有没有拉取到，本机又挪了它、并删掉它在远端所在的那个父行，外键是 `CASCADE` 的，这一行会跟着没有。推送看不出它在远端已经换了父行。
- 已知限制：挪动已经写进远端、响应却没收到，接着撤销这次挪动、又删掉目标父行，这一行同样会跟着没有。
- 已知限制：新建已经写进远端、响应却没收到，接着给它改名、用旧名字新建一行、再把它挪到新行下面，推送会以 `23505` 停下，本地的改动都留着。拉取一次再推送即可。
- 已知限制：两张表互相引用，或同一张表里父行和子行一起删掉、又都用原来的 id 重建，这一轮要推的又超过一批（`batchSize`，默认 1000）时，用上唯一值的新行可能连同它的父行排到前一批，让出的那一行落在后一批，推送以 `23505` 停下，不丢数据。这一次把 `batchSize` 调大再推送。
- 已知限制：子行的改动被拒、旧父行因此留下，而旧父行的名字已经给了新父行时，推送以 `23505` 停下，本地的改动都留着，再推还是一样。照报错说的先给新父行换个名字再推送。
- 已知限制：挪动子行被远端拒绝（例如没有修改权限），而它所在的父行又在另一个事务里随外层的父行一起删掉、用原来的 id 重建，外层父行的名字也给了新行时，外层父行仍会先删。外键是 `CASCADE` 的，远端把这个子行一起删掉。
- 已知限制：分几段推送，同一行前一段的改动被拒、后一段的被接受，紧接着读被拒的行时断网，而远端恰好在途中不再拒绝它，下一次推送会把前一段的改动又推上去，远端停在中间的样子。再改一次那一行就恢复。
- 已知限制：把一整个父行挪到别的父行下面，而那个父行已被别人删掉。先拉取、后推送时，拉取会把它连同下面的子行从本地级联删掉；推送被拒之后只补回被拒的这一行，下面没改过的子行仍在远端，本地却没有。不要因为它看起来是空的就删掉它，换一个新库重新拉取就能看到。先推送、后拉取没有这个问题。
- 已知限制（Supabase 服务端脚本早于 0.1.0）：按区同步的表，远端靠还在的那一行认出一条删除属于哪个区。行已经不在、本机又发来它的删除时，远端以 `23502` 拒绝整个请求（报错里有 `has no bucket`），这张表后面的改动都推不上去，本地的改动都留着。[升级之后](../migration/supabase-server-change-log.md)再推送一次就好，这条删除算推成功，也不写日志。会这样的有：
  - 本机要删的行已被别人删掉；
  - 自己删的，远端删成了、响应却没收到，例如推送时断网或关掉了页面；
  - 子行不许删、它的父行却删成了，收到响应之后、推送结束之前切了分支或断了网。
- 要删的行远端已经没有、推不上去，暂时又不能升级服务端的：推送刚失败，之后没有拉取过、没有刷新或重开，别的改动也没有推上去过的，撤销这次删除就能继续推；自己删的那种，撤销之后那一行只留在本地，随便改它一个字段再推送，就会从本地清掉，不要再删。其他时候撤销不起作用（返回成功，却什么都没变），请能写这张表的人在远端用原来的 id 补回那一行，再推送。
- 已知限制：按区同步的表，在子分支上改过或删过一行，`main` 上却把它删掉、先推送了，子分支再推送也以 `23502` 失败，这条子分支上这张表后面的改动都推不上去，`main` 不受影响。再改一次、在子分支上删掉它、合并回 `main` 都没用。切到 `main`，用原来的 id 重建那一行并推送，再切回子分支推送，就推得上去；之后可以在 `main` 上再删掉它。`0.0.31` 也一样，只有子分支先改、`main` 后改却先推送的不报错：那时子分支的改动漏推了。
- 已知限制：按区同步的表，在子分支上新建的行推不上去，每次都以 `23502` 失败，这条子分支上这张表的别的改动也推不上去。合并回 `main` 再推送，之后子分支也能继续推；不要这一行的，在子分支上删掉它再推送。在子分支上修改、删除 `main` 上推送过、还没删掉的行不受影响。`0.0.31` 也一样。
- 已知限制（Supabase 服务端脚本早于 0.1.0）：按区同步的表，推送之前用 `restoreEntity()` 或原来的 id 把刚删的行恢复回来：没推送过的行删掉又恢复，或者推送过的行删掉、恢复、再删，推送每次都以 `23502` 失败。前一种把那一行再删一次，后一种撤销最后那次删除，就能继续推；或者[升级服务端](../migration/supabase-server-change-log.md)，再推送一次就好。用撤销找回来的不受影响。
- 已知限制：远端是 PostgreSQL 18、外键是 `RESTRICT` 时，父行下面还有子行就删它（子行的删除被拒，或别人刚加了一行），整次推送会失败，之后每次都停在这里。PostgreSQL 18 报的是 `23001`，参考 SQL 只把 `23503` 算作逐行被拒。17 及以下不会。
- 已知限制：一次推送里没有一条被接受时，重做历史不清空。接着重做，按单条记录撤销过的那次改动可能不再推送；重做之后又撤销的，本地可能停在远端拒绝过的值上。再改一次那一行就恢复。
- 已知限制：用表达式唯一索引或排他约束的表，从变更里算不出一行占着什么值。这样的表只要有旧父行要最后才删，或有行删掉后用原来的 id 重建，就按写入的先后分段，请求会比需要的多。被拒的行要退回的值撞上这样的约束，或引用父行用的是多列外键、那个父行本地已经没有时，推送每次都报错，先改开占着值的那一行、或把父行补回来再推送。
- 已知限制（Supabase 服务端脚本早于 0.1.0）：删掉被引用的行、引用它的一侧随之置空（`onDelete: SET_NULL`）时，删除与置空的修改分两次请求推送，先删除、后修改。远端的外键动作在第一次请求里就把那一列置空了，可这次置空要等第二次请求才写进日志。两次请求之间，本地还没有那一行、又把它的新建与删除在同一轮里拉下来的客户端（例如从头拉取的新客户端）会撞上本地外键：这一轮拉取失败、什么都不落库，下一次拉取就恢复。[升级之后](../migration/supabase-server-change-log.md)置空和删除在第一次请求里一起写进日志，置空在前。

### 条件推送

`pushRepository(namespace, entity, { conditional: true })`（US-247）把「推前先拉一遍」并进写入：远端在本机游标之后没有别的客户端的改动才写，写完在同一个请求里带回推后对账要读的那一段（US-044），紧接着的 `pullRepository()` 读同一范围、同一游标时用它落库，不再请求。

- 远端有别的改动时一行不写，回执与水位不动，交回从游标读起的那一页。插件用它拉取落库，冲突解决器照常按编辑时刻裁决，再带条件推一次；连着两次撞上就照常推送（那时已经拉过）。
- 途中的拉取有失败就停下抛出，没经过裁决的改动不推。先拉下来的改动改写了本地数据时清空撤销历史。
- 前提：远端适配器的 `supportsMergeReconcile` 与 `supportsExpectedBackendId` 都为真、这个仓库走批读、本机快照已拉完、`includeRelated: false`。不满足时拉一次再照常推送，与不带条件的先拉后推相同。
- 分成多批时只有第一批带条件，每一批都带回读取，留给拉取的是最后一批之后的那一段。装得进一批的，也会在旧父行要等子行挪走之后才删时分成两次请求（见[推送顺序](#推送顺序)），第二次不带条件。
- 不带条件的推送与直接写表不参与条件。清空同一分区的服务端命令要参与，就先取同一把分区锁（见 [Supabase 适配器](../adapters/supabase.md#写入并读取rx_mutations_reconcile)）。

### 外键成环

两个实体互相持有外键时，依赖图里出现环，例如 shop 的 `User.idCard` ↔ `IdCard.owner`（见[双向一对一](../model-definition/relations.md#双向一对一)）。同步层找出环，在环上的可空外键处断开（US-038）：

- **断环**：环上的可空外键按（仓库，属性）排序，逐条加回，加回之后会成环的那条就是断环边。shop 夹具断在 `User.idCardId`。
- **推送**：环上的仓库在同一个相位里一起推。互相引用的行放进同一次 `mergeChanges`，不会拆到两次请求里；断环边上的外键先写空，再在同一个请求里补写。`batchSize` 装不下时按组切批，一组互相引用的行不拆开。
- **拉取**：一轮拉取里环上的行在一个本地事务里落库。一页在环中间截断时（例如 `limit` 很小），从被引用的仓库续拉，直到引用的行都拉到为止。`pullRepository` 拉环上的任一仓库时，整个环一起拉。续拉最多 16 页：被引用的行远端一直拉不到（例如被行级安全挡住、在别的分支上）时到此为止，这一轮如实以外键失败，不会把被引用仓库此后的整段历史拉进内存。
- **认出引用的是哪一行**：按关系外键，或引用了被引用实体 `id` 的复合外键（`foreignKeys` 的 `mappedProperties` 含 `id`），只由这样的复合外键成的环同样支持。复合外键引用的是别的唯一列时认不出被引用的行，推送并组与拉取补齐都看不到这条外键。
- **只影响环和下游**：环推不上、拉不下时，只有环上的仓库和依赖它们的下游失败，其他仓库照常推拉。

失败时报 `AiaoRxForeignKeyCycleError`（从 `@aiao/rx-plugin-sync` 导出），`reason` 说明原因：

| `reason`                  | 什么时候                                                                                                                | 怎么办                                                                                                                                                             |
| ------------------------- | ----------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `unbreakable`             | 环上没有可空外键，排不出写入顺序                                                                                        | 把一侧的外键改为可空。消息里给出环路                                                                                                                               |
| `remote-unsupported`      | 本批要先写空、再补写，远端适配器不支持（`supportsDeferredForeignKeys` 为 `false`）                                      | 升级远端。这一环不发请求、不动本地，待推的变更原样保留                                                                                                             |
| `pull-unsupported-member` | 环上有按条件同步（`SyncType.Filter`）或按授权分区同步的成员，或只存本地、同步关着（`AiaoRxSync.enabled = false`）的成员 | 前两种仓库逐仓、逐区拉取，凑不进一个本地事务；后两种的行不写进本地，续拉补进来也会撞外键。环上的成员改用整仓同步（`Full`）并开着同步。消息里写明是哪个成员、为什么 |

只有本批确实有指向同批行的非空外键时，推送才要求先写空、再补写；外键为空或指向远端已有的行时照常写，远端不支持也能推。远端适配器要显式声明 `supportsDeferredForeignKeys = true`，再从 `mergeChanges` 的第四个参数 `options.deferredForeignKeys` 里取出要先写空的外键。Supabase 适配器已经支持，服务端要先升级参考 SQL，见 [Supabase 外键成环的推送](../migration/supabase-fk-cycle-push.md)。

### 多对多的连接表

多对多的连接实体由 Aiao 生成，不在 `entities` 里，也不能被 `syncOverrides` 直接覆盖（按 `unregistered` 拒绝）。它的同步配置跟随两端（US-228）：两端里有一端只在本地或不同步（解析为 `local` / `none`），连接表就用那一端的配置；两端都同步时，连接表照旧按库级默认。访客把两端设成只存本地，连接表也只存本地，不会还按库级默认去推拉。两端是 `Filter` / `QueryCache` 的多对多不在支持范围内。

连接表依赖两端：推送时两端的新行先到远端，删除时连接行先删；拉取连接表时两端一并拉。关联行 id 由两端派生，两个客户端关联同一对只落成远端的一行，见[关联行的 id](../model-definition/relations.md#关联行的-id)。

### 冲突解决

当 pull 或 sync 过程中检测到本地未推送变更与远程变更命中同一实体时，系统会先进入冲突检测，再默认使用 **Last Write Wins (LWW)** 策略：

- 比较两侧的编辑时刻（变更的 `createdAt`），较晚的修改获胜。本地一侧取该实体最后一条未推送的变更；远端一侧取推送方写入时的编辑时刻，Supabase 适配器把它存进 `rx_change.createdAt`，推送时刻另存在 `updatedAt`，所以离线很久才推送的一方不会凭推送时刻压过别人更晚的编辑
- 编辑时刻相等时按两侧 `clientId` 的字典序决胜，各端独立裁决也会收敛到同一个结果
- 两侧时刻来自不同设备的时钟：时钟偏快的设备在冲突中占优，这是 LWW 本身的限制。Supabase 服务端脚本 0.1.0 起，晚于服务器当前时间的编辑时刻记成当前时间，推上去之后不再占优

当前运行时会自动执行两种结果：

- `KEEP_LOCAL`：跳过远程 patch，保留本地待推送变更
- `KEEP_REMOTE`：应用远程 patch，并将本地冲突变更标记为已被远端覆盖

如果自定义 resolver 返回 `MERGE` 或 `DEFER`，运行时会抛出错误并发出冲突待处理事件，避免在没有持久化冲突状态的情况下静默丢失远端变更。

```ts
import { LWWConflictResolver, type Conflict, type ConflictResolution, type ConflictResolver } from '@aiao/rx';

// 设置类数据以远端为准，其余照常按 LWW
class SettingsFollowRemote implements ConflictResolver {
  readonly #lww = new LWWConflictResolver();

  async resolve(conflict: Conflict): Promise<ConflictResolution> {
    if (conflict.entityKey.startsWith('public:Settings:')) return { type: 'KEEP_REMOTE' };
    return this.#lww.resolve(conflict);
  }
}

const result = await rx.syncManager.syncRepository('public', 'Todo', {
  pull: {
    conflictResolver: new SettingsFollowRemote()
  }
});
```

### 远端重置

拉取游标是远端变更日志的自增 id，只在同一个远端库里有效。远端重建、或变更日志被清空并重新计数之后，旧游标会越过新库的全部 id。
为此远端适配器提供一个身份值（`backendId()`），同步插件把它和游标存在同一条 `AiaoRxSync` 记录里，每次与远端交换数据之前先比对：

- 对不上时，`pull` / `push` / `sync`、各个按仓库的入口、`bulkSync`、`syncBranches` 与待拉计数一律抛 `RemoteBackendMismatchError`，
  同一个错误写进 `rx.syncState` 的 `lastError`，本地数据不动；
- 同步途中被重建也会停下：拉回的每一轮、推送的回执在落库之前再比对一次，对不上就停，游标与推送水位都不推进，
  已经发到新库的那一批下次照原水位重推。前面已经落库的轮次照常算进度，这时抛的是 `AiaoRxPartialSyncError`，
  `cause` 才是 `RemoteBackendMismatchError`；
- 远端能在请求里核对时（Supabase 协商出批读与写入核对），`pullRepository()`、不带仓库过滤的 `pull()` 与
  `pushRepository()` 进门不单独问远端：本地同步记录都绑在同一个身份上，就以它为预期，第一次远端往返（批读、推送）
  在请求里比对，推送对不上时远端整批回滚、一行未写。第一次往返不是它们时，往返之前补问；本地还没有绑定、或绑在不同身份上时，
  照旧进门就问。一次远端往返都没有的入口（没有待推变更的推送）不问远端身份；
- 切到只有元数据的远端分支时，物化把远端身份和截止 id 一起冻结，续拉之前、每一页之后都比对。对不上时切换以
  `BranchNotMaterializedError`（`reason` 为 `source_failed`，`cause` 为 `RemoteBackendMismatchError`）失败，改绑之后重试会按新远端重新冻结；
- 不会自动改绑：远端地址被改到另一个项目时报的也是这个错。确认新远端就是要同步的那一个之后，应用调
  `rx.syncManager.rebindRemoteBackend()`，所有不属于新远端的拉取游标被清空，下一次拉取从头全量拉；推送水位不动，
  已经推到旧远端的本地变更不会重推。

```ts
import { AiaoRxPartialSyncError } from '@aiao/rx';
import { RemoteBackendMismatchError } from '@aiao/rx-plugin-sync';

try {
  await rx.syncManager.sync();
} catch (error) {
  const cause = error instanceof AiaoRxPartialSyncError ? error.cause : error;
  if (!(cause instanceof RemoteBackendMismatchError)) throw error;
  if (await confirm('远端已重建，改为从新远端重新拉取？')) {
    await rx.syncManager.rebindRemoteBackend();
    await rx.syncManager.pull({ fetchAll: true });
  }
}
```

Supabase 的服务端配置见[远端身份迁移说明](../migration/supabase-remote-backend.md)，已有部署照[升级 Supabase 服务端](../migration/supabase-server-change-log.md)执行一条命令。

### 监听同步事件

```ts
import { SYNC_COMPLETE_EVENT, SYNC_ERROR_EVENT } from '@aiao/rx';

// 监听同步完成
rx.addEventListener(SYNC_COMPLETE_EVENT, event => {
  console.log(`${event.direction} 同步完成:`, event.result);
});

// 监听同步错误
rx.addEventListener(SYNC_ERROR_EVENT, event => {
  console.error(`${event.direction} 同步失败:`, event.error);
});

// 监听冲突检测
rx.addEventListener('CONFLICT_DETECTED', event => {
  console.log('自动解决冲突数:', event.resolved, '待处理冲突数:', event.deferred);
});
```

## Filter 同步快速入门

`SyncType.Filter` 适用于需要条件过滤同步的场景，例如只同步最近 30 天的数据。

### Filter 基本配置

```ts
import { Entity, EntityBase, PropertyType, SyncType } from '@aiao/rx';
import { subDays } from 'date-fns';

@Entity({
  name: 'Todo',
  properties: [
    { name: 'title', type: PropertyType.string, required: true },
    { name: 'completed', type: PropertyType.boolean, default: false },
    { name: 'updatedAt', type: PropertyType.date }
  ],
  sync: {
    type: SyncType.Filter,
    local: { adapter: 'wa-sqlite' },
    remote: {
      adapter: 'supabase',
      // 动态过滤：只同步最近 30 天的数据
      filter: () => ({
        combinator: 'and',
        rules: [{ field: 'updatedAt', operator: '>=', value: subDays(new Date(), 30) }]
      })
    }
  }
})
export class Todo extends EntityBase {}
```

:::info filter 函数
`filter` 是一个返回 `RuleGroup` 的函数，**每次 pull 时都会重新执行**。这意味着：

- 滚动时间窗口会自动更新（如 "最近30天" 会随时间推移）
- 可以基于运行时状态动态调整过滤条件
  :::

### Filter 执行同步

```ts
const sync = rx.syncManager;

// 拉取：只获取满足 filter 条件的远程数据
await sync.syncRepository('public', 'Todo', { direction: 'pull' });

// 推送：本地变更无限制推送
await sync.syncRepository('public', 'Todo', { direction: 'push' });

// 双向同步（拉取受限，推送不受限）
await sync.syncRepository('public', 'Todo');
```

### 清理过期数据

当使用滚动时间窗口时，本地可能存在不再满足 filter 条件的"过期"数据。使用 `cleanupExpired` 清理：

```ts
const sync = rx.syncManager;

// 删除不再满足 filter 条件的本地数据
const result = await sync.cleanupExpired('public', 'Todo');
console.log(`清理了 ${result.removed} 条过期记录`);

// 预览模式：仅返回将被删除的数据，不实际执行删除
const preview = await sync.cleanupExpired('public', 'Todo', { dryRun: true });
console.log(`将清理 ${preview.removed} 条记录:`, preview.removedIds);
```

服务器上删掉的记录，设备手里还有的会跟着删掉，不管它删的时候符不符合条件。Supabase 的服务端脚本要 0.1.0 起；更早的只通知删的时候还符合条件的。

记录离开条件之后，别人再改它，设备不会知道，手里一直是旧的样子：

- 它改了名、换了上级，原来的名字又给了别的记录，或者原来的上级删掉了：拉取会一直失败。
- 用户在这台设备上把它改回符合条件：别人改过的列还是旧的，要等那一列下次被改才更新。

每次拉取之前调用 `cleanupExpired`，这两种都会少很多。还没推送的记录不会被清掉。

离线了一阵的设备和新设备，仍可能碰上第一种：这几步一次拉到，离开条件的那条来不及清掉。`cleanupExpired` 清掉 0 条、拉取还是失败的，把这张表不带条件拉一次，再清理，之后照常同步：

```ts
// 空条件：这张表里读得到的记录全部下载一次
await sync.pullRepository('public', 'Todo', {
  filter: { combinator: 'and', rules: [] },
  fetchAll: true,
  includeRelated: false
});
await sync.cleanupExpired('public', 'Todo');
```

上级那张表也按条件同步的，先上级、后下级各这样拉一次，再先清下级、后清上级。0.0.31 及更早的客户端还拉不动的，给这次拉取加上 `limit: 1` 再试。

### 复杂过滤条件

```ts
// 多条件组合：最近 30 天 且 未归档
sync: {
  type: SyncType.Filter,
  local: { adapter: 'wa-sqlite' },
  remote: {
    adapter: 'supabase',
    filter: () => ({
      combinator: 'and',
      rules: [
        { field: 'updatedAt', operator: '>=', value: subDays(new Date(), 30) },
        { field: 'archived', operator: '=', value: false }
      ]
    })
  }
}
```

### Filter vs Full 对比

| 特性     | Full 同步            | Filter 同步            |
| -------- | -------------------- | ---------------------- |
| 拉取范围 | 全量数据             | 仅满足条件             |
| 推送范围 | 全量数据             | 全量数据（不受限）     |
| 本地存储 | 完整数据集           | 数据子集               |
| 使用场景 | 小数据集，需完整离线 | 大数据集，只需最近数据 |

## QueryCache 快速入门

`SyncType.QueryCache` 适用于**数据量远超本地能装下的范围**、又希望重复查询能命中本地的场景。
它与 Full / Filter 的根本区别是：**远端是唯一事实源，本地只是缓存**。

### QueryCache 基本配置

```ts
import { AiaoRx, SyncType } from '@aiao/rx';

const rx = new AiaoRx({
  dbName: 'catalog',
  entities: [Product],
  sync: {
    type: SyncType.QueryCache,
    local: { adapter: 'wa-sqlite' },
    remote: { adapter: 'supabase' }
  }
});

const repo = rx.entityManager.getRepository(Product);

// 与其他策略完全相同的调用面：Promise / 实体实例 / limit / offset / orderBy
const rows = await repo.find({
  where: { combinator: 'and', rules: [{ field: 'categoryId', operator: '=', value: 'c-1' }] },
  limit: 20,
  offset: 0
});
```

### 一次 find 发生了什么

1. `fetchMetadata(where)` 从远端取该查询命中的全部 `{ id, updatedAt }`；
2. 同时读本地对该 `where` 的投影，得到本地已有的行；
3. 两侧比对，分成四类：**缺失**（本地没有）、**过时**（本地 `updatedAt` 更旧）、**新鲜**、**孤儿**（本地有、远端已无）；
4. 孤儿从本地删除，缺失 + 过时经 `findByIds` 拉回并写入本地；
5. 从本地行仓储按完整查询选项读出结果，`limit` / `offset` / `orderBy` 下推成 SQL。

### 与其他策略的行为差异

| 行为           | Full / Filter                    | QueryCache                                                                                                                  |
| :------------- | :------------------------------- | :-------------------------------------------------------------------------------------------------------------------------- |
| 事实源         | 本地（可离线写）                 | 远端（离线时本地可写，联网后重放）                                                                                          |
| 写路径         | 写本地，随同步推送               | 先写远端，成功后才更新本地缓存；远端返回业务错误（401、校验等）则本地不动；网络不可达时落本地并排队，联网后按 REST 动词重放 |
| 本地 changelog | 记录（支持 undo/redo、冲突解决） | 远端可达时**不记录**；离线排队走独立的出站队列（复用 `rx_change`，由 `@aiao/rx-plugin-sync` 重放）                          |
| 远端删除       | 经变更流下发                     | 同步时按孤儿从本地清除                                                                                                      |
| 本地数据完整性 | 完整数据集 / 子集                | 仅「查过的 `where`」的并集                                                                                                  |

:::warning 同步粒度是 `where`，不是 `limit`
`fetchMetadata` 的粒度就是整个 `where`：`limit: 20` 不会让同步只处理 20 条。
用 `where` 收窄结果集；靠 `limit` 收窄会造成拉取放大。放大程度可用 `onSyncStats` 观测。
:::

### 同步记忆（`syncStaleTime`）

同步的粒度既然是整个 `where`，翻页就只改 `limit` / `offset` —— 同一个 `where` 的第二页
不该再向远端校验一次。`sync.local.syncStaleTime`（毫秒，默认 `1000`）就是这段「刚同步过」的记忆窗口：
窗口内对同一 `where` 的重复读直接读本地投影，一次翻页交互只发生一次同步。

```ts
sync: {
  type: SyncType.QueryCache,
  local: { adapter: 'wa-sqlite', syncStaleTime: 5000 },
  remote: { adapter: 'supabase' }
}
```

窗口只**推迟**重新校验，不取消它：到期、本实体发生写、适配器重连，三者任一都会立即让记忆失效。
配 `0` 表示完全关闭记忆，回到「每次读都向远端校验」。

### 缓存优先与离线降级

```ts
const rows = await repo.find({
  where,
  // 先把本地缓存交出来，远端校验在后台跑完并落本地（stale-while-revalidate）
  localCacheFirst: true,
  // 网络故障时降级读本地缓存；本地也没有则抛 NetworkOfflineError
  offlineFallback: true,
  onSyncStats: stats => {
    // remoteCount 是 where 命中的远端总数，据此判断拉取是否放大
    console.log(stats.remoteCount, stats.pulledCount, stats.durationMs);
  }
});
```

`localCacheFirst` 也可以在 `sync.local.localCacheFirst` 里配成默认值，调用级传入的值优先。

`offlineFallback` **只吞网络故障**（连接失败、DNS、超时）。业务错误——401、唯一键冲突、
字段校验失败等带 HTTP 状态码的响应——原样上抛，不会被静默换成一份陈旧缓存。

### 适配器能力要求

两侧适配器需实现 QueryCache 的必需方法：本地 `getMetadataByIds` / `upsertMany` / `deleteByIds`，
远端 `fetchMetadata` / `findByIds`。继承适配器基类时它们是 `abstract`，编译期即有保证；
自定义适配器对象缺任一项时，构造仓储即抛 `AiaoRxQueryCacheCapabilityError` 并列出缺失的方法名。

### 远端行的列契约

**`findByIds` 返回的每一行，必须带齐本地表的全部非空列，并给出非空值** —— 包括 `EntityBase`
声明的 `createdAt` / `updatedAt`。这条约束对所有 QueryCache 远端成立（HTTP、Supabase、自研服务），
因为它来自**落地路径**而不是某个协议。

「带齐」判的是**值**而不只是键：`{ createdAt: null }` 与整个不写 `createdAt` 一样会被拒。
远端那一列可空、或 join 落空时，`select('*')` 返回的正是前一种形状。两者最终都撞同一条
`NOT NULL`——`null` 原样绑进参数，`undefined` 则让 INSERT 干脆不提这一列——因此契约一视同仁，
只是在消息里分成两栏：「没带这一列」要让远端把列发出来，「带了键但值为空」要查远端为什么给 `null`。

原因是 `upsertMany` 是绕开仓储的裸 SQL 写：

```ts
// 实体上写了默认值 —— 但它是**仓储层**的东西
{ name: 'createdAt', type: PropertyType.date, default: () => new Date() }
```

函数形式的 `default` 一个字都不会进 `CREATE TABLE`，本地表上 `createdAt` 就是 `NOT NULL`。
QueryCache 的拉取落地不经过仓储，于是远端不带这一列 → INSERT 不含该列 → 被数据库拒绝。

哪些列可以省略，**两个本地后端共同成立**的部分：

- 可空列（`nullable: true`）；
- 写了**字面量** `default` 的列——它进了 DDL 的 `DEFAULT` 子句。**`binary` 除外**：
  建表时明确跳过这一类的默认值，列上仍是光秃秃的 `NOT NULL`；
- `integer` 主键（sqlite 的 `AUTOINCREMENT` / PostgreSQL 的 `serial` 都能自己生成）。

关系的外键列（`ONE_TO_ONE` / `MANY_TO_ONE`）也是本地表上的物理列，同样要带，但豁免口径与
普通列**不一样**：可空才可省；字面量 `default` **只对 `MANY_TO_ONE` 生效**——DDL 的
`DEFAULT` 子句嵌在 `kind === MANY_TO_ONE` 分支里，一对一列建出来只有 `NOT NULL`，
跟着放行等于让「过了校验的行」在 INSERT 时被数据库拒掉。

#### 两处按后端不同

判据算的是「**本地后端的建表 DDL** 会把哪些列建成 NOT NULL 且拿不到默认值」，
而两个后端的建表规则在两处结论不同：

| 情形                                                              | SQLite family（wa-sqlite / sqlite-wasm / sqliteai / desktop） | PGlite                                               |
| ----------------------------------------------------------------- | ------------------------------------------------------------- | ---------------------------------------------------- |
| `uuid`（以及 `string` / `bigint`）主键                            | **可省**：建表发 `DEFAULT (lower(hex(randomblob(16))))`       | **必带**：建表只发 `"id" uuid PRIMARY KEY`，无默认值 |
| 关系列 `onDelete` / `onUpdate` 为 `SET NULL` 且 `nullable: false` | **可省**：DDL 把这种列降级为可空，不发 `NOT NULL`             | **必带**：DDL 只看 `nullable`，照发 `NOT NULL`       |

第一行是**两边 DDL 本来就不同**：SQLite 给非 integer 主键塞得进一个随机默认值，PostgreSQL 这一侧
没有等价写法。**给 PGlite 用的远端必须自带主键值**；想写一份两个后端通吃的远端实现，按 PGlite
这一列来（它是两者中更严的那一侧）。

第二行不一样——它是 **PGlite 建表的一个已知缺陷，不是设计上的后端差异**。同一张表上
`NOT NULL` 与 `ON DELETE SET NULL` 自相矛盾：父行被删时 PostgreSQL 要把这一列置空，而列上的
`NOT NULL` 又不许，删父行必然失败。SQLite 侧把这种列降级为可空正是为了避开它。契约的职责是
**如实反映本后端当前的 DDL**，不是替它纠偏，所以这一列今天照发 `NOT NULL`、契约也就照要——
但这一格会随 PGlite 建表修好而变成「可省」，届时向宽松方向收敛，不会弄红既有的远端实现。

#### 键名的三种写法

其余一律必须自带。校验与落地路径**共用同一张写法表**（各包的
`queryCacheForeignKeyColumns`），因此「校验放行的写法」与「落地认得的写法」一字不差：

- **属性名 / 关系名**：`nickName`、`owner`；
- **物理列名**：`nick_name`、`owner_id`（远端走 `select('*')` 时返回的就是这一种）；
- 关系列另加**外键别名**：`ownerId`。

三种写法对同一个外键列完全等价，落地时一律翻译成物理列名 `owner_id`。

:::warning 同一列只能用一种写法
一行里给同一个列写两种（`ownerId` 与 `owner_id`，或 `nickName` 与 `nick_name`）会被
**两个后端一致拒绝**，不会静默取一个：两个值不同时，落地哪一个取决于键的枚举顺序，
且没有任何信号 —— SQLite 对重复列名根本不报错，它留第一个、丢第二个，库里于是多出一个
「写入成功」的错值。远端一行里每个列只发一次。
:::

#### 批内列集一致：只有 SQLite family 要求

SQLite family 侧同一批里的行还必须**列集一致**。批内异构（第 1 行带 `tag`、第 2 行不带）会被
拒绝：它按批生成一条 INSERT，缺键的行会被绑成 `NULL`，把可空列**静默清空**。
PGlite 侧**不作此要求**——它按列集把批分组，每组一条 INSERT，缺的键根本不会出现在列清单里。

不满足时，**两个后端都**在落地**之前**抛 `AiaoRxQueryCacheRowContractError`（各包一个同名类，
`name` 与消息骨架逐字一致），点名实体、缺失列与成因，且这一批**一行都不会写入**，
连事务都不会开。

:::warning 缺列不会就地补默认值
补一个 `new Date()` 出来的是**本机拉取的时刻**，不是记录创建的时刻：两台设备拉同一行会得到
不同的 `createdAt`，而这个差异要到跨设备对比时才暴露。缺列是后端或协议实现的问题，
在这里补齐等于把它伪装成成功。
:::

## 每个身份一个本地库

同一个本地库换了登录身份，上一个身份同步下来的行仍留在库里：新账号离线打开就读得到，上一个账号留下的待推变更也会被新账号的会话推出去。
`AiaoRxOptions.identity` 让库记住它属于谁，身份对不上就拒绝打开、也不与远端交换数据。

```ts
import { getAiaoRxIdentityDatabaseName, RX_ANONYMOUS_SUBJECT, AiaoRx, SyncType } from '@aiao/rx';

// 先有会话，再创建 AiaoRx：库名要在创建时就定下来
const identity = {
  scope: 'https://project-a.supabase.co', // 后端标识：同一个用户在不同后端是不同的库
  subject: session?.user.id ?? RX_ANONYMOUS_SUBJECT // 登录用用户 id，未登录用 anon
};

const rx = new AiaoRx({
  dbName: getAiaoRxIdentityDatabaseName('todo', identity), // 同一个身份恒得同一个名字
  identity,
  entities: [Todo],
  sync: { type: SyncType.Full, local: { adapter: 'wa-sqlite' }, remote: { adapter: 'supabase' } }
});
```

声明了身份之后，有两处核对：

- **打开时**：库里记着它属于谁。新库在建库时记下身份；对不上就拒绝 `connect()` 并抛 `AiaoRxIdentityMismatchError`，库里一行数据都不动，查询拿不到任何行。离线同样生效。
- **与远端交换数据之前**：同步（`pull` / `push` / `sync`、各个按仓库的入口、分支同步、检查更新、QueryCache 离线写重放）与 QueryCache 的读写，每次碰远端之前都问远端适配器当前调用者是谁
  （`callerIdentity()`），对不上就停下、一个请求都不发，抛同一个错误并写进 `rx.syncState` 的 `lastError`；本地数据不动，待推变更留在原处，会话换回原来的身份之后照常推送。
  同一个用户刷新令牌不算变化。

身份不匹配只有一种处置：换到该身份自己的库（用 `getAiaoRxIdentityDatabaseName` 重新算库名，销毁旧实例再创建新实例）。
**不提供自动改绑**：把库改绑给另一个身份，等于把上一个身份的数据交给他。

```ts
import { AiaoRxIdentityMismatchError } from '@aiao/rx';

try {
  await rx.connect('wa-sqlite');
} catch (error) {
  if (!(error instanceof AiaoRxIdentityMismatchError)) throw error;
  // 应用拿着旧身份的库打开了新会话：销毁它，按当前会话的身份重新创建
}
```

要点：

- **只防误混，不是保密边界**：本地库不加密时，能读浏览器存储的人仍然读得到每个身份的库。[加密适配器](../adapters/encrypted.md)目前只适合不同步的本地库，与云同步叠加时换设备后解不开，所以开着同步时不要靠它保密。
- **不带 `identity` 时行为不变**，包括打开一个已经绑定了某个身份的库：不核对、不改绑。
- **本功能之前建的库没有绑定**：第一次带 `identity` 打开时就地绑给这个身份，之后别的身份打不开它。
  应用改用按身份命名的库之后，原先那个固定名字的库不会自动搬过去，是否搬、怎么搬由应用决定。
- **0.0.29 按身份建的库是另一个名字**：摘要的算法在 0.0.30 变了。库里的绑定自动改写，库名要应用自己找，见[身份摘要也变了](../migration/persisted-identifiers.md#按身份分开的本地库身份摘要也变了)。
- **库名长度**：名字是 `<基础名>-<16 位十六进制>`，比基础名多 17 个字节，后端看到的库名再多 `@0_1` 4 个字节。wa-sqlite 内置 VFS 的上限 49 字节（基础名 28 字节以内），sqlite-wasm idb / idb-memory VFS 46 字节（基础名 25 字节以内）。给 `getAiaoRxIdentityDatabaseName(base, identity, { maxBytes })` 传后端的上限（`WA_SQLITE_MAX_DATABASE_NAME_BYTES` / `SQLITE_WASM_IDB_MAX_DATABASE_NAME_BYTES`），超出时在算名字时就报错，写明上限与实际长度。
- **远端适配器要实现 `callerIdentity()`**：声明了身份却问到不支持的适配器会拒绝同步，不会当作通过。Supabase 适配器按当前会话令牌回答
  （已登录是用户 id，未登录是 `anon`）；自己写适配器时继承 `AiaoRxAdapterRemoteBase` 并覆盖它。
- **`scope` 与适配器报告的写法逐字一致**：核对是严格相等，不做归一化。Supabase 适配器报告的是项目 URL 的 origin（`new URL(url).origin`），
  `https://project-a.supabase.co/` 这样带尾斜杠、路径或大写的写法会被判成另一个身份，每次同步都报身份不匹配。
- **身份是会话的属性，不是授权**：它防的是本机数据误混。谁能读哪些行仍由服务端的 RLS 决定。
- **备份恢复按身份核对**：恢复归档时，库里绑定的是别的身份就在提交之前拒绝，目标保持空库；没有绑定的旧备份照常恢复，第一次连接时绑给目标的身份。见[备份与恢复的身份绑定](../adapters/backup.md#身份绑定)。

### 从此设备移除此账户数据

`removeAiaoRxIdentityData()` 移除一个身份在此设备上的全部库（主库、按空间或用途另开的库）。按身份的库名由应用管理，
每个库交一个**未连接**的实例进来（与本页开着的实例共用实体类时用 `cloneEntityClasses()` 建）：

```ts
import { removeAiaoRxIdentityData } from '@aiao/rx';

const databases = ['todo', 'notes'].map(base =>
  createDatabase(getAiaoRxIdentityDatabaseName(base, identity), identity)
);
let result = await removeAiaoRxIdentityData({ identity, databases });
if (result.status === 'pending' && (await confirmDiscard(result.databases))) {
  result = await removeAiaoRxIdentityData({ identity, databases, discardPending: true });
}
if (result.status === 'blocked') showBlocked(result.database); // 有标签页不肯放开，或被挂起没有应答
```

- **先核对、再释放、最后删**：实例没声明这个身份（别的身份的库）、还连着、本地适配器删不掉存储时，在删任何一个库之前抛错。
  有待推送内容（变更日志里还没推上去的记录，各分支都算；协议特有的状态用 `countPending` 补充）且没带 `discardPending` 时返回 `pending`，一个都不删。
- **各标签页先放开连接**：平台经广播请连着这些库的实例断开，等每个库都没有上下文开着（Web Locks 独占）才删；
  有实例不肯放开（`AiaoRxOptions.onStorageReleaseRequest` 返回 `false`，例如还有未保存的输入）或到时还开着，返回 `blocked` 并说明是哪个库，一个都不删。
- **平台不自动清理**：身份锁定、没有待推送内容都不触发移除；共享设备退出即清理由应用决定是否调用。
- **移除后可以在同一页直接重新连接**：应用自己指定了 `clientId` 的，先把 `rx.context.clientId` 改成一个没用过的值，
  原因见 [clientId 冲突](../adapters/supabase.md#clientid-冲突)。
- 单个库的存储用本地适配器的 `dropStorage()` / `canDropStorage()` 删，它们是受支持的移除入口。
  「此设备上的数据」页面还可以按库读占用（`storageUsage()`，没连着时也能读、不建库）、不建库判断库在不在与有没有数据（`inspectStorage()`）；
  方法缺席即后端不支持，不拿站点估算或「连接一次」顶替。

## 实例级覆盖（`syncOverrides`）

同一个实体类在不同的 `AiaoRx` 实例里可以走不同的策略。典型场景是前后端共享领域模块：
浏览器端按装饰器声明的 QueryCache 走 HTTP，Node 后端是权威库，同一个类只需要纯本地。

```ts
import { AiaoRx, SyncType } from '@aiao/rx';
import { Recipe } from '@modules/recipes-domain'; // 装饰器声明 QueryCache + http

const server = new AiaoRx({
  dbName: 'recipes-server',
  entities: [Recipe],
  sync: { type: SyncType.None, local: { adapter: 'pglite' } },
  syncOverrides: [{ entity: Recipe, sync: { type: SyncType.None, local: { adapter: 'pglite' } } }]
});
```

**优先级**：实例覆盖 > 实体装饰器 `sync` > 库级 `sync`。

**整体替换，不深合并**：覆盖条目的 `sync` 是该实体在本实例里的完整配置，装饰器上的
`remote`、适配器名与缓存选项（如 `syncStaleTime`）一个都不残留。

**只作用于本实例**：覆盖不改写实体类的元数据，也不冻结调用方传入的对象——构造时即拍快照，
之后改动传入的条目不影响运行中或重连后的实例。另一个实例注册同一个类，照旧按自己的配置走。

**生效配置只读**：被覆盖实体的 `repository.sync` 与 `rx.entitySync.resolve(Entity)` 返回的是
本实例冻结的快照，运行时给它赋值会抛 `TypeError`。要换策略就用新的 `syncOverrides` 重建实例，
不要在运行中改配置对象。

**不换适配器**：适配器只从库级 `sync` 注册。覆盖声明的每一侧都必须在库级注册同名适配器；
库级缺侧或名字不同的覆盖在构造期就被拒绝，不会留下永不发射的适配器流。

**生效配置决定校验**：覆盖声明的 `remote` 若未在库级注册，构造期即报 `invalid-sync`；
QueryCache 缺插件、适配器不支持该模式等 fail-fast 错误按覆盖后的生效配置触发；
覆盖成纯本地的实体既不需要远端适配器，也不进入出站重放与缓存刷新管道。

非法条目在建立实体绑定与任何数据库写入之前抛出 `AiaoRxSyncOverrideError`，按 `reason` 判别：

| `reason`        | 含义                                                                                                                                                                                               |
| :-------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `unregistered`  | 目标不在本实例的 `entities` 里（含自动生成的关系中间实体）                                                                                                                                         |
| `system-entity` | 目标是 Aiao 或插件注入的系统表                                                                                                                                                                     |
| `duplicate`     | 同一实体出现多条覆盖                                                                                                                                                                               |
| `invalid-entry` | `syncOverrides` 不是数组、数组里有空位（稀疏数组）、条目不是对象，或 `entity` 不是实体类                                                                                                           |
| `invalid-sync`  | `sync` 为 `null`、缺少或写错 `type`、适配器选项形状不对；Full / Filter / QueryCache 缺一侧，Filter 的 `remote.filter` 缺失或不是函数（返回值到拉取时才校验）；覆盖声明的一侧未在库级注册同名适配器 |

:::tip 插件作者
读取实体策略一律经 `rx.entitySync.resolve(Entity)` / `resolveType(Entity)`，不要直接读
`getEntityMetadata(Entity).sync`——后者是装饰器原值，看不到实例覆盖。
:::

## 关系查询与同步

**核心规则**：外键只能从本地指向任意位置，不能从远程指向本地

### 查询路由规则

查询引擎根据**查询条件涉及的表**和**表的存储位置**自动选择查询路径：

| 查询条件     | 主表位置 | 从表位置 | 查询路径 |
| ------------ | -------- | -------- | -------- |
| 仅主表属性   | 本地     | -        | 本地     |
| 仅主表属性   | 远程     | -        | 远程     |
| 仅主表属性   | 同步     | -        | 本地     |
| 包含从表属性 | 本地     | 本地     | 本地     |
| 包含从表属性 | 本地     | 远程     | 远程     |
| 包含从表属性 | 本地     | 同步     | 本地     |
| 包含从表属性 | 远程     | 本地     | ❌       |
| 包含从表属性 | 远程     | 远程     | 远程     |
| 包含从表属性 | 远程     | 同步     | 远程     |
| 包含从表属性 | 同步     | 本地     | 本地     |
| 包含从表属性 | 同步     | 远程     | 远程     |
| 包含从表属性 | 同步     | 同步     | 本地     |

**规则总结**：

1. **仅主表属性**：优先本地（同步表走本地）
2. **包含从表属性**：任一表在远程 → 远程查询
3. **远程主表 + 本地从表**：不可行（违反外键规则）

```ts
// 示例：Article(同步) 关联 Author(远程)

// 仅主表属性 → 本地查询
repository.find({ where: { title: 'Hello' } });

// 包含从表属性 → 远程查询
repository.find({
  where: { author: { name: 'Alice' } },
  relations: ['author']
});
```

---

### 主表：纯本地

#### 一对多（主表1 ← 从表N，外键在从表）

| 从表策略 | 可行性 | 原因                     |
| -------- | ------ | ------------------------ |
| 纯本地   | ✅     | 外键在本地，可引用本地   |
| 纯远程   | ❌     | 外键在远程，无法引用本地 |
| 全量同步 | ❌     | 外键在远程，无法引用本地 |
| 条件同步 | ❌     | 外键在远程，无法引用本地 |
| 按需缓存 | ❌     | 外键在远程，无法引用本地 |

**示例**：本地 `User` ← 远程 `Article` **不可行**（远程无法存储本地用户ID）

#### 多对一（从表N → 主表1，外键在从表）

当前实体是从表，主表策略：

| 主表策略 | 可行性 | 原因                   |
| -------- | ------ | ---------------------- |
| 纯本地   | ✅     | 外键在本地，可引用本地 |
| 纯远程   | ✅     | 外键在本地，可引用远程 |
| 全量同步 | ✅     | 外键在本地，可引用远程 |
| 条件同步 | ✅     | 外键在本地，可引用远程 |
| 按需缓存 | ✅     | 外键在本地，可引用远程 |

**示例**：本地 `Article` → 远程 `User` **可行**（本地可存储远程用户ID）

#### 一对一（外键在任一方）

| 从表策略 | 外键位置 | 可行性 | 原因                     |
| -------- | -------- | ------ | ------------------------ |
| 纯本地   | 任一方   | ✅     | 都在本地                 |
| 纯远程   | 本地     | ✅     | 外键在本地，可引用远程   |
| 纯远程   | 远程     | ❌     | 外键在远程，无法引用本地 |
| 全量同步 | 本地     | ✅     | 外键在本地，可引用远程   |
| 全量同步 | 远程     | ❌     | 外键在远程，无法引用本地 |
| 条件同步 | 本地     | ✅     | 外键在本地，可引用远程   |
| 条件同步 | 远程     | ❌     | 外键在远程，无法引用本地 |
| 按需缓存 | 本地     | ✅     | 外键在本地，可引用远程   |
| 按需缓存 | 远程     | ❌     | 外键在远程，无法引用本地 |

#### 多对多（中间表存储双方ID）

| 从表策略 | 中间表位置 | 可行性 | 原因                       |
| -------- | ---------- | ------ | -------------------------- |
| 纯本地   | 本地       | ✅     | 都在本地                   |
| 纯远程   | 本地       | ✅     | 中间表在本地，可引用双方   |
| 纯远程   | 远程       | ❌     | 中间表在远程，无法引用本地 |
| 全量同步 | 本地       | ✅     | 中间表在本地，可引用双方   |
| 全量同步 | 远程       | ❌     | 中间表在远程，无法引用本地 |
| 条件同步 | 本地       | ✅     | 中间表在本地，可引用双方   |
| 条件同步 | 远程       | ❌     | 中间表在远程，无法引用本地 |
| 按需缓存 | 本地       | ✅     | 中间表在本地，可引用双方   |
| 按需缓存 | 远程       | ❌     | 中间表在远程，无法引用本地 |

---

### 主表：纯远程

```ts
{ type: SyncType.None, remote: { adapter: 'supabase' } }
```

查询远程数据，无本地存储，无法建立本地关系。

---

### 主表：全量同步

```ts
{
  type: SyncType.Full,
  local: { adapter: 'wa-sqlite' },
  remote: { adapter: 'supabase' }
}
```

#### 一对多（主表1 ← 从表N，外键在从表）

| 从表策略 | 可行性 | 原因                       |
| -------- | ------ | -------------------------- |
| 纯本地   | ✅     | 外键在本地，可引用本地     |
| 纯远程   | ❌     | 外键在远程，无法引用本地   |
| 全量同步 | ✅     | 外键在本地，可引用同步数据 |
| 条件同步 | ✅     | 外键在本地，可引用同步数据 |
| 按需缓存 | ✅     | 外键在本地，可引用缓存数据 |

#### 多对一（从表N → 主表1，外键在从表）

当前实体是从表，主表策略：

| 从表策略 | 可行性 | 原因                       |
| -------- | ------ | -------------------------- |
| 纯本地   | ✅     | 外键在本地，可引用本地     |
| 纯远程   | ✅     | 外键在本地，可引用远程     |
| 全量同步 | ✅     | 外键在本地，可引用同步数据 |
| 条件同步 | ✅     | 外键在本地，可引用同步数据 |
| 按需缓存 | ✅     | 外键在本地，可引用缓存数据 |

#### 一对一（外键在任一方）

| 从表策略 | 外键位置 | 可行性 | 原因                       |
| -------- | -------- | ------ | -------------------------- |
| 纯本地   | 任一方   | ✅     | 都在本地                   |
| 纯远程   | 本地     | ✅     | 外键在本地，可引用远程     |
| 纯远程   | 远程     | ❌     | 外键在远程，无法引用本地   |
| 全量同步 | 任一方   | ✅     | 都已同步到本地             |
| 条件同步 | 本地     | ✅     | 外键在本地，可引用同步数据 |
| 条件同步 | 远程     | ❌     | 外键在远程，无法引用本地   |
| 按需缓存 | 本地     | ✅     | 外键在本地，可引用缓存数据 |
| 按需缓存 | 远程     | ❌     | 外键在远程，无法引用本地   |

#### 多对多（中间表存储双方ID）

| 从表策略 | 中间表位置 | 可行性 | 原因                         |
| -------- | ---------- | ------ | ---------------------------- |
| 纯本地   | 本地       | ✅     | 都在本地                     |
| 纯远程   | 本地       | ✅     | 中间表在本地，可引用双方     |
| 纯远程   | 远程       | ❌     | 中间表在远程，无法引用本地   |
| 全量同步 | 本地       | ✅     | 中间表在本地，可引用双方     |
| 全量同步 | 远程       | ✅     | 双方都已同步，可在远程关联   |
| 条件同步 | 本地       | ✅     | 中间表在本地，可引用双方     |
| 条件同步 | 远程       | ⚠️     | 需确保关联数据都已同步       |
| 按需缓存 | 本地       | ✅     | 中间表在本地，可引用双方     |
| 按需缓存 | 远程       | ❌     | 缓存不可预测，无法保证一致性 |

---

### 主表：条件同步

```ts
{
  type: SyncType.Filter,
  local: { adapter: 'wa-sqlite' },
  remote: {
    adapter: 'supabase',
    filter: () => ({
      combinator: 'and',
      rules: [{ field: 'updatedAt', operator: '>=', value: new Date(Date.now() - 30 * 86400000) }]
    })
  }
}
```

同"全量同步"，但需注意：

- 从表若也是条件同步，需确保过滤条件能保证数据完整性
- 中间表在远程时，需确保关联的双方都满足同步条件

---

### 主表：按需缓存

```ts
{
  type: SyncType.QueryCache,
  local: { adapter: 'wa-sqlite' },
  remote: { adapter: 'supabase' }
}
```

同"全量同步"，但限制更多：

- 不建议中间表在远程（缓存数据不稳定）
- 从表建议纯本地或也是按需缓存（确保关联数据可用）
