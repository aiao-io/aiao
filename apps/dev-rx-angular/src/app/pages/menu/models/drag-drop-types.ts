import type { AiaoRxEntityId } from '@aiao/rx';

/**
 * Drag-drop type definitions for menu drag and drop operations
 */

/**
 * Drop mode indicating where the item will be dropped
 */
export type DropMode = 'before' | 'after' | 'into';

/**
 * State tracking during drag operation
 */
export interface DragDropState {
  /** ID of the item being dragged */
  draggedItemId: AiaoRxEntityId | null;
  /** ID of the current drop target */
  targetItemId: AiaoRxEntityId | null;
  /** Current drop mode (before/after/into) */
  dropMode: DropMode | null;
  /** Whether the current drop target is valid */
  isValidTarget: boolean;
  /** Timestamp when drag started */
  dragStartTime?: number;
}
