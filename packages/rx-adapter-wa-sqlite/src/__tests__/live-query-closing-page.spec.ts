/**
 * @fileoverview 一个标签页保存完马上被关掉，别的标签页的活查询与工作树状态流也要跟上那一行。
 *
 * @remarks
 * 变更提交之后先攒批、再派事件，派出时才广播给同源的其他标签页；`save()` 不等这一步。标签页在这段空当里被关掉
 *（或刷新、崩溃），那一行已经在库里，却再也没有谁来通知别的标签页。
 */

import type { AiaoRx } from '@aiao/rx';
import { ConformanceNote } from '@aiao/rx-plugin-working-tree/testing';
import { afterEach, describe, expect, it } from 'vitest';

import { openDatabase, runInNewPage } from './working-tree-closing-page.js';

const opened: AiaoRx[] = [];
const pages: Window[] = [];
const cleanups: Array<() => void> = [];

afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) cleanup();
  for (const page of pages.splice(0)) page.close();
  for (const database of opened.splice(0)) await database.disconnectAll();
});

const freshDbName = (): string => `lq-closing-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

const open = async (dbName: string): Promise<AiaoRx> => {
  const database = await openDatabase(dbName);
  opened.push(database);
  return database;
};

/** 订阅全部 note 的标题；交回每次发出的结果，最后一项是此刻界面上看到的 */
const watchTitles = (database: AiaoRx): string[][] => {
  const emitted: string[][] = [];
  const subscription = database.entityManager
    .getRepository(ConformanceNote)
    .findAll({ where: { combinator: 'and', rules: [] } })
    .subscribe(notes => emitted.push(notes.map(note => note.title).sort()));
  cleanups.push(() => subscription.unsubscribe());
  return emitted;
};

describe('标签页保存完马上关掉', () => {
  it('那一行已经落库、通知还没派出：别的标签页的活查询照样看到它', async () => {
    const dbName = freshDbName();
    const staying = await open(dbName);
    const titles = watchTitles(staying);
    await expect.poll(() => titles.at(-1)).toEqual([]);

    const { page, report } = await runInNewPage({ kind: 'save', dbName, title: '关掉之前存的' }, pages);
    expect(report).toEqual({ reached: 'saved' });
    // 页面还开着、通知还没派出：留着的标签页此刻看不到它
    expect(titles.at(-1)).toEqual([]);

    page.close();
    await expect.poll(() => titles.at(-1), { timeout: 10_000 }).toEqual(['关掉之前存的']);
  });

  it('工作树的 status$ 也跟上，不用等下一次写入', async () => {
    const dbName = freshDbName();
    const staying = await open(dbName);
    await staying.workingTree.enable();
    const counts: number[] = [];
    const subscription = staying.workingTree.status$.subscribe(status => counts.push(status.entryCount));
    cleanups.push(() => subscription.unsubscribe());
    await expect.poll(() => counts).toEqual([0]);

    const { page, report } = await runInNewPage({ kind: 'save', dbName, title: '关掉之前存的' }, pages);
    expect(report).toEqual({ reached: 'saved' });
    expect(counts).toEqual([0]);

    page.close();
    await expect.poll(() => counts, { timeout: 10_000 }).toEqual([0, 1]);
  });
});
