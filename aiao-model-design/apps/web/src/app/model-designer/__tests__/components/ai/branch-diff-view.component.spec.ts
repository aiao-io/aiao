import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { describe, expect, it } from 'vitest';
import { BranchDiffViewComponent } from '../../../components/ai/branch-diff-view.component';
import { MODEL_DESIGNER_TRANSLATIONS } from '../../../i18n/translations';
import { ZH_TRANSLATIONS } from '../../../i18n/zh';
import type { BranchDiff } from '../../../services/ai-branch.service';

function render(diff: BranchDiff) {
  TestBed.configureTestingModule({
    imports: [BranchDiffViewComponent],
    providers: [{ provide: MODEL_DESIGNER_TRANSLATIONS, useValue: signal(ZH_TRANSLATIONS) }]
  });
  const fixture = TestBed.createComponent(BranchDiffViewComponent);
  fixture.componentRef.setInput('diff', diff);
  fixture.detectChanges();
  return fixture.nativeElement as HTMLElement;
}

describe('BranchDiffViewComponent', () => {
  it('按实体分组：实体本身的变更标在组名旁，其余逐条列出中文类型', () => {
    const host = render({
      added: [
        { type: 'entity', name: 'Post' },
        { type: 'property', name: 'title', entityId: 'Post' },
        { type: 'relation', name: 'comments', entityId: 'Post' }
      ],
      modified: [{ type: 'property', name: 'status', entityId: 'Order' }],
      deleted: [{ type: 'index', name: 'total', entityId: 'Order' }]
    });
    const groups = [...host.querySelectorAll('[data-entity]')];
    expect(groups.map(group => group.getAttribute('data-entity'))).toEqual(['Post', 'Order']);
    expect(groups[0].querySelector('[data-entity-kind]')?.textContent?.trim()).toBe('新增');
    const postItems = [...groups[0].querySelectorAll('[data-kind]')].map(item =>
      [...item.querySelectorAll('span')].map(span => span.textContent?.trim()).join(' ')
    );
    expect(postItems).toEqual(['+ 属性 title', '+ 关系 comments']);
    const orderKinds = [...groups[1].querySelectorAll('[data-kind]')].map(item => item.getAttribute('data-kind'));
    expect(orderKinds).toEqual(['modified', 'deleted']);
    expect(groups[1].textContent).toContain('索引');
  });

  it('没有变更时说明', () => {
    const host = render({ added: [], modified: [], deleted: [] });
    expect(host.textContent).toContain('没有变更');
  });
});
