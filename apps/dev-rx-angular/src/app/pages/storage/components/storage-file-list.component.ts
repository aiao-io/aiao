import { useI18nOptional } from '@aiao/rx-i18n-angular';
import { STORAGE_TESTID } from '@aiao/utils';
import { CommonModule } from '@angular/common';
import { ChangeDetectionStrategy, Component, DestroyRef, inject, input, output } from '@angular/core';
import {
  LucideDownload as Download,
  LucideEye as Eye,
  LucideFolderOpen as FolderOpen,
  LucideDynamicIcon,
  LucidePen as Pen,
  LucideTrash2 as Trash2
} from '@lucide/angular';
import { formatFileDate, formatFileSize } from '@modules/demo-i18n/files';
import { I18nPipe } from '../../../pipes/i18n.pipe';
import { canPreviewFile, getFileIcon, getFileIconColor, StorageBrowserItem } from '../utils/storage-utils';

@Component({
  selector: 'app-storage-file-list',
  standalone: true,
  imports: [CommonModule, LucideDynamicIcon, I18nPipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <table class="table-zebra table select-none" [attr.data-testid]="TESTID.FILE_LIST">
      <thead>
        <tr>
          <th>{{ 'file.name' | i18n }}</th>
          <th class="w-32">{{ 'file.size' | i18n }}</th>
          <th class="hidden w-40 md:table-cell">{{ 'file.modified' | i18n }}</th>
          <th class="w-24">{{ 'file.actions' | i18n }}</th>
        </tr>
      </thead>
      <tbody>
        @for (entry of entries(); track entry.path) {
          <tr
            class="cursor-pointer"
            [attr.data-entry-path]="entry.path"
            [attr.data-testid]="entry.kind === 'file' ? TESTID.FILE_ROW : null"
            [class.bg-primary/10]="selectedPaths().has(entry.path)"
            [class.hover:bg-base-200]="!selectedPaths().has(entry.path)"
            (click)="handleEntryClick(entry, $event)"
            (contextmenu)="handleContextMenu($event, entry)"
            (dblclick)="handleDoubleClick(entry)"
          >
            <td class="font-medium" [attr.data-testid]="entry.kind === 'file' ? TESTID.FILE_NAME : null">
              @if (entry.kind === 'directory') {
                <button
                  class="flex items-center gap-1.5 hover:underline"
                  (click)="navigate.emit(entry); $event.stopPropagation()"
                >
                  <svg [class]="getFileIconColor(entry)" [lucideIcon]="getFileIcon(entry)" size="16"></svg>
                  {{ entry.name }}
                </button>
              } @else {
                <div class="flex items-center gap-1.5">
                  <svg [class]="getFileIconColor(entry)" [lucideIcon]="getFileIcon(entry)" size="16"></svg>
                  <span>{{ entry.name }}</span>
                </div>
              }
            </td>
            <td
              class="text-base-content/60 text-sm"
              [attr.data-testid]="entry.kind === 'file' ? TESTID.FILE_SIZE : null"
            >
              {{ entry.kind === 'file' ? formatFileSize(entry.size || 0) : '-' }}
            </td>
            <td class="text-base-content/60 hidden text-sm md:table-cell">{{ formatDate(entry.lastModified) }}</td>
            <td>
              <div class="flex items-center gap-1">
                @if (entry.kind === 'directory') {
                  <button
                    class="btn btn-ghost btn-xs"
                    [attr.title]="'file.open' | i18n"
                    (click)="navigate.emit(entry); $event.stopPropagation()"
                  >
                    <svg [lucideIcon]="FolderOpen" size="14"></svg>
                  </button>
                  <button
                    class="btn btn-ghost btn-xs"
                    [attr.title]="'file.downloadZip' | i18n"
                    (click)="download.emit(entry); $event.stopPropagation()"
                  >
                    <svg [lucideIcon]="Download" size="14"></svg>
                  </button>
                } @else {
                  @if (canPreviewFile(entry)) {
                    <button
                      class="btn btn-ghost btn-xs"
                      [attr.data-testid]="TESTID.PREVIEW_BTN"
                      [attr.title]="'file.view' | i18n"
                      (click)="preview.emit(entry); $event.stopPropagation()"
                    >
                      <svg [lucideIcon]="Eye" size="14"></svg>
                    </button>
                  }
                  <button
                    class="btn btn-ghost btn-xs"
                    [attr.data-testid]="TESTID.DOWNLOAD_BTN"
                    [attr.title]="'file.download' | i18n"
                    (click)="download.emit(entry); $event.stopPropagation()"
                  >
                    <svg [lucideIcon]="Download" size="14"></svg>
                  </button>
                }
                <button
                  class="btn btn-ghost btn-xs"
                  [attr.title]="'file.rename' | i18n"
                  (click)="rename.emit(entry); $event.stopPropagation()"
                  data-testid="storage-rename-btn"
                >
                  <svg [lucideIcon]="Pen" size="14"></svg>
                </button>
                <button
                  class="btn btn-ghost btn-xs text-error"
                  [attr.data-testid]="entry.kind === 'file' ? TESTID.DELETE_BTN : null"
                  [attr.title]="'file.delete' | i18n"
                  (click)="delete.emit(entry); $event.stopPropagation()"
                >
                  <svg [lucideIcon]="Trash2" size="14"></svg>
                </button>
              </div>
            </td>
          </tr>
        }
      </tbody>
    </table>
  `
})
export class StorageFileListComponent {
  readonly #i18n = useI18nOptional();
  private destroyRef = inject(DestroyRef);
  private clickTimeout: number | null = null;

  readonly TESTID = STORAGE_TESTID;

  entries = input.required<StorageBrowserItem[]>();
  currentPath = input.required<string>();
  selectedPaths = input<Set<string>>(new Set());

  navigate = output<StorageBrowserItem>();
  download = output<StorageBrowserItem>();
  delete = output<StorageBrowserItem>();
  preview = output<StorageBrowserItem>();
  rename = output<StorageBrowserItem>();
  contextMenu = output<{ event: MouseEvent; entry: StorageBrowserItem }>();
  entryClick = output<{ entry: StorageBrowserItem; event: MouseEvent }>();

  readonly FolderOpen = FolderOpen;
  readonly Download = Download;
  readonly Trash2 = Trash2;
  readonly Eye = Eye;
  readonly Pen = Pen;
  getFileIcon = getFileIcon;
  getFileIconColor = getFileIconColor;
  canPreviewFile = canPreviewFile;

  constructor() {
    this.destroyRef.onDestroy(() => {
      if (this.clickTimeout) {
        clearTimeout(this.clickTimeout);
      }
    });
  }

  handleEntryClick(entry: StorageBrowserItem, event: MouseEvent): void {
    if (this.clickTimeout) {
      clearTimeout(this.clickTimeout);
    }

    this.clickTimeout = window.setTimeout(() => {
      this.entryClick.emit({ entry, event });
      this.clickTimeout = null;
    }, 250);
  }

  handleDoubleClick(entry: StorageBrowserItem): void {
    if (this.clickTimeout) {
      clearTimeout(this.clickTimeout);
      this.clickTimeout = null;
    }

    if (entry.kind === 'directory') {
      this.navigate.emit(entry);
      return;
    }

    this.preview.emit(entry);
  }

  handleContextMenu(event: MouseEvent, entry: StorageBrowserItem): void {
    event.preventDefault();
    this.contextMenu.emit({ event, entry });
  }

  formatFileSize(bytes: number): string {
    return formatFileSize(bytes, this.#i18n?.locale() ?? 'zh-Hans');
  }

  formatDate(timestamp?: number): string {
    return formatFileDate(timestamp, this.#i18n?.locale() ?? 'zh-Hans');
  }
}
