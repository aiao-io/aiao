/** 夹具服务签出的测试账号（带一次性验证码）。 */
export interface Account {
  id: string;
  email: string;
  otp: string;
}
export interface Fixture extends StackKeys {
  teamId: string;
  appId: string;
  name: string;
  admin: Account;
  reviewer: Account;
  secondReviewer: Account;
  secondary: { teamId: string; appId: string; name: string };
  invitation: string;
  token: string;
}
/** 隔离栈的公开入口与公开 key：测试按页面里的会话直接读 Supabase 的只读投影。 */
export interface StackKeys {
  supabaseUrl: string;
  supabaseKey: string;
}
/** 一个空间（工作区）的稳定键。 */
export interface WorkspaceKey {
  teamId: string;
  appId: string;
}
