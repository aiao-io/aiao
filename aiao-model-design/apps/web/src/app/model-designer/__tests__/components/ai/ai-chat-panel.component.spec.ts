import { signal } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { describe, expect, it } from 'vitest';
import { AiChatPanelComponent } from '../../../components/ai/ai-chat-panel.component';
import type { ChatMessageItem } from '../../../components/ai/ai-chat.types';
import type { ChatSessionItem } from '../../../components/ai/ai-session-list.component';
import { MODEL_DESIGNER_TRANSLATIONS } from '../../../i18n/translations';
import { ZH_TRANSLATIONS } from '../../../i18n/zh';

const ai = ZH_TRANSLATIONS.ai;

const sessions: ChatSessionItem[] = [
  { id: 's1', name: '博客模型', lastUsedAt: '2026-12-14T08:00:00.000Z' },
  { id: 's2', name: '订单模型', lastUsedAt: '2026-12-13T08:00:00.000Z' }
];

const messages: ChatMessageItem[] = [
  { id: 'u1', role: 'user', content: '设计一个博客' },
  { id: 'a1', role: 'assistant', content: '好的', blocks: [{ kind: 'text', id: 'a1-0', text: '好的' }] }
];

const OUTPUTS = [
  'sendMessage',
  'abortGeneration',
  'retryRequest',
  'newChat',
  'selectSession',
  'deleteSession',
  'answerQuestion',
  'refreshAgent',
  'confirmMerge',
  'discardChanges',
  'dismissOutcome',
  'closePanel'
] as const;

function render(inputs: Record<string, unknown> = {}) {
  TestBed.configureTestingModule({
    imports: [AiChatPanelComponent],
    providers: [{ provide: MODEL_DESIGNER_TRANSLATIONS, useValue: signal(ZH_TRANSLATIONS) }]
  });
  const fixture = TestBed.createComponent(AiChatPanelComponent);
  for (const [key, value] of Object.entries({ sessions, ...inputs })) fixture.componentRef.setInput(key, value);
  fixture.detectChanges();
  document.body.append(fixture.nativeElement);
  const events: string[] = [];
  const view = fixture.componentInstance as unknown as Record<
    string,
    { subscribe(fn: (value: unknown) => void): void }
  >;
  for (const name of OUTPUTS) {
    view[name].subscribe(value => events.push(value === undefined ? name : `${name}:${JSON.stringify(value)}`));
  }
  const host = fixture.nativeElement as HTMLElement;
  return { fixture, host, events };
}

function button(host: HTMLElement, name: string): HTMLButtonElement {
  const found = [...host.querySelectorAll('button')].find(
    item => item.getAttribute('aria-label') === name || item.textContent?.trim() === name
  );
  if (!found) throw new Error(`没有找到按钮「${name}」`);
  return found;
}

function click(fixture: ComponentFixture<unknown>, target: HTMLElement) {
  target.click();
  fixture.detectChanges();
}

describe('AiChatPanelComponent', () => {
  it('没有活跃会话时直接是可输入的新对话，头部只有一层', () => {
    const { host } = render();
    expect(host.querySelectorAll('header')).toHaveLength(1);
    expect(host.querySelector('header h2')?.textContent?.trim()).toBe(ai.newChat);
    expect(host.querySelector('lib-ai-empty-state')).not.toBeNull();
    expect((host.querySelector('textarea') as HTMLTextAreaElement).disabled).toBe(false);
    expect(host.querySelector(`a[aria-label="${ai.account}"]`)?.getAttribute('href')).toBe('/login.html');
  });

  it('点建议填进输入框并聚焦，发送后发出消息', () => {
    const { fixture, host, events } = render({ entityCount: 0 });
    click(fixture, button(host, ai.suggestionBlog));
    const textarea = host.querySelector('textarea') as HTMLTextAreaElement;
    expect(textarea.value).toBe(ai.suggestionBlog);
    expect(document.activeElement).toBe(textarea);
    click(fixture, button(host, ai.send));
    expect(events).toEqual([`sendMessage:${JSON.stringify(ai.suggestionBlog)}`]);
  });

  it('对话记录在面板内切换：选会话后回到对话，返回按钮回到对话', () => {
    const { fixture, host, events } = render();
    click(fixture, button(host, ai.history));
    expect(host.querySelector('header h2')?.textContent?.trim()).toBe(ai.history);
    expect(host.querySelector('lib-ai-session-list')).not.toBeNull();
    expect(host.querySelector('textarea')).toBeNull();

    click(fixture, button(host, ai.backToChat));
    expect(host.querySelector('lib-ai-session-list')).toBeNull();

    click(fixture, button(host, ai.history));
    click(fixture, host.querySelector('[data-session="s2"] button') as HTMLButtonElement);
    expect(events).toEqual(['selectSession:"s2"']);
    expect(host.querySelector('lib-ai-session-list')).toBeNull();
  });

  it('新对话与关闭按钮', () => {
    const { fixture, host, events } = render({ activeSessionId: 's1', messages });
    expect(host.querySelector('header h2')?.textContent?.trim()).toBe('博客模型');
    click(fixture, button(host, ai.newChat));
    click(fixture, button(host, ai.closePanel));
    expect(events).toEqual(['newChat', 'closePanel']);
  });

  it('有消息时显示消息列表', () => {
    const { host } = render({ activeSessionId: 's1', messages });
    expect(host.querySelectorAll('lib-ai-message')).toHaveLength(2);
    expect(host.querySelector('lib-ai-empty-state')).toBeNull();
  });

  it('一轮失败时显示原因与重试，AI 分支存在时也显示', () => {
    const { fixture, host, events } = render({
      activeSessionId: 's1',
      messages,
      turnError: '模型服务超时',
      operationState: 'previewing',
      hasPendingChanges: true
    });
    const alert = host.querySelector('[role="alert"]') as HTMLElement;
    expect(alert.textContent).toContain(ai.turnFailed);
    expect(alert.textContent).toContain('模型服务超时');
    click(fixture, button(host, ai.retry));
    expect(events).toEqual(['retryRequest']);
  });

  it('生成中不显示重试；会话服务的错误同样显示', () => {
    const { host } = render({ turnError: '超时', operationState: 'generating', agentError: '磁盘已满' });
    expect(host.textContent).toContain('磁盘已满');
    expect([...host.querySelectorAll('button')].some(item => item.textContent?.trim() === ai.retry)).toBe(false);
  });

  it('AI 分支有写入时显示审阅条，生成中禁用合并', () => {
    const diff = { added: [{ type: 'entity', name: 'Post' }], modified: [], deleted: [] };
    const idle = render({ hasPendingChanges: true, branchDiff: diff, operationState: 'previewing' });
    click(idle.fixture, button(idle.host, ai.merge));
    click(idle.fixture, button(idle.host, ai.discard));
    expect(idle.events).toEqual(['confirmMerge', 'discardChanges']);
    TestBed.resetTestingModule();

    const busy = render({ hasPendingChanges: true, branchDiff: diff, operationState: 'generating' });
    expect(button(busy.host, ai.merge).disabled).toBe(true);
  });

  it('合并后提示结果，可以关掉', () => {
    const { fixture, host, events } = render({ reviewOutcome: { kind: 'merged', count: 7 } });
    expect(host.textContent).toContain('已把 7 项修改合并进模型');
    click(fixture, button(host, ai.dismiss));
    expect(events).toEqual(['dismissOutcome']);
  });

  it('生成中输入框可编辑，停止按钮发出停止', () => {
    const { fixture, host, events } = render({ activeSessionId: 's1', messages, operationState: 'generating' });
    expect((host.querySelector('textarea') as HTMLTextAreaElement).disabled).toBe(false);
    click(fixture, button(host, ai.stopGenerating));
    expect(events).toEqual(['abortGeneration']);
    expect(button(host, ai.stopping).disabled).toBe(true);
  });

  it('AI 入口不可用时空状态说明原因，输入框禁用并以原因作提示', () => {
    const { host } = render({ notice: 'signed-out' });
    const textarea = host.querySelector('textarea') as HTMLTextAreaElement;
    expect(textarea.disabled).toBe(true);
    expect(textarea.placeholder).toBe(ai.noticeSignedOutTitle);
    expect(host.querySelector('a[href="/login.html"]')).not.toBeNull();
  });

  it('旧会话只读：显示消息与说明，输入框禁用', () => {
    const { host } = render({ activeSessionId: 'legacy-1', messages, notice: 'read-only' });
    expect(host.querySelectorAll('lib-ai-message')).toHaveLength(2);
    expect(host.textContent).toContain(ai.noticeReadOnly);
    expect((host.querySelector('textarea') as HTMLTextAreaElement).disabled).toBe(true);
  });

  it('提问待回答时输入框提示直接输入回答', () => {
    const { host } = render({ activeSessionId: 's1', messages, awaitingAnswer: true });
    expect((host.querySelector('textarea') as HTMLTextAreaElement).placeholder).toBe(ai.answerPlaceholder);
  });

  it('输入框里的撤销、重做留给文字编辑，不冒泡到设计器的模型撤销', () => {
    const { host } = render();
    const seen: string[] = [];
    const listener = (event: KeyboardEvent) => seen.push(event.key);
    document.addEventListener('keydown', listener);
    const textarea = host.querySelector('textarea') as HTMLTextAreaElement;
    for (const init of [
      { key: 'z', metaKey: true },
      { key: 'z', ctrlKey: true, shiftKey: true },
      { key: 'y', ctrlKey: true },
      { key: 'j', metaKey: true }
    ]) {
      textarea.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, ...init }));
    }
    document.removeEventListener('keydown', listener);
    expect(seen).toEqual(['j']);
  });

  it('面板显示出来时聚焦输入框', () => {
    const { fixture, host } = render({ visible: false });
    const textarea = host.querySelector('textarea') as HTMLTextAreaElement;
    expect(document.activeElement).not.toBe(textarea);
    fixture.componentRef.setInput('visible', true);
    fixture.detectChanges();
    expect(document.activeElement).toBe(textarea);
  });
});
