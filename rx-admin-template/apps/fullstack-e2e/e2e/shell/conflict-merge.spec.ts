import { roleFixture } from '@aiao/rx-collaboration/testing/e2e';
import { expect, test } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import {
  accountContext,
  bilingual,
  edge,
  enterWorkbench,
  login,
  openPr,
  openPrTab,
  prepareConflict,
  rpc,
  state,
  t
} from '../support/index.js';

/**
 * 真实冲突的合并（ADMIN-US-225 AC#4，承载 ADMIN-US-262 AC#3）：三端各跑一遍，中文与英文各一遍（`@bilingual`，ADMIN-US-262 AC#9；
 * 界面文案经 `t()` 取，用户数据照旧写中文）。
 */

/** 审核区里一个审批阶段的进度（ADMIN-US-263）：整句经词条表翻译，阶段名是工作台的配置（初始化的「审核」），原样显示。 */
const progress = (approved: number, done: boolean) =>
  done ?
    t('{v0}：已满足（已有 {v1} 人）', { v0: '审核', v1: approved })
  : t('{v0}：已有 {v1} 人，还差 {v2} 人', { v0: '审核', v1: approved, v2: 1 - approved });

test(
  '非零冲突合并：作者逐项选择冲突取值生成合并预览，审核者批准、合并者合并，共享数据取所选的值且双方各自的修改都保留（ADMIN-US-225 AC#4，承载 ADMIN-US-211 AC#3）',
  { tag: [bilingual.tag, edge.tag] },
  async ({ page, browser, baseURL, request }) => {
    const fixture = await roleFixture(request);
    const space = fixture.workbench;
    const { editor, merger, reviewer } = fixture.accounts;
    await login(page, editor);
    const mergerSide = await accountContext(browser, baseURL, merger);
    const reviewerSide = await accountContext(browser, baseURL, reviewer);
    const baseline = await prepareConflict(
      {
        editor: { page, id: editor.id },
        merger: { page: mergerSide.page, id: merger.id },
        reviewer: { page: reviewerSide.page, id: reviewer.id }
      },
      fixture,
      space,
      randomUUID()
    );
    // 作者打开自己的 PR：送审之后主干前进、有同字段冲突，分支所有者打开即重算出一份带冲突的合并预览，页面写明更新分支的出路
    await enterWorkbench(page);
    await openPr(page, `${baseline.pr.title} · ${t('待审核')}`);
    await expect(page.locator('#merge-condition-conflicts')).toContainText(t('还有 {v0} 处未解决的冲突', { v0: 1 }));
    await expect(page.getByTestId('preview-outlet')).toHaveText(
      t('合并预览有 {v0} 处冲突：由分支所有者更新分支，或由分支所有者、有合并权的成员在「改动」里逐项选择处理方式', {
        v0: 1
      })
    );
    // 三方合并预览列出这处冲突，选择之前批准与合并都不可用
    // 冲突在改动页签的「处理冲突」对话框里逐项处理（ADMIN-US-255 步骤二，D-33 起在改动页签）
    await openPrTab(page, 'files');
    await page.getByTestId('conflict-open').click();
    const dialog = page.getByTestId('conflict-dialog');
    const item = dialog.locator(`[data-testid="conflict-item"][data-conflict-key="${baseline.recordId}/status"]`);
    await expect(item).toHaveCount(1);
    await expect(page.getByRole('button', { name: t('批准当前合并预览'), exact: true })).toHaveCount(0);
    await expect(page.getByTestId('pr-merge')).toHaveCount(0);
    await item.getByTestId('conflict-use-source').check();
    await dialog.getByTestId('conflict-confirm').click();
    await expect(dialog).toHaveCount(0);
    await openPrTab(page, 'conversation');
    await expect(page.locator('#merge-condition-conflicts[data-state="met"]')).toBeVisible();
    await expect(page.locator('#merge-condition-checks[data-state="met"]')).toBeVisible();
    // 审核者打开同一 PR：没有改冲突取值的控件；批准当前候选
    await enterWorkbench(reviewerSide.page);
    await openPr(reviewerSide.page, `${baseline.pr.title} · ${t('待审核')}`);
    await expect(reviewerSide.page.locator('#merge-condition-conflicts[data-state="met"]')).toBeVisible();
    await expect(reviewerSide.page.locator('#merge-condition-checks[data-state="met"]')).toBeVisible();
    // 审核者只能查看冲突：对话框里没有可改的控件与确认按钮（ADMIN-US-255 AC#8）
    await openPrTab(reviewerSide.page, 'files');
    const view = reviewerSide.page.getByTestId('conflict-open');
    await expect(view).toHaveText(t('查看冲突'));
    await view.click();
    const readonly = reviewerSide.page.getByTestId('conflict-dialog');
    await expect(readonly).toBeVisible();
    await expect(readonly.locator('input, select')).toHaveCount(0);
    await expect(readonly.getByTestId('conflict-confirm')).toHaveCount(0);
    await reviewerSide.page.keyboard.press('Escape');
    await expect(readonly).toHaveCount(0);
    await openPrTab(reviewerSide.page, 'conversation');
    await reviewerSide.page.getByRole('button', { name: t('批准当前合并预览'), exact: true }).click();
    await expect(reviewerSide.page.getByText(progress(1, true), { exact: true })).toBeVisible();
    // 合并者合并
    await enterWorkbench(mergerSide.page);
    await openPr(mergerSide.page, `${baseline.pr.title} · ${t('待审核')}`);
    await mergerSide.page.getByTestId('pr-merge').click();
    await expect
      .poll(async () => (await state(page, fixture, space)).prs.find(pr => pr.id === baseline.pr.id)?.candidateId)
      .not.toBeNull();
    await expect.poll(async () => (await state(page, fixture, space)).head).not.toBe(baseline.head);
    const shared = await rpc(page, fixture, 'admin_shared_records', {
      p_team_id: space.teamId,
      p_app_id: space.appId,
      p_record_ids: [baseline.recordId]
    });
    const [record] = (shared.body as { records: { fields: Record<string, unknown> }[] }).records;
    // 冲突字段取所选的值（来源 = 编辑者），双方各自改的另一个字段都保留
    expect(record.fields['status']).toBe(baseline.values.editor.fields['status']);
    expect(record.fields['purchasePrice']).toBe(baseline.values.editor.fields['purchasePrice']);
    expect(record.fields['name']).toBe(baseline.values.merger.fields['name']);
    await mergerSide.context.close();
    await reviewerSide.context.close();
  }
);
