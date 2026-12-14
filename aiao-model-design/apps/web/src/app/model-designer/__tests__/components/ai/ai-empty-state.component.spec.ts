import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { describe, expect, it } from 'vitest';
import { AiEmptyStateComponent } from '../../../components/ai/ai-empty-state.component';
import type { ChatSessionItem } from '../../../components/ai/ai-session-list.component';
import { MODEL_DESIGNER_TRANSLATIONS } from '../../../i18n/translations';
import { ZH_TRANSLATIONS } from '../../../i18n/zh';
import type { AgentNotice } from '../../../services/agent-conversation.service';

const ai = ZH_TRANSLATIONS.ai;

const sessions: ChatSessionItem[] = [1, 2, 3, 4].map(index => ({
  id: `s${index}`,
  name: `对话 ${index}`,
  lastUsedAt: `2026-12-1${index}T08:00:00.000Z`
}));

function render(options: {
  notice?: AgentNotice;
  noticeDetail?: string | null;
  entityCount?: number;
  sessions?: ChatSessionItem[];
}) {
  TestBed.configureTestingModule({
    imports: [AiEmptyStateComponent],
    providers: [{ provide: MODEL_DESIGNER_TRANSLATIONS, useValue: signal(ZH_TRANSLATIONS) }]
  });
  const fixture = TestBed.createComponent(AiEmptyStateComponent);
  fixture.componentRef.setInput('notice', options.notice ?? null);
  fixture.componentRef.setInput('noticeDetail', options.noticeDetail ?? null);
  fixture.componentRef.setInput('entityCount', options.entityCount ?? 0);
  fixture.componentRef.setInput('sessions', options.sessions ?? []);
  fixture.detectChanges();
  const host = fixture.nativeElement as HTMLElement;
  const events: string[] = [];
  const view = fixture.componentInstance;
  view.selectSuggestion.subscribe(value => events.push(`suggest:${value}`));
  view.selectSession.subscribe(value => events.push(`session:${value}`));
  view.showHistory.subscribe(() => events.push('history'));
  view.retry.subscribe(() => events.push('retry'));
  const buttons = () => [...host.querySelectorAll('button')];
  return { fixture, host, events, buttons };
}

describe('AiEmptyStateComponent', () => {
  it('空模型给建模示例，点建议发出建议文字', () => {
    const { host, events, buttons } = render({ entityCount: 0 });
    expect(host.textContent).toContain(ai.emptyTitle);
    const labels = buttons().map(button => button.textContent?.trim());
    expect(labels).toEqual([ai.suggestionBlog, ai.suggestionShop, ai.suggestionTasks]);
    buttons()[1].click();
    expect(events).toEqual([`suggest:${ai.suggestionShop}`]);
  });

  it('已有实体时给解释与检查类建议', () => {
    const { buttons } = render({ entityCount: 4 });
    expect(buttons().map(button => button.textContent?.trim())).toEqual([
      ai.suggestionExplain,
      ai.suggestionReview,
      ai.suggestionIndexes
    ]);
  });

  it('列出最近 3 条对话，点开对话或进入全部对话', () => {
    const { host, events } = render({ sessions });
    const recent = [...host.querySelectorAll('[data-recent-session]')] as HTMLButtonElement[];
    expect(recent.map(item => item.getAttribute('data-recent-session'))).toEqual(['s1', 's2', 's3']);
    recent[2].click();
    const all = [...host.querySelectorAll('button')].find(button => button.textContent?.includes(ai.allSessions));
    all?.click();
    expect(events).toEqual(['session:s3', 'history']);
  });

  it('连接中显示为进行中，不给建议', () => {
    const { host, buttons } = render({ notice: 'loading' });
    expect(host.querySelector('[role="status"]')?.textContent).toContain(ai.noticeLoading);
    expect(buttons()).toHaveLength(0);
  });

  it('未登录时说明原因并给出登录入口', () => {
    const { host, buttons } = render({ notice: 'signed-out', sessions });
    expect(host.textContent).toContain(ai.noticeSignedOutTitle);
    expect(host.textContent).toContain(ai.noticeSignedOutBody);
    expect(host.querySelector('a[href="/login.html"]')?.textContent).toContain(ai.signIn);
    expect(buttons()).toHaveLength(0);
  });

  it('不可用时给出网关原因与重试', () => {
    const { host, events, buttons } = render({ notice: 'unavailable', noticeDetail: 'Worker 配置了开发环境密钥' });
    expect(host.textContent).toContain(ai.noticeUnavailableTitle);
    expect(host.textContent).toContain('Worker 配置了开发环境密钥');
    buttons()[0].click();
    expect(events).toEqual(['retry']);
  });

  it('未配置时只说明原因', () => {
    const { host, buttons } = render({ notice: 'unconfigured' });
    expect(host.textContent).toContain(ai.noticeUnconfiguredTitle);
    expect(host.textContent).toContain(ai.noticeUnconfiguredBody);
    expect(buttons()).toHaveLength(0);
  });
});
