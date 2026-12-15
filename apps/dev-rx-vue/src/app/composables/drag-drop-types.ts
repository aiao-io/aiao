import type { AiaoRxEntityId } from '@aiao/rx';

export type DropMode = 'before' | 'after' | 'into';

export interface DragDropState {
  draggedItemId: AiaoRxEntityId | null;
  targetItemId: AiaoRxEntityId | null;
  dropMode: DropMode | null;
  isValidTarget: boolean;
  dragStartTime?: number;
}
