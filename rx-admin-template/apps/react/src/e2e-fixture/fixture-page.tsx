/**
 * 用例构建里登记进工作台的自定义页面（ADMIN-US-242 AC#6 的夹具）：只给全栈用例确认页面已打开。
 *
 * @returns 夹具页面
 */
export default function FixturePage() {
  return (
    <div className='page-host p-8' data-testid='e2e-fixture-page'>
      E2E fixture page
    </div>
  );
}
