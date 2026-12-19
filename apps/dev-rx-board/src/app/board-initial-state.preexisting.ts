import { AiaoRx, Entity, EntityBase, PropertyType, SyncType } from '@aiao/rx';
import { AiaoRxAdapterSqlite } from '@aiao/rx-adapter-sqlite-wasm';
import { ACTIVE_DB_KEY, Board, BoardLabel, Column, Task, TaskLabel } from '@aiao/rx-plugin-board';
import { seedReleaseBoardDataset } from '@aiao/rx-plugin-board/testing';
import { firstValueFrom } from 'rxjs';
import { BOARD_PLUGINS } from './board-plugins';

/** 已有非看板数据的那个库 */
const PREEXISTING_DB = 'rx-board-preexisting';

/** 装看板之前就写进库里的非看板记录 */
const NOTE_TITLES = ['既有笔记一', '既有笔记二', '既有笔记三'] as const;

/** 看板之外的业务实体：库先只按它建表 */
@Entity({ name: 'DevNote', properties: [{ name: 'title', type: PropertyType.string }] })
class DevNote extends EntityBase {
  declare title: string;
}

const openDatabase = async (entities: AiaoRx['config']['entities'], withBoard: boolean): Promise<AiaoRx> => {
  const db = new AiaoRx({
    dbName: PREEXISTING_DB,
    entities: [...entities],
    sync: { local: { adapter: 'sqlite-wasm' }, type: SyncType.None }
  });
  if (withBoard) for (const plugin of BOARD_PLUGINS) db.use(plugin);
  db.adapter(
    'sqlite-wasm',
    () => new AiaoRxAdapterSqlite(db, { vfs: 'idb', wasmUrl: `${document.baseURI}sqlite-wasm/wa-sqlite-async.wasm` })
  );
  await db.connect('sqlite-wasm');
  return db;
};

/** 读回库里的非看板记录标题（排好序），给验收读 */
const readNoteTitles = async (): Promise<string[]> => {
  const db = await openDatabase([DevNote], false);
  try {
    const notes = await firstValueFrom(
      db.entityManager.getRepository(DevNote).find({ where: { combinator: 'and', rules: [] } })
    );
    return notes.map(note => note.title).sort();
  } finally {
    await db.disconnectAll();
  }
};

/**
 * 开发者专用初态（US-540 AC#7）：首启时先建一个只有非看板实体的库并写入，关库；再以看板实体与插件重开同一个库、
 * 装载演示数据，设为活动库，外壳随后照常打开它。之后的启动不再重做。
 *
 * @remarks
 * 只在 `build-preexisting` 构建里出现，正式构建的同名模块什么都不做，「演示数据只装进新库」的用户约束不变。
 * 验收经 `globalThis.__boardPreexistingNotes()` 读回非看板记录。
 */
export const prepareBoardInitialState = async (): Promise<void> => {
  Reflect.set(globalThis, '__boardPreexistingNotes', readNoteTitles);
  if (localStorage.getItem(ACTIVE_DB_KEY) !== null) return;

  const plain = await openDatabase([DevNote], false);
  const notes = NOTE_TITLES.map(title => Object.assign(plain.entityManager.instantiate(DevNote), { title }));
  await plain.entityManager.saveMany(notes);
  await plain.disconnectAll();

  const board = await openDatabase([Board, Column, Task, BoardLabel, TaskLabel, DevNote], true);
  await seedReleaseBoardDataset(board);
  await board.disconnectAll();
  localStorage.setItem(ACTIVE_DB_KEY, PREEXISTING_DB);
};
