import { HistoryItem, HistoryScopeType } from '@aiao/rx';
import { useI18n } from '@aiao/rx-i18n-react';
import { describeHistory, historyTimeOptions } from '@modules/demo-i18n/history';
import { useVirtualizer } from '@tanstack/react-virtual';
import { X } from 'lucide-react';
import { useRef } from 'react';

interface HistorySidebarProps {
  show: boolean;
  histories: HistoryItem[];
  scopeType: HistoryScopeType;
  borderSide?: 'left' | 'right';
  onClose: () => void;
}

export function HistorySidebar({ show, histories, scopeType, borderSide = 'left', onClose }: HistorySidebarProps) {
  const { t, formatDate } = useI18n();
  const parentRef = useRef<HTMLDivElement>(null);

  // eslint-disable-next-line react-hooks/incompatible-library
  const virtualizer = useVirtualizer({
    count: histories.length,
    getScrollElement: () => parentRef.current,
    estimateSize: () => 80,
    overscan: 5
  });

  const hasHistories = histories.length > 0;

  const trackByFn = (index: number, item: HistoryItem) => item.fingerprint;

  const getScopeLabel = () => {
    switch (scopeType) {
      case 'database':
        return <span className='badge badge-xs badge-primary'>{t('history.database')}</span>;
      case 'repository':
        return <span className='badge badge-xs badge-secondary'>{t('history.repository')}</span>;
      case 'entity':
        return <span className='badge badge-xs badge-accent'>{t('history.entity')}</span>;
      default:
        return null;
    }
  };

  const getTypeColor = (type: HistoryItem['type']) => {
    switch (type) {
      case 'DELETE':
        return 'bg-error';
      case 'UPDATE':
        return 'bg-info';
      case 'TRANSACTION':
        return 'bg-primary';
      case 'INSERT':
        return 'bg-success';
      default:
        return 'bg-base-300';
    }
  };

  return (
    <>
      {show && (
        /* 移动端遮罩：窄屏下侧栏浮在内容上方（md 以上由 md:hidden 收起） */
        <div className='bg-base-content/40 fixed inset-0 z-30 md:hidden' onClick={onClose} aria-hidden />
      )}
      <aside
        data-testid='history-sidebar'
        className={`bg-base-100 border-base-300 flex h-full flex-col overflow-hidden shadow-lg transition-all duration-300 max-md:absolute max-md:inset-y-0 max-md:z-40 max-md:shadow-2xl ${
          borderSide === 'left' ? 'border-l max-md:left-0' : 'border-r max-md:right-0'
        }`}
        style={{ width: show ? '192px' : '0' }}
      >
        <div className='flex h-full min-w-48 flex-col'>
          {/* Header */}
          <div className='border-base-300 border-b px-4 py-2'>
            <div className='flex items-center justify-between'>
              <div className='flex items-center gap-2'>
                <h2 className='text-sm font-semibold'>{t('history.title')}</h2>
                {getScopeLabel()}
              </div>
              <button className='btn btn-circle btn-ghost btn-xs' onClick={onClose} aria-label={t('history.close')}>
                <X size={14} />
              </button>
            </div>
          </div>

          {/* 时间线 */}
          <div className='flex-1 overflow-auto' ref={parentRef}>
            <div className='p-3'>
              <ol
                className={`relative ${hasHistories ? 'border-base-300 border-l-2' : ''}`}
                style={{ height: `${virtualizer.getTotalSize()}px`, position: 'relative' }}
              >
                {histories.length === 0 ?
                  <li className='text-base-content/40 flex min-h-40 items-center justify-center text-xs'>
                    {t('history.empty')}
                  </li>
                : virtualizer.getVirtualItems().map(virtualItem => {
                    const item = histories[virtualItem.index];
                    return (
                      <li
                        key={trackByFn(virtualItem.index, item)}
                        className='relative mb-4 pb-2 pl-4 last:mb-0'
                        style={{
                          position: 'absolute',
                          top: 0,
                          left: 0,
                          width: '100%',
                          transform: `translateY(${virtualItem.start}px)`
                        }}
                      >
                        {/* 时间线点 */}
                        <div
                          className={`ring-base-100 absolute top-1 -left-[5px] h-2.5 w-2.5 rounded-full ring-2 ${getTypeColor(item.type)} ${
                            item.reverted ? 'opacity-40' : ''
                          }`}
                        ></div>
                        {/* 内容 */}
                        <div className={item.reverted ? 'opacity-50' : ''}>
                          {/* 时间 */}
                          <time
                            className='text-base-content/50 mb-1 block text-[10px]'
                            dateTime={item.createdAt.toISOString()}
                          >
                            {formatDate(item.createdAt, historyTimeOptions)}
                          </time>
                          {/* 简介 */}
                          <p
                            className={`text-base-content mb-1.5 text-xs ${item.redoInvalidated ? 'line-through' : ''}`}
                          >
                            <span>#{item.changeId}</span> {describeHistory(item, t)}
                          </p>

                          {/* 徽章 */}
                          <div className='flex flex-wrap gap-1'>
                            {scopeType === 'database' && (
                              <>
                                <span className='badge badge-xs badge-soft badge-ghost'>{item.namespace}</span>
                                <span className='badge badge-xs badge-soft badge-primary'>{item.entity}</span>
                              </>
                            )}
                            {item.reverted && !item.redoInvalidated && (
                              <span className='badge badge-xs badge-soft badge-warning'>{t('history.undone')}</span>
                            )}
                            {item.redoInvalidated && (
                              <span className='badge badge-xs badge-soft badge-error'>{t('history.invalidated')}</span>
                            )}
                          </div>
                        </div>
                      </li>
                    );
                  })
                }
              </ol>
            </div>
          </div>
        </div>
      </aside>
    </>
  );
}
