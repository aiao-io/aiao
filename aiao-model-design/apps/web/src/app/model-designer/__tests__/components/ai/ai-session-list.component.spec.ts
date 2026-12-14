import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { describe, expect, it } from 'vitest';
import { AiSessionListComponent, type ChatSessionItem } from '../../../components/ai/ai-session-list.component';
import { MODEL_DESIGNER_TRANSLATIONS } from '../../../i18n/translations';
import { ZH_TRANSLATIONS } from '../../../i18n/zh';

const ai = ZH_TRANSLATIONS.ai;

const SESSIONS: ChatSessionItem[] = [
  { id: 's1', name: '博客模型', lastUsedAt: '2026-12-14T08:00:00.000Z' },
  { id: 's2', name: '订单模型', lastUsedAt: '2026-12-13T08:00:00.000Z' },
  { id: 'legacy-1', name: '旧对话', lastUsedAt: '2026-01-01T00:00:00.000Z', readOnly: true }
];

function render(sessions: ChatSessionItem[], activeSessionId?: string) {
  TestBed.configureTestingModule({
    imports: [AiSessionListComponent],
    providers: [{ provide: MODEL_DESIGNER_TRANSLATIONS, useValue: signal(ZH_TRANSLATIONS) }]
  });
  const fixture = TestBed.createComponent(AiSessionListComponent);
  fixture.componentRef.setInput('sessions', sessions);
  fixture.componentRef.setInput('activeSessionId', activeSessionId);
  fixture.detectChanges();
  const host = fixture.nativeElement as HTMLElement;
  const events: string[] = [];
  const view = fixture.componentInstance;
  view.selectSession.subscribe(id => events.push(`select:${id}`));
  view.deleteSession.subscribe(id => events.push(`delete:${id}`));
  view.newChat.subscribe(() => events.push('new'));
  const rows = () => [...host.querySelectorAll('[data-session]')] as HTMLElement[];
  return { fixture, host, events, rows };
}

describe('AiSessionListComponent', () => {
  it('列出会话并标出当前会话与旧会话，点会话发出选择', () => {
    const { rows, events } = render(SESSIONS, 's2');
    expect(rows().map(row => row.getAttribute('data-session'))).toEqual(['s1', 's2', 'legacy-1']);
    expect(rows()[1].querySelector('[aria-current="page"]')).not.toBeNull();
    expect(rows()[2].textContent).toContain(ai.legacySession);
    (rows()[0].querySelector('button') as HTMLButtonElement).click();
    expect(events).toEqual(['select:s1']);
  });

  it('按名称搜索，没有匹配时说明', () => {
    const { fixture, host, rows } = render(SESSIONS);
    const search = host.querySelector('input') as HTMLInputElement;
    search.value = '订单';
    search.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    expect(rows().map(row => row.getAttribute('data-session'))).toEqual(['s2']);
    search.value = '不存在';
    search.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    expect(host.textContent).toContain(ai.noMatchingSessions);
  });

  it('删除按钮带会话名，触屏设备上常驻可见，点它只发出删除', () => {
    const { rows, events } = render(SESSIONS);
    const remove = rows()[0].querySelector(`button[aria-label="${ai.deleteSession} 博客模型"]`) as HTMLButtonElement;
    expect(remove.className).toContain('pointer-coarse:opacity-100');
    remove.click();
    expect(events).toEqual(['delete:s1']);
  });

  it('没有会话时给出新对话入口', () => {
    const { host, events } = render([]);
    expect(host.textContent).toContain(ai.noSessions);
    const start = [...host.querySelectorAll('button')].find(button => button.textContent?.includes(ai.newChat));
    start?.click();
    expect(events).toEqual(['new']);
  });
});
