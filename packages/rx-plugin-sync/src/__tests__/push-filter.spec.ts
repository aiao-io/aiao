import { AiaoRx, WorktreeTableSet } from '@aiao/rx';
import { describe, expect, it, vi } from 'vitest';
import { push } from '../push.js';
import { SyncManager } from '../SyncManager.js';

describe('push', () => {
  it('should handle string repositoryFilter (backward compatibility)', async () => {
    const mockAiaoRx = {
      config: { sync: { remote: { adapter: 'mock-adapter' } } },
      worktreeTableSet: WorktreeTableSet.MAIN,
      dispatchEvent: vi.fn()
    } as unknown as AiaoRx;

    const mockBulkSync = vi.fn().mockResolvedValue({ results: [] });
    const mockVm = {
      rx: mockAiaoRx,
      bulkSyncInSession: mockBulkSync,
      getCurrentBranch: vi.fn().mockResolvedValue({ id: 'main', activated: true }),
      historyManager: {
        syncing: vi.fn(fn => fn()),
        clearUndoHistory: vi.fn()
      }
    } as unknown as SyncManager;

    await push(mockVm, { repositoryFilter: ['Todo', 'User'] });

    expect(mockBulkSync).toHaveBeenCalledWith(
      expect.objectContaining({
        repositories: [
          { namespace: 'public', entity: 'Todo' },
          { namespace: 'public', entity: 'User' }
        ]
      })
    );
  });

  it('should handle RepositoryIdentifier repositoryFilter', async () => {
    const mockAiaoRx = {
      config: { sync: { remote: { adapter: 'mock-adapter' } } },
      worktreeTableSet: WorktreeTableSet.MAIN,
      dispatchEvent: vi.fn()
    } as unknown as AiaoRx;

    const mockBulkSync = vi.fn().mockResolvedValue({ results: [] });
    const mockVm = {
      rx: mockAiaoRx,
      bulkSyncInSession: mockBulkSync,
      getCurrentBranch: vi.fn().mockResolvedValue({ id: 'main', activated: true }),
      historyManager: {
        syncing: vi.fn(fn => fn()),
        clearUndoHistory: vi.fn()
      }
    } as unknown as SyncManager;

    await push(mockVm, {
      repositoryFilter: [
        { namespace: 'custom', entity: 'Settings' },
        { namespace: 'public', entity: 'Post' }
      ]
    });

    expect(mockBulkSync).toHaveBeenCalledWith(
      expect.objectContaining({
        repositories: [
          { namespace: 'custom', entity: 'Settings' },
          { namespace: 'public', entity: 'Post' }
        ]
      })
    );
  });

  it('should handle mixed repositoryFilter', async () => {
    const mockAiaoRx = {
      config: { sync: { remote: { adapter: 'mock-adapter' } } },
      worktreeTableSet: WorktreeTableSet.MAIN,
      dispatchEvent: vi.fn()
    } as unknown as AiaoRx;

    const mockBulkSync = vi.fn().mockResolvedValue({ results: [] });
    const mockVm = {
      rx: mockAiaoRx,
      bulkSyncInSession: mockBulkSync,
      getCurrentBranch: vi.fn().mockResolvedValue({ id: 'main', activated: true }),
      historyManager: {
        syncing: vi.fn(fn => fn()),
        clearUndoHistory: vi.fn()
      }
    } as unknown as SyncManager;

    await push(mockVm, {
      repositoryFilter: ['Todo', { namespace: 'custom', entity: 'Settings' }]
    });

    expect(mockBulkSync).toHaveBeenCalledWith(
      expect.objectContaining({
        repositories: [
          { namespace: 'public', entity: 'Todo' },
          { namespace: 'custom', entity: 'Settings' }
        ]
      })
    );
  });
});
