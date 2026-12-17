import { Window } from 'happy-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { entityPageNotes } from './entity-notes.js';
import type { TaskView } from './team-tasks.js';
import { useTranslation } from './translate.js';

beforeEach(() => {
  vi.stubGlobal('document', new Window().document);
});
afterEach(() => {
  useTranslation(undefined);
  vi.unstubAllGlobals();
});

const task = (restoring: boolean) => ({ restoring }) as TaskView;
describe('实体页上方的历史恢复说明（ADMIN-US-258）', () => {
  it('主干和普通分支都没有说明', () => {
    expect(entityPageNotes({ task: null })).toEqual([]);
    expect(entityPageNotes({ task: task(false) })).toEqual([]);
  });

  it('历史恢复分支显示提示并翻译文案', () => {
    useTranslation(text => `<${text}>`);
    const [notice] = entityPageNotes({ task: task(true) });
    expect(notice?.textContent).toContain('<collaboration.修改来自历史版本的恢复，推送后形成新的版本>');
  });
});
