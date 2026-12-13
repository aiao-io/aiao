import { Dialog } from '@angular/cdk/dialog';
import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AssetCategoryCreateComponent } from './asset-category-create';

vi.mock('@aiao/rxdb-i18n-angular', () => ({ useI18n: () => ({ t: () => '新建分类' }) }));
/** 标准新建弹窗的替身：打开时记下数据，经 `componentInstance.formCreated` 发出保存结果。 */
const mocks = vi.hoisted(() => ({
  open: vi.fn(),
  /** 弹窗替身的保存回调：用例用它发出 formCreated。 */
  save: undefined as unknown as (id: string) => void,
  dialog: { componentInstance: { formCreated: { subscribe: vi.fn() } } }
}));
vi.mock('@aiao/rxdb-model-angular', () => ({ openEntityCreateDialog: mocks.open }));

describe('资产分类的新建入口（ADMIN-US-238）', () => {
  beforeEach(() => {
    mocks.open.mockReset().mockReturnValue(mocks.dialog);
    mocks.dialog.componentInstance.formCreated.subscribe
      .mockReset()
      .mockImplementation((callback: (id: string) => void) => {
        mocks.save = callback;
      });
    TestBed.configureTestingModule({
      providers: [provideZonelessChangeDetection(), provideRouter([]), { provide: Dialog, useValue: { open: vi.fn() } }]
    });
  });
  afterEach(() => TestBed.resetTestingModule());

  it('另开资产分类标准弹窗，取消不选中，保存后回填新记录 ID', async () => {
    const select = vi.fn<(id: string) => void>();
    const fixture = TestBed.createComponent(AssetCategoryCreateComponent);
    fixture.componentRef.setInput('select', select);
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    const button = root.querySelector('button')!;
    // 按钮只有图标：可访问名称与悬浮提示来自翻译词条，textContent 没有多余文字
    expect(button.getAttribute('aria-label')).toBe('新建分类');
    expect(button.getAttribute('title')).toBe('新建分类');
    expect(button.getAttribute('type')).toBe('button');
    expect(button.textContent?.trim()).toBe('');
    expect(button.querySelector('svg')).not.toBeNull();

    button.click();
    await fixture.whenStable();
    expect(mocks.open).toHaveBeenCalledTimes(1);
    expect(mocks.open.mock.lastCall?.[1]).toMatchObject({ metadata: { name: 'AssetCategory' }, formData: {} });
    expect(mocks.dialog.componentInstance.formCreated.subscribe).toHaveBeenCalledTimes(1);
    // 取消不选中：弹窗里取消或关掉时没有 formCreated，不回填
    expect(select).not.toHaveBeenCalled();

    mocks.save('category-1');
    expect(select).toHaveBeenCalledExactlyOnceWith('category-1');
  });
});
