import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { describe, expect, it } from 'vitest';
import { AiReviewBarComponent } from '../../../components/ai/ai-review-bar.component';
import { MODEL_DESIGNER_TRANSLATIONS } from '../../../i18n/translations';
import { ZH_TRANSLATIONS } from '../../../i18n/zh';
import type { BranchDiff } from '../../../services/ai-branch.service';

const ai = ZH_TRANSLATIONS.ai;

const diff: BranchDiff = {
  added: [
    { type: 'entity', name: 'Post' },
    { type: 'property', name: 'title', entityId: 'Post' }
  ],
  modified: [{ type: 'property', name: 'status', entityId: 'Order' }],
  deleted: []
};

function render(busy = false) {
  TestBed.configureTestingModule({
    imports: [AiReviewBarComponent],
    providers: [{ provide: MODEL_DESIGNER_TRANSLATIONS, useValue: signal(ZH_TRANSLATIONS) }]
  });
  const fixture = TestBed.createComponent(AiReviewBarComponent);
  fixture.componentRef.setInput('diff', diff);
  fixture.componentRef.setInput('busy', busy);
  fixture.detectChanges();
  const host = fixture.nativeElement as HTMLElement;
  const events: string[] = [];
  fixture.componentInstance.merge.subscribe(() => events.push('merge'));
  fixture.componentInstance.discard.subscribe(() => events.push('discard'));
  const button = (name: string) =>
    [...host.querySelectorAll('button')].find(item => item.textContent?.trim() === name) as HTMLButtonElement;
  return { fixture, host, events, button };
}

describe('AiReviewBarComponent', () => {
  it('说明画布上是 AI 的修改，给出计数与文字的合并、丢弃按钮', () => {
    const { host, events, button } = render();
    expect(host.querySelector('section')?.getAttribute('aria-label')).toBe(ai.reviewTitle);
    expect(host.textContent).toContain(ai.reviewHint);
    const counts = [...host.querySelectorAll('[data-count]')].map(item => item.textContent?.trim());
    expect(counts).toEqual(['+2', '~1']);
    expect(host.querySelector('[data-count="added"]')?.getAttribute('title')).toBe('新增 2 项');
    button(ai.merge).click();
    button(ai.discard).click();
    expect(events).toEqual(['merge', 'discard']);
  });

  it('默认收起变更，展开后按实体列出', () => {
    const { fixture, host, button } = render();
    expect(host.querySelector('lib-branch-diff-view')).toBeNull();
    const toggle = button(ai.showChanges);
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    toggle.click();
    fixture.detectChanges();
    expect(host.querySelector('lib-branch-diff-view')).not.toBeNull();
    expect(button(ai.hideChanges).getAttribute('aria-expanded')).toBe('true');
  });

  it('AI 还在修改时合并与丢弃禁用并说明原因', () => {
    const { button } = render(true);
    expect(button(ai.merge).disabled).toBe(true);
    expect(button(ai.discard).disabled).toBe(true);
    expect(button(ai.merge).title).toBe(ai.reviewBusy);
  });
});
