/**
 * @fileoverview 测试全局 setup：给 happy-dom 补上 `HTMLElement.prototype.attachInternals`。
 *
 * 表格单元格编辑器用 `@ui-sdk/web` 的自定义元素（日期、时间、数字、颜色），这几种元素可参与表单，构造时调用
 * `attachInternals()`；happy-dom 没有 ElementInternals。编辑器不提交表单，这里只补 ui-sdk 用到的成员，
 * 让元素能构造并工作。默认 node 环境（没有 `HTMLElement`）时什么都不做。
 *
 * @internal 仅测试使用，不随库发布。
 */
if (typeof HTMLElement !== 'undefined' && !('attachInternals' in HTMLElement.prototype)) {
  Object.defineProperty(HTMLElement.prototype, 'attachInternals', {
    configurable: true,
    value(): Partial<ElementInternals> {
      return {
        form: null,
        labels: [] as unknown as NodeList,
        validity: { valid: true } as ValidityState,
        validationMessage: '',
        willValidate: false,
        setFormValue: () => undefined,
        setValidity: () => undefined,
        checkValidity: () => true,
        reportValidity: () => true
      };
    }
  });
}
