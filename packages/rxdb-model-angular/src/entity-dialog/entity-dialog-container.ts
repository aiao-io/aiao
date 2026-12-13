import { CdkDialogContainer, DialogRef } from '@angular/cdk/dialog';
import { CdkPortalOutlet } from '@angular/cdk/portal';
import { Component, inject } from '@angular/core';
import { Dialog, DialogContent } from '@ui-sdk/angular/dialog';

@Component({
  selector: 'rxdb-entity-dialog-container',
  imports: [CdkPortalOutlet, Dialog, DialogContent],
  host: { class: 'block w-full h-full', '[attr.role]': 'null', '[attr.aria-modal]': 'null', '[attr.tabindex]': 'null' },
  styles: `
    :host,
    div {
      max-height: inherit;
    }
  `,
  template: `
    <ng-container [open]="true" (openChange)="close($event)" uiDialog>
      <div
        class="h-full w-full"
        [attr.aria-labelledby]="titleId"
        [inline]="true"
        initialFocus="content"
        uiDialogContent
      >
        <ng-template cdkPortalOutlet />
      </div>
    </ng-container>
  `
})
class EntityDialogContainer extends CdkDialogContainer {
  readonly #ref = inject(DialogRef);
  protected readonly titleId = entityDialogTitleId(this.#ref.id);

  protected override _contentAttached(): void {
    // 由 UI SDK 捕获焦点，CDK 只负责注入和挂载。
  }

  protected close(open: boolean): void {
    if (!open) this.#ref.close();
  }
}

export const entityDialogTitleId = (dialogId: string): string => `${dialogId}-entity-title`;

export const entityDialogContainer = {
  container: EntityDialogContainer,
  disableClose: true,
  restoreFocus: false
};
