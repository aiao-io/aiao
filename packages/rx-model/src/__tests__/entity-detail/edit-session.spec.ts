/**
 * 编辑表单与共享实例之间的往来（US-105）：宿主数据用打开时的快照，只写用户改过的字段，离开时还原没落库的写入。
 *
 * @remarks
 * 实体是替身：`origin` 是已落库的值，`save` 依次给出每次保存的结局。真实实体与真实引擎由三端 `entity-detail.pglite.real.spec` 覆盖。
 */
import type { AiaoRx } from '@aiao/rx';
import { describe, expect, it, vi } from 'vitest';
import { EntityEditSession } from '../../entity-detail/edit-session.js';
import type { FormFieldConfig } from '../../entity-form/interfaces.js';

interface FakeStatus {
  origin: Record<string, unknown>;
  modified: boolean;
  readonly patch: Record<string, unknown>;
}

const STATUS = new WeakMap<object, FakeStatus>();

vi.mock('@aiao/rx', async importOriginal => ({
  ...(await importOriginal<typeof import('@aiao/rx')>()),
  getEntityStatus: (entity: object) => STATUS.get(entity)
}));

const FIELDS: FormFieldConfig[] = [
  { field: 'title', displayName: '标题', type: 'string' },
  { field: 'body', displayName: '正文', type: 'string' }
];

const DUPLICATE = new Error('重名');

/** 库里存着 `stored` 的记录；`local` 是打开表单之前别处还没保存的改动 */
const setup = (local: Record<string, unknown> = {}) => {
  const values: Record<string, unknown> = { id: 'n1', title: 'A', body: '原文', note: '备注' };
  const entity: Record<string, unknown> = { ...values, ...local };
  const status: FakeStatus = {
    origin: { ...values },
    modified: Object.keys(local).length > 0,
    get patch() {
      return Object.fromEntries(Object.entries(entity).filter(([key, value]) => status.origin[key] !== value));
    }
  };
  const save = vi.fn(async (): Promise<void> => {
    status.origin = { ...entity };
    status.modified = false;
  });
  // 实体的方法不是数据列，不随 `{ ...entity }` 展开
  Object.defineProperty(entity, 'save', { value: save });
  STATUS.set(entity, status);
  /** 同一条记录再开一张表单 */
  const open = (): EntityEditSession =>
    new EntityEditSession({ workingTreeCaptureHook: undefined } as unknown as AiaoRx, entity);
  /** 下一次保存停在途中，返回的函数让它落库或被拒 */
  const holdSave = (): ((failure?: Error) => void) => {
    let finish!: (failure?: Error) => void;
    const held = new Promise<Error | undefined>(resolve => (finish = resolve));
    save.mockImplementationOnce(async () => {
      const failure = await held;
      if (failure) throw failure;
      status.origin = { ...entity };
    });
    return finish;
  };
  return { entity, status, save, open, holdSave, session: open() };
};

describe('宿主数据用快照', () => {
  it('写进实例而没有落库的值不进宿主数据；后来增加的字段也取得到打开时的值', async () => {
    const { entity, save, session } = setup();
    expect(session.hostData(FIELDS)).toEqual({ title: 'A', body: '原文' });
    save.mockRejectedValueOnce(DUPLICATE);
    await session.save({ title: 'B', body: '原文' }, FIELDS);
    expect(entity['title']).toBe('B');
    entity['note'] = '别处改的';
    const fields: FormFieldConfig[] = [...FIELDS, { field: 'note', displayName: '备注', type: 'string' }];
    expect(session.hostData(fields)).toEqual({ title: 'A', body: '原文', note: '备注' });
  });

  it('由其他字段算出来的取值器同样停在打开时的值', async () => {
    const { entity, save, session } = setup();
    Object.defineProperty(entity, 'label', { get: () => `《${String(entity['title'])}》` });
    const fields: FormFieldConfig[] = [
      ...FIELDS,
      { field: 'label', displayName: '全名', type: 'string', readonly: true }
    ];
    expect(session.hostData(fields)['label']).toBe('《A》');
    save.mockRejectedValueOnce(DUPLICATE);
    await session.save({ title: 'B', body: '原文', label: '《A》' }, fields);
    expect(session.hostData(fields)['label']).toBe('《A》');
  });

  it('refresh 之后取实例上的新值', async () => {
    const { session } = setup();
    await expect(session.save({ title: 'B', body: '原文' }, FIELDS)).resolves.toEqual({ kind: 'saved' });
    expect(session.hostData(FIELDS)['title'], '保存期间的后续编辑还要用旧基线').toBe('A');
    session.refresh();
    expect(session.hostData(FIELDS)['title']).toBe('B');
  });
});

describe('只写用户改过的字段', () => {
  it('别处改了我没动的字段：首次保存与被拒后重试都不写回旧值', async () => {
    const { entity, save, session } = setup();
    entity['body'] = '别处改的';
    save.mockRejectedValueOnce(DUPLICATE);
    await expect(session.save({ title: 'B', body: '原文' }, FIELDS)).resolves.toMatchObject({ kind: 'rejected' });
    expect(entity['body']).toBe('别处改的');
    await session.save({ title: 'C', body: '原文' }, FIELDS);
    expect(entity).toMatchObject({ title: 'C', body: '别处改的' });
  });

  it('被拒之后把字段改回原值：把之前写进去的值改回来', async () => {
    const { entity, save, session } = setup();
    save.mockRejectedValueOnce(DUPLICATE);
    await session.save({ title: 'B', body: '原文' }, FIELDS);
    await session.save({ title: 'A', body: '改了正文' }, FIELDS);
    expect(entity).toMatchObject({ title: 'A', body: '改了正文' });
  });

  it('被拒之后把字段改回原值，期间别处已改成新值：没有净改动，不覆盖新值', async () => {
    const { entity, status, save, session } = setup();
    save.mockRejectedValueOnce(DUPLICATE);
    await session.save({ title: 'B', body: '原文' }, FIELDS);
    status.origin['title'] = '别人保存的';
    await session.save({ title: 'A', body: '改了正文' }, FIELDS);
    expect(entity).toMatchObject({ title: '别人保存的', body: '改了正文' });
  });

  it('冲突区选了保留当前值，表单里还是我的修改：没再改过就不写回去', async () => {
    const { entity, status, save, session } = setup();
    save.mockImplementationOnce(async () => {
      entity['title'] = '别人的值';
      status.origin = { ...entity };
    });
    await session.save({ title: '我的修改', body: '原文' }, FIELDS);
    await session.save({ title: '我的修改', body: '保存期间改的' }, FIELDS);
    expect(entity).toMatchObject({ title: '别人的值', body: '保存期间改的' });
  });

  it('落库之后取消、表单仍开着：宿主数据是已落库的值，下次保存不写回旧值', async () => {
    const { entity, session } = setup();
    await session.save({ title: 'B', body: '原文' }, FIELDS);
    session.cancel();
    expect(session.hostData(FIELDS)).toEqual({ title: 'B', body: '原文' });
    await session.save({ title: 'B', body: '改了正文' }, FIELDS);
    expect(entity).toMatchObject({ title: 'B', body: '改了正文' });
  });

  it('没有写入落库就取消：宿主数据仍是打开时的，别处的新值不混进来', async () => {
    const { entity, save, session } = setup();
    save.mockRejectedValueOnce(DUPLICATE);
    await session.save({ title: 'B', body: '原文' }, FIELDS);
    entity['body'] = '别处改的';
    session.cancel();
    expect(entity).toMatchObject({ title: 'A', body: '别处改的' });
    expect(session.hostData(FIELDS)).toEqual({ title: 'A', body: '原文' });
  });

  it('写入途中取消、随后落库：表单上的旧值不算用户的修改', async () => {
    const { entity, holdSave, session } = setup();
    const finish = holdSave();
    const writing = session.save({ title: 'B', body: '原文' }, FIELDS);
    session.cancel();
    expect(session.hostData(FIELDS)['title'], '没落库的值进了宿主数据').toBe('A');
    finish();
    await writing;
    await session.save({ title: 'A', body: '改了正文' }, FIELDS);
    expect(entity).toMatchObject({ title: 'B', body: '改了正文' });
  });

  it('保存期间继续编辑、又改回打开时的值：以刚落库的值为准，照样写入', async () => {
    const { entity, session } = setup();
    await session.save({ title: 'B', body: '原文' }, FIELDS);
    await session.save({ title: 'A', body: '原文' }, FIELDS);
    expect(entity['title']).toBe('A');
  });
});

describe('离开时还原没落库的写入', () => {
  const rejectedOnce = async (local?: Record<string, unknown>) => {
    const context = setup(local);
    context.save.mockRejectedValueOnce(DUPLICATE);
    await context.session.save({ title: 'B', body: '原文' }, FIELDS);
    return context;
  };

  it('实例回到已落库的值，不再算有改动', async () => {
    const { entity, status, session } = await rejectedOnce();
    status.modified = true;
    session.leave();
    expect(entity).toMatchObject({ title: 'A', body: '原文' });
    expect(status.modified).toBe(false);
  });

  it('期间库里的值变了：还原到新的落库值', async () => {
    const { entity, status, session } = await rejectedOnce();
    status.origin['title'] = '别人保存的';
    session.leave();
    expect(entity['title']).toBe('别人保存的');
  });

  it('不碰这张表单没写过的改动；打开前就有的未保存改动退回原样', async () => {
    const { entity, status, session } = await rejectedOnce({ title: '表格里改的', note: '别处的草稿' });
    status.modified = true;
    session.leave();
    expect(entity).toMatchObject({ title: '表格里改的', note: '别处的草稿' });
    expect(status.modified).toBe(true);
  });

  it('写进去之后又被别处改过的字段不还原', async () => {
    const { entity, session } = await rejectedOnce();
    entity['title'] = '别处后来改的';
    session.leave();
    expect(entity['title']).toBe('别处后来改的');
  });

  it('保存成功之后离开什么都不动', async () => {
    const { entity, session } = setup();
    await session.save({ title: 'B', body: '原文' }, FIELDS);
    session.leave();
    expect(entity['title']).toBe('B');
  });

  it.each([
    ['落库成功则保留', undefined, 'B'],
    ['被拒则还原', DUPLICATE, 'A']
  ] as const)('写入还没有结果时离开：等它结束，%s', async (_name, failure, expected) => {
    const { entity, holdSave, session } = setup();
    const finish = holdSave();
    const writing = session.save({ title: 'B', body: '原文' }, FIELDS);
    session.leave();
    expect(entity['title'], '写入途中把值抽走了').toBe('B');
    finish(failure);
    await writing;
    expect(entity['title']).toBe(expected);
  });
});

describe('同一条记录开着几张表单', () => {
  const EDITED = { title: 'B', body: '原文' };

  it.each([
    ['被拒之后', false],
    ['还没有结果时', true]
  ] as const)('写入%s又打开一张：新表单看到的是已落库的值', async (_name, pending) => {
    const { entity, save, open, holdSave, session } = setup();
    const finish = pending ? holdSave() : undefined;
    if (!pending) save.mockRejectedValueOnce(DUPLICATE);
    const writing = session.save(EDITED, FIELDS);
    if (pending) session.leave();
    else await writing;

    const reopened = open();
    expect(reopened.hostData(FIELDS)).toEqual({ title: 'A', body: '原文' });
    finish?.(DUPLICATE);
    await writing;
    session.leave();
    await reopened.save({ title: 'A', body: '改了正文' }, FIELDS);
    expect(entity).toMatchObject({ title: 'A', body: '改了正文' });
  });

  it.each([
    ['先写的先离开', [0, 1]],
    ['后写的先离开', [1, 0]]
  ] as const)('两张先后写同一字段都被拒，%s：实例回到已落库的值', async (_name, order) => {
    const { entity, status, save, open, session } = setup();
    const sessions = [session, open()];
    save.mockRejectedValueOnce(DUPLICATE).mockRejectedValueOnce(DUPLICATE);
    await sessions[0]!.save(EDITED, FIELDS);
    await sessions[1]!.save({ title: 'C', body: '原文' }, FIELDS);
    status.modified = true;
    for (const index of order) sessions[index]!.leave();
    expect(entity['title']).toBe('A');
    expect(status.modified).toBe(false);
  });

  it('两张写了同一个值：先写的离开不动后写的那次写入', async () => {
    const { entity, save, open, holdSave, session } = setup();
    save.mockRejectedValueOnce(DUPLICATE);
    await session.save(EDITED, FIELDS);
    const other = open();
    const finish = holdSave();
    const writing = other.save(EDITED, FIELDS);
    session.leave();
    expect(entity['title'], '写入途中把值抽走了').toBe('B');
    finish(DUPLICATE);
    await writing;
    other.leave();
    expect(entity['title']).toBe('A');
  });
});
