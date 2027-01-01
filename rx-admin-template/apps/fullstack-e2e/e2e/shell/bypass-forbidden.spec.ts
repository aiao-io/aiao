import { diffRecords, roleFixture } from '@aiao/rx-collaboration/testing/e2e';
import { expect, test } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import {
  accountContext,
  act,
  edge,
  exchangeCommit,
  expectForbidden,
  login,
  prepareConflict,
  state
} from '../support/index.js';

test(
  '绕过界面被拒：只读成员推送、编辑者合并到主干、审核者带冲突选择生成合并预览，都以 403 forbidden 被拒且空间不变（ADMIN-US-225 AC#5）',
  edge,
  async ({ page, browser, baseURL, request }) => {
    const fixture = await roleFixture(request);
    const space = fixture.workbench;
    const { editor, merger, reviewer, viewer } = fixture.accounts;
    await login(page, editor);
    const mergerSide = await accountContext(browser, baseURL, merger);
    const reviewerSide = await accountContext(browser, baseURL, reviewer);
    const viewerSide = await accountContext(browser, baseURL, viewer);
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
    // 作者生成一份带冲突（未选择）的合并预览：编辑者据此调用合并
    const pr = (await state(page, fixture, space)).prs.find(item => item.id === baseline.pr.id)!;
    const candidate = await act(page, space, {
      type: 'candidate',
      prId: pr.id,
      expectedRevision: pr.revision,
      resolutions: []
    });
    const current = await state(page, fixture, space);
    // 只读成员推送：建分支与上传版本
    await expectForbidden(viewerSide.page, fixture, space, {
      type: 'task',
      id: `viewer-${randomUUID()}`,
      name: '只读成员的分支',
      expectedHead: current.head
    });
    await expectForbidden(viewerSide.page, fixture, space, {
      type: 'upload',
      register: null,
      taskId: baseline.pr.taskId,
      expectedHead: baseline.pr.source,
      commits: [
        exchangeCommit(
          `viewer-${randomUUID()}`,
          baseline.pr.source,
          viewer.id,
          '只读成员的版本',
          diffRecords(
            { [baseline.recordId]: baseline.values.editor },
            {
              [baseline.recordId]: {
                ...baseline.values.editor,
                fields: { ...baseline.values.editor.fields, status: '只读成员改的' }
              }
            },
            () => 'assets'
          )
        )
      ]
    });
    // 编辑者合并到主干
    await expectForbidden(page, fixture, space, {
      type: 'merge',
      prId: pr.id,
      candidateId: candidate['candidateId'],
      expectedSource: baseline.pr.source,
      expectedTarget: current.head
    });
    // 审核者带冲突选择生成合并预览
    const latest = (await state(page, fixture, space)).prs.find(item => item.id === pr.id)!;
    await expectForbidden(reviewerSide.page, fixture, space, {
      type: 'candidate',
      prId: pr.id,
      expectedRevision: latest.revision,
      resolutions: [{ key: `${baseline.recordId}/status`, choice: 'source' }]
    });
    expect((await state(page, fixture, space)).head).toBe(baseline.head);
    await mergerSide.context.close();
    await reviewerSide.context.close();
    await viewerSide.context.close();
  }
);
