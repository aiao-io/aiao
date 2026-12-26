/**
 * 协作界面的英文词条表：键是源码里的中文原文（也是中文界面的显示文本），值是英文译文。
 * `{v0}`、`{v1}` 等占位符在键与译文里必须一一对应。
 * 凡是会显示给用户的中文字面量（含服务端经 HTTP 返回的消息）都必须在此登记，`messages.spec.ts` 会扫描源码强制检查。
 */
export const collaborationEnglish: Record<string, string> = {
  '批准所针对的预览 {v0}': 'Approved preview {v0}',
  '工作台已开启保留批准，主干前进后本次批准可能继续有效': 'This workbench keeps eligible approvals when main advances',
  '{v0} 的批准沿用自预览 {v1}': '{v0}’s approval carried forward from preview {v1}',
  '沿用预览 {v1} 上的批准，以预览 {v2} 合并变更请求 {v0}':
    'Merged change request {v0} using preview {v2}, with approvals carried from {v1}',
  '批准并合并了变更请求 {v0}。沿用预览 {v1} 上的批准，合并采用预览 {v2}':
    'Approved and merged change request {v0} using preview {v2}, with approvals carried from {v1}',
  '变更请求 {v0} 已按 {v3} 开启的设置自动合并。沿用预览 {v1} 上的批准，合并采用预览 {v2}':
    'Automatically merged change request {v0} as configured by {v3}, using preview {v2} with approvals carried from {v1}',
  '修改了主干保护，并开启保留批准': 'Changed main protection and enabled approval retention',
  '修改了主干保护，并关闭保留批准': 'Changed main protection and disabled approval retention',
  主干前进但没有冲突时保留已有批准: 'Keep approvals when main advances without conflicts',
  '主干前进后，修改与冲突选择均相同时可沿用批准。审核时看到的主干可能与合并时不同':
    'Approvals can carry forward if main advances and the changes and conflict resolutions stay the same. Reviewers may see a different main version from the one used at merge time',
  保存后开启保留已有批准: 'Saving will enable approval retention',
  保存后关闭保留已有批准: 'Saving will disable approval retention',
  需要审核时才能开启保留批准: 'Approval retention is available when review is required',
  无需审核时不保留批准: 'Approvals are not retained when review is optional',
  '实时连接暂不可用，可点「拉取」查看最新状态': 'The live connection is unavailable. Pull to see the latest status',
  'JSON 格式错误': 'Invalid JSON',
  变更请求不在可合并状态: 'This change request is not ready to merge',
  变更请求不存在: 'Change request not found',
  变更请求已关闭或合并: 'This change request is closed or merged',
  变更请求标识已存在: 'Change request ID already exists',
  变更请求的目标必须是主干: 'The change request must target main',
  'SUPABASE_ANON_KEY 必须是公开 anon 或 publishable key': 'SUPABASE_ANON_KEY must be a public anon or publishable key',
  命令入口的数据库连接必须使用协作专用数据库角色:
    'The command entry must connect with the dedicated collaboration database role',
  '一次推送需要 1～100 个版本': 'Each push must contain 1–100 versions',
  上下文已切换: 'The context has changed',
  不支持的操作: 'Unsupported operation',
  不能审核自己的变更请求: 'You cannot review your own change request',
  不能授予自己没有的权限: 'You cannot grant permissions you do not have',
  不能接管其他分支的版本: 'You cannot adopt versions from another branch',
  '工作台里至少要保留一名管理员（六项权限俱全）':
    'The workbench must keep at least one administrator who holds all six permissions',
  不能调整权限比自己多的成员: 'You cannot change a member who has more permissions than you',
  分支不存在: 'Branch not found',
  版本不存在: 'Version not found',
  合并预览不存在: 'Merge preview not found',
  审计事件不存在: 'Audit event not found',
  '此分支已分叉，请另存为新分支': 'This branch has diverged. Save your work as a new branch',
  分支已有打开的变更请求: 'This branch already has an open change request',
  分支标识已存在: 'Branch ID already exists',
  分支没有已推送的版本: 'This branch has no pushed versions',
  '会话已失效，请重新登录': 'Your session is invalid. Sign in again',
  合并预览不属于此变更请求: 'The merge preview does not belong to this change request',
  合并预览与重新检查的结果不一致: 'The merge preview differs from the verified result',
  // 压缩合并（ADMIN-US-275）：合并预览没有改动时没有可写进主干的版本
  '拉取长时间没有进展，已停止；修改都在，可以再拉取一次':
    'The pull made no progress for too long and was stopped. Your changes are safe; you can pull again',
  '合并预览没有改动：分支上的修改已全部在主干上，可以关闭这条变更请求':
    'The merge preview has no changes: everything on this branch is already on main. You can close this change request',
  '合并预览已过期，请重新预览、检查和审核': 'This merge preview is stale. Preview, check and review it again',
  // 一步送审（ADMIN-US-262）：只持有审核权的成员只能刷新已不是当前的合并预览
  '合并预览仍是当前的，不需要刷新': 'The merge preview is still current; no refresh is needed',
  先推送分支的修改再创建变更请求: 'Push the branch changes before creating a change request',
  先打开分支: 'Open a branch first',
  先登录并进入工作台: 'Sign in and open the workbench first',
  先送审: 'Submit for review first',
  先进入工作台: 'Open the workbench first',
  '其他页面已改动这条分支，请保留输入后重新打开': 'Another page changed this branch. Preserve your input and reopen it',
  分叉回执缺少版本: 'The fork receipt is missing its version',
  初始化参数与已有工作台归属不一致: 'Bootstrap settings do not match the existing workbench',
  初始管理员必须有已验证邮箱: 'The initial administrator must have a verified email',
  前置审批阶段尚未完成: 'Prerequisite approval stages are incomplete',
  只有分支所有者可以编辑这条分支: 'Only the branch owner can edit this branch',
  '只有线程发起者、审核者或合并者能处理线程': 'Only the thread author, a reviewer or a merger can resolve this thread',
  只能修改自己的评论: 'You can only edit your own comments',
  已合并的变更请求不能重开: 'A merged change request cannot be reopened',
  变更请求已在审核中: 'This change request is already in review',
  推送回执缺少版本: 'The push receipt is missing its version',
  推送队列已变化: 'The push queue has changed',
  字段不属于所选版本: 'This field is not in the selected version',
  字段讨论必须绑定记录: 'A field discussion must reference a record',
  存在未解除的退回修改: 'An unresolved send-back blocks merging',
  审批前置阶段必须位于当前阶段之前: 'Approval prerequisites must precede this stage',
  审批阶段或人数无效: 'Invalid approval stage or required count',
  '此分支已合并，请新建分支': 'This branch is merged. Create a new branch',
  '已接受的邀请不能撤回成员关系，请使用移除成员':
    'An accepted invitation cannot revoke membership. Remove the member explicitly',
  已接受的邀请不能重发: 'An accepted invitation cannot be resent',
  幂等键已绑定其他请求或参数: 'This operation ID is bound to another request or parameters',
  当前用户没有操作权限: 'You do not have permission for this operation',
  必须处理的讨论尚未解决: 'Required discussions are unresolved',
  成员不存在: 'Member not found',
  找不到可信共同起点: 'A trusted common ancestor could not be found',
  '这条分支带着已经合并进主干的版本（另存分支时共用的版本，已随另一条分支合并），不能再推送或合并。请用「更新分支」把它接到主干上，或把修改搬到从主干开的新分支':
    'This branch carries versions that were already merged into main (it shares them with another branch that has been merged), so it can no longer be pushed or merged. Use “Update branch” to move it onto main, or move the changes to a new branch from main',
  接口不存在: 'Endpoint not found',
  版本图不能包含环: 'The version graph cannot contain cycles',
  版本的父链不连续: 'The version parent chain is not continuous',
  撤销阻塞意见必须填写理由: 'Provide a reason to dismiss a blocking review',
  操作不受支持: 'Unsupported operation',
  操作失败: 'Operation failed',
  新版本的作者必须是当前用户: 'The current user must be the author of new versions',
  无权读取此回执: 'You do not have permission to read this receipt',
  无法确认分叉起点: 'The fork ancestor could not be verified',
  最终结果检查未通过: 'The final result did not pass checks',
  有效成员必须有查看权限: 'Active members must have read permission',
  '找不到这个账号，或者它的邮箱还没有确认': 'No such account, or its email is not confirmed yet',
  '此账号已经是别的角色的成员，请到成员页调整':
    'This account is already a member with another role. Change it on the members page',
  此账号不能使用管理后台: 'This account cannot use the admin console',
  '服务暂时不可用，请稍后按原请求重试': 'The service is unavailable. Retry the original request later',
  服务端回执与版本不一致: 'The server receipt does not match the version',
  本地上下文不匹配: 'The local context does not match',
  '本机有修改，请先保留或另存为新分支': 'Local changes exist. Preserve them or save as a new branch first',
  来源未获授权: 'This origin is not allowed',
  标记必须处理需要审核或合并权限: 'Marking a thread as required needs review or merge permission',
  没有可撤销的阻塞意见: 'No blocking review to dismiss',
  没有结果不确定的请求: 'No request is awaiting its result',
  没有本机分叉的版本: 'No local forked versions exist',
  没有此分支的编辑权限: 'You cannot edit this branch',
  没有此审批阶段的权限: 'You cannot approve this stage',
  没有管理此变更请求的权限: 'You cannot manage this change request',
  '版本已变化，请刷新后重试': 'The version has changed. Refresh and retry',
  '操作被拒绝，但没有读到原因，请刷新后重试':
    'The action was refused, but the reason could not be loaded. Refresh and retry',
  '相同版本 ID 不能修改内容或作者': 'A version ID cannot be reused with different content or authorship',
  离线页面缓存失败: 'The offline page cache failed',
  离线页面缓存尚未激活: 'The offline page cache is not active yet',
  离线页面缓存超时: 'The offline page cache timed out',
  缺少当前合并预览的有效批准: 'Valid approvals for the current merge preview are missing',
  退回修改必须填写原因: 'Provide a reason when sending back',
  认证未配置: 'Authentication is not configured',
  讨论不存在: 'Discussion not found',
  讨论已存在或内容为空: 'The discussion already exists or its content is empty',
  记录不存在: 'Record not found',
  记录不属于所选版本: 'The record is not in the selected version',
  记录讨论必须绑定合并预览: 'A record discussion must reference a merge preview',
  评论不能为空: 'A comment cannot be empty',
  评论已删除或内容为空: 'The comment was deleted or its content is empty',
  '请求不能超过 4 MiB': 'The request cannot exceed 4 MiB',
  请求失败: 'Request failed',
  '请求结果不确定，请确认或重试原请求': 'The request result is uncertain. Confirm or retry the original request.',
  请求字段不合法: 'Invalid request fields',
  请求格式错误: 'Invalid request format',
  请登录: 'Sign in first',
  请联网验证身份后再打开工作台里的修改: 'Connect and verify your identity before opening changes in the workbench',
  请重新登录: 'Sign in again',
  请重新验证邮箱: 'Verify your email again',
  账号不匹配: 'The account does not match',
  还有未解决的冲突: 'Unresolved conflicts remain',
  通知不存在: 'Notification not found',
  邀请不存在: 'Invitation not found',
  邀请有效期必须在七天内: 'Invitation expiry must be within seven days',
  邀请权限超出可授予范围: 'Invitation permissions exceed the allowed scope',
  邮箱尚未验证: 'The email is not verified',
  邮箱格式无效: 'Invalid email address',
  阶段审核人没有审核权限: 'A stage reviewer lacks review permission',
  '需要 JSON 请求': 'A JSON request is required',
  需要已验证的用户身份: 'A verified identity is required',
  记录格式错误: 'Invalid record format',
  '单个分支最多包含 10000 条记录': 'A branch can contain at most 10000 records',
  '单个版本最多包含 10000 项变更': 'A version can contain at most 10000 changes',
  '分支上的版本太多（超过 10000 个），无法生成合并预览':
    'This branch has too many versions (more than 10000) to build a merge preview',
  变更格式错误: 'Invalid change format',
  版本指纹与内容不一致: 'The version fingerprint does not match its content',
  分支上的版本必须是普通版本: 'Branch versions must be normal versions',
  主干起点: 'Main root',
  版本内容与其父版本不一致: 'The version content does not fit its parent version',
  记录标识格式错误: 'Invalid record ID',
  实体不受支持: 'Unsupported entity',
  字段格式错误: 'Invalid field format',
  字段不受支持: 'Unsupported field',
  字段值格式错误: 'Invalid field value format',
  数字必须有限: 'Numbers must be finite',
  字段内容过长: 'The field value is too long',
  必填文本不能为空: 'Required text cannot be empty',
  名称必须唯一: 'The name must be unique',
  商品的记录标识已被别的工作台占用: 'This product record ID is already used by another workbench',
  '商品的记录标识必须是规范的小写 UUID': 'Product record IDs must be canonical lowercase UUIDs',
  '公开商品的售价超出范围：最多 10 位整数、2 位小数':
    'The price of a public product is out of range: at most 10 integer digits and 2 decimals',
  关联记录不存在: 'The referenced record does not exist',
  记录标识已被主干上另一种实体的记录占用: 'A record of another entity on main already uses this record ID',
  日期不能为空: 'The date is required',
  必须为文本: 'A text value is required',
  日期无效: 'Invalid date',
  必填项不能为空: 'A required value is missing',
  取值必须唯一: 'The value must be unique',
  必须为布尔值: 'A true or false value is required',
  必须为数字: 'A number is required',
  必须为整数: 'An integer is required',
  必须为非负数: 'The number must be nonnegative',
  数值小于允许的最小值: 'The number is below the allowed minimum',
  数值大于允许的最大值: 'The number is above the allowed maximum',
  数值不在允许的刻度上: 'The number is not on an allowed step',
  数值超出允许的范围: 'The number is outside the allowed range',
  取值不在允许范围内: 'The value is not one of the allowed options',
  电话号码格式无效: 'Invalid phone number',
  链接格式无效: 'Invalid URL',
  链接协议不受支持: 'Unsupported URL scheme',
  标识格式无效: 'Invalid identifier format',
  数据模式清单格式错误: 'Invalid data schema manifest',
  数据模式清单包含协作不支持的字段类型: 'The data schema manifest contains field types collaboration cannot store',
  // ADMIN-US-246：加密字段在修改单元里只有密文，提交通道放不下
  数据模式清单包含加密字段: 'The data schema manifest contains encrypted fields',
  数据模式版本必须递增: 'The data schema version must increase',
  主干数据不符合新的数据模式: 'Main does not satisfy the new data schema',
  数据模式不存在: 'Data schema not found',
  冲突选择重复: 'Duplicate conflict resolutions',
  '冲突位置已变化，请刷新预览': 'Conflict locations changed. Refresh the preview',
  自定义冲突值不能为空: 'A custom conflict value is required',
  拉取最新状态: 'Pull latest status',
  变更请求说明: 'Change request description',
  '目标分支：{v0}': 'Target branch: {v0}',
  查看评论锚定版本: 'View anchored comment version',
  讨论处理历史: 'Thread activity',
  变更请求详情: 'Change request details',
  版本: 'Versions',
  数据变更: 'Data changes',
  检查: 'Checks',
  版本历史: 'Version history',
  '来源版本的改动（尚未形成最终合并预览）': 'Source version changes (no final merge preview yet)',
  '尚未生成最终合并预览，检查未通过': 'No final merge preview yet; checks have not passed',
  变更类型: 'Change',
  新增: 'Added',
  修改: 'Modified',
  删除: 'Deleted',

  '（不存在）': '(absent)',
  '（空）': '(empty)',
  // 实体与字段标签：中文原文由宿主应用经 `mountCollaboration` 的 `labels` 提供（或取数据模式清单里声明的显示名），这里给出英文
  分类: 'Category',
  资产: 'Asset',
  维护记录: 'Maintenance record',
  名称: 'Name',
  说明: 'Description',
  状态: 'Status',
  购入价: 'Purchase price',
  购入日期: 'Purchase date',
  事项: 'Summary',
  费用: 'Cost',
  日期: 'Date',
  所属资产: 'Asset',
  // planning 夹具注册即进工作台（ADMIN-US-246）：项目与里程碑的实体与字段标签
  项目: 'Project',
  里程碑: 'Milestone',
  商品: 'Product',
  售价: 'Price',
  成本价: 'Cost',
  可见范围: 'Visibility',
  项目名: 'Project name',
  进行中: 'Active',
  点数: 'Points',
  截止: 'Due date',
  空: 'Empty',
  有: 'Yes',
  无: 'No',
  '{v0}（分叉）': '{v0} (fork)',
  另存为新分支: 'Save as new branch',
  类型: 'Type',
  记录: 'Record',
  数据: 'Data',
  '{v0}：{v1}': '{v0}: {v1}',
  变更请求: 'Change requests',
  变更请求标题: 'Change request title',
  创建变更请求: 'Create change request',
  '修订 {v0} · 作者 {v1}': 'Revision {v0} · Author {v1}',
  送审: 'Submit for review',
  取消订阅: 'Unsubscribe',
  订阅通知: 'Subscribe',
  历史合并预览与审核: 'Merge preview and review history',
  '{v0} · 策略 v{v1}': '{v0} · Policy v{v1}',
  三方合并预览: 'Three-way merge preview',
  整条记录: 'Whole record',
  '起点：{v0}': 'Base: {v0}',
  '来源：{v0}': 'Source: {v0}',
  '目标：{v0}': 'Target: {v0}',
  自定义: 'Custom',
  管理员: 'Admin',
  合并者: 'Merger',
  编辑者: 'Editor',
  审核者: 'Reviewer',
  只读成员: 'Viewer',
  '管理成员、权限与主干保护，并拥有合并者的全部能力':
    'Manage members, permissions and branch protection for main, plus everything a merger can do',
  '编辑、评论、审核，并能把修改合并到主干': 'Edit, comment and review, and merge changes into main',
  '编辑数据、推送自己的分支并送审，可以评论':
    'Edit data, push your own branches and submit them for review; can comment',
  '查看与评论，批准或退回修改，不能编辑': 'View and comment, approve or send back changes; cannot edit',
  只能查看: 'View only',
  会话已过期: 'Your session has expired',
  '未推送的修改只存在于此设备，不会丢失；联网并重新登录后继续':
    'Unpushed changes exist only on this device and will not be lost. Go online and sign in again to continue',
  当前离线: 'You are offline',
  '联网后可用；修改保留在此设备，联网后不会自动推送，需要再点一次「推送」':
    'Available once you are online. Changes stay on this device and are not pushed automatically; select “Push” again when online',
  联网后可用: 'Available once you are online',
  还没确认你在工作台的权限: 'Your permissions in the workbench are not confirmed yet',
  '联网后自动确认，确认后即可推送': 'They are confirmed automatically once you are online; then you can push',
  '你在工作台是{v0}，没有编辑权': 'You are {v0} in the workbench and cannot edit',
  需要修改时联系管理员: 'Ask an admin if you need to make changes',
  // 按角色显隐（ADMIN-US-242）：路由的门的无权访问页、授权未知的常驻说明与审核资格
  没有权限打开这个页面: "You don't have permission to open this page",
  '这个页面需要{v0}的角色。你当前是{v1}，可以请管理员调整你的角色':
    'This page needs the {v0} role. Your role is {v1}; ask an admin to change your role',
  '{v0}或{v1}': '{v0} or {v1}',
  还没取到你的权限: 'Your permissions have not loaded yet',
  '还没取到你在工作台的权限，联网后自动恢复，不需要刷新':
    'Your permissions in the workbench have not loaded yet. They load automatically once you are online; no need to reload',
  '还没取到你在工作台的权限：可以浏览，修改数据的入口都已关闭；联网后自动恢复':
    'Your permissions in the workbench have not loaded yet: you can browse, but everything that changes data is off until they load once you are online',
  你不在任何审批阶段的审核人名单里: 'You are not a reviewer in any approval stage',
  应用版本比工作台的数据旧: 'This app is older than the data in the workbench',
  '应用有更新，刷新页面后可用': 'An app update is available; reload the page to continue',
  工作台的数据还没升级到应用的版本: 'The data in the workbench has not been upgraded to this app version yet',
  '等部署方升级工作台，完成后自动恢复': 'Wait for the deployer to upgrade the workbench; it resumes automatically',
  '工作台的数据模式待升级，暂时只能浏览：部署方升级完成后自动恢复，未推送的修改会保留':
    'The workbench data schema is waiting for an upgrade, so you can only browse for now. It resumes automatically once the deployer finishes the upgrade; your unpushed changes are kept',
  '工作台的数据模式已升级，这个页面载入的还是旧版应用：刷新页面后可以拉取，未推送的修改会保留':
    'The workbench data schema has been upgraded but this page is still running the old app. Reload the page to pull; your unpushed changes are kept',
  '新版应用已打开过此设备上的工作台副本，这个页面还是旧版应用，只能浏览和推送：刷新页面后继续编辑，未推送的修改会保留':
    'A newer version of the app has opened the workbench copy on this device, and this page is still running the old one, so you can only browse and push. Reload the page to continue editing; your unpushed changes are kept',
  '另一个标签页已载入新版应用：请先刷新本页再继续编辑':
    'Another tab has loaded a newer version of the app. Reload this page before you continue editing',
  刷新页面: 'Reload page',
  正在推送: 'Pushing',
  正在拉取: 'Pulling',
  结束后可用: 'Available when it finishes',
  上一次发往云端的操作还没收到结果: 'The last operation sent to the cloud has not returned a result yet',
  '先确认它是否生效，或重试': 'Check whether it took effect, or retry',
  此分支已归档: 'This branch is archived',
  恢复分支后继续: 'Restore the branch to continue',
  '此分支已合并，不能再推送': 'This branch has been merged and cannot be pushed again',
  没有可推送的修改: 'There are no changes to push',
  保存修改后可推送: 'Save changes before pushing',
  已拉取: 'Pulled',
  服务暂时不可用: 'The service is temporarily unavailable',
  '推送没有完成：{v0}。修改仍保留在此设备，可以再推送一次':
    'Push did not finish: {v0}. Your changes are still on this device; you can push again',
  '拉取没有完成：{v0}。可以再拉取一次': 'Pull did not finish: {v0}. You can pull again',
  '拉取没有完成：{v0}': 'Pull did not finish: {v0}',
  '拉取已停止：{v0}。修改都在此设备，仍可继续编辑与推送；在「我的修改」页的需要处理里修复本机副本':
    'Pull stopped: {v0}. Your changes are safe on this device and you can keep editing and pushing; repair the local copy under Needs attention on the My changes page',
  推送与拉取: 'Push and pull',
  拉取: 'Pull',
  推送: 'Push',
  同步中: 'Syncing',
  '待推送 {v0} 条记录，待拉取尚未检查': '{v0} records to push, pull not checked yet',
  '待推送 {v0} 条记录，待拉取 {v1} 个版本': '{v0} records to push, {v1} versions to pull',
  '待拉取 {v1} 个版本，待推送 {v0} 条记录': '{v1} versions to pull, {v0} records to push',
  更多操作: 'More actions',
  检查更新: 'Check for updates',
  正在检查更新: 'Checking for updates',
  '有 {v0} 个待拉取的版本': '{v0} versions to pull',
  还读不到待拉取的版本数: 'The number of versions to pull is not available yet',
  '检查更新没有完成：{v0}。可以再检查一次': 'Checking for updates did not finish: {v0}. You can check again',
  '{v0}。{v1}': '{v0}. {v1}',
  '本机数据（未同步）': 'Local data (not synced)',
  新增后删除: 'Added then deleted',
  '推送到分支「{v0}」': 'Push to branch “{v0}”',
  '共 {v0} 条记录': '{v0} records in total',
  显示更多: 'Show more',
  推送后云端不留这条记录: 'The cloud keeps no copy of this record after pushing',
  没有字段差异: 'No field differences',
  字段差异: 'Field differences',
  '{v0} 的字段差异': 'Field differences of {v0}',
  '、': ', ',
  '；': '; ',
  '{v0}（{v1}）': '{v0} ({v1})',
  '{v0}：{v1} → {v2}': '{v0}: {v1} → {v2}',
  '{v0} {v1}': '{v0} {v1}',
  '推送结果未确认：{v0}。修改都在此设备，可以再推送一次':
    'The push result is unconfirmed: {v0}. The changes are on this device; you can push again',
  '推送没有完成：这条分支在另一台设备上已有新版本。修改都在此设备，可以在分支信息里「另存为新分支…」':
    'The push did not finish: this branch has a newer version from another device. The changes are on this device; you can use “Save as new branch…” in the branch details',
  '这些修改已互相抵消，没有要推送的内容': 'These changes cancel each other out; there is nothing to push',
  '上次没传完的修改已经在云端，这次没有再发送':
    'The changes from the last unfinished upload are already in the cloud; nothing was sent this time',
  '已推送 {v0} 项到分支「{v1}」，主干未变。{v2}': 'Pushed {v0} items to branch “{v1}”; main is unchanged. {v2}',
  '有未保存的输入：先在编辑界面里保存或取消，才能推送或切换分支':
    'Unsaved input: save or cancel it in the editor before pushing or switching branches',
  首次进入需要联网: 'The first visit needs a connection',
  需要重新登录验证: 'Sign in again to verify',
  载入失败: 'Loading failed',
  需要联网后重新登录: 'Connect to sign in again',
  当前: 'Current',
  说明已随上次存成的版本固定: 'The description was fixed when the version was saved',
  分支的起点不在主干的历史上: 'The branch base is not in the history of main',
  登记信息与云端的分支不一致: 'The registration does not match the branch in the cloud',
  生成合并预览并检查: 'Generate and check merge preview',
  最终合并预览: 'Final merge preview',
  '合并预览 {v0} · 主干保护修订号 {v1} · {v2}': 'Merge preview {v0} · protection revision {v1} · {v2}',
  '分支版本 {v0} · 主干版本 {v1} · 生成者 {v2}': 'Branch version {v0} · main version {v1} · generated by {v2}',
  当前版本: 'Current version',
  '已过期，必须重新生成并审核': 'Stale: generate and review a new merge preview',
  '未解决冲突：{v0} · 检查错误：{v1}': 'Unresolved conflicts: {v0} · Check errors: {v1}',
  字段: 'Field',
  合并前: 'Before merge',
  合并后: 'After merge',
  '查看记录 {v0}': 'View record {v0}',
  '当前查看记录：{v0}': 'Viewing record: {v0}',
  查看最终完整数据: 'View final data',
  '{v0}：{v1}/{v2} {v3}': '{v0}: {v1}/{v2} {v3}',
  已满足: 'Complete',
  待批准: 'Awaiting approval',
  审核或撤销理由: 'Review or dismissal reason',
  '退回修改：{v0} — {v1}': 'Sent back: {v0} — {v1}',
  撤销此阻塞意见: 'Dismiss this blocking review',
  审批阶段: 'Approval stage',
  批准当前合并预览: 'Approve current merge preview',
  退回修改: 'Send back',
  合并到主干: 'Merge into main',
  讨论: 'Discussion',
  讨论筛选: 'Filter threads',
  全部: 'All',
  必须处理: 'Required',
  未解决: 'Unresolved',
  我参与的: 'Participated',
  '{v0}{v1} · {v2}': '{v0}{v1} · {v2}',
  '必须处理 · ': 'Required · ',
  已解决: 'Resolved',
  历史位置: 'Historical position',
  评论已删除: 'Comment deleted',
  编辑我的评论: 'Edit my comment',
  保存评论: 'Save comment',
  删除评论: 'Delete comment',
  回复: 'Reply',
  发送回复: 'Send reply',
  重新打开讨论: 'Reopen thread',
  标记已解决: 'Resolve thread',
  新评论: 'New comment',
  '记录标识（留空为变更请求讨论）': 'Record ID (empty for change request discussion)',
  '字段名（可选）': 'Field name (optional)',
  提及成员: 'Mention member',
  不提及: 'No mention',
  发表评论: 'Post comment',
  查看: 'View',
  评论: 'Comment',
  审核: 'Review',
  合并: 'Merge',
  成员管理: 'Manage members',
  成员与权限: 'Members and permissions',
  移除成员: 'Remove member',
  邀请邮箱: 'Invitation email',
  '邀请链接（发送给目标邮箱用户）': 'Invitation link (share with the invited user)',
  邀请已创建: 'Invitation created',
  关闭: 'Close',
  创建邀请链接: 'Create invitation link',
  重发邀请: 'Resend invitation',
  撤销邀请: 'Revoke invitation',
  阶段名称: 'Stage name',
  等待前面所有阶段: 'Wait for all previous stages',
  '审核人 ID（逗号分隔，留空为所有审核者）': 'Reviewer IDs (comma-separated; empty allows all reviewers)',
  删除阶段: 'Remove stage',
  添加审批阶段: 'Add approval stage',
  新阶段: 'New stage',
  保存主干保护: 'Save branch protection for main',
  // 主干保护：三档与审批阶段配置（ADMIN-US-243）
  '不需要审核。修改推送到分支并发起变更请求后，由有合并权的成员直接合并到主干；仍要通过检查、解决冲突并处理退回修改':
    'No review needed. After changes are pushed to a branch and a change request is opened, a member with merge permission merges it straight into main. Checks, conflicts and send-backs still apply',
  '修改先推送到分支并送审，至少一名不是作者的审核者批准后，由有合并权的成员合并；仍要通过检查、解决冲突并处理退回修改':
    'Changes are pushed to a branch and submitted for review. Once at least one reviewer who is not the author approves, a member with merge permission merges them. Checks, conflicts and send-backs still apply',
  '按阶段审核：可以设置阶段名、所需人数、指定审核人与先后，全部阶段满足后由有合并权的成员合并；仍要通过检查、解决冲突并处理退回修改':
    'Review in stages: set each stage’s name, required approvals, designated reviewers and order. Once every stage is satisfied, a member with merge permission merges. Checks, conflicts and send-backs still apply',
  '离线时不能修改主干保护，联网后可用':
    'Branch protection for main cannot be changed offline. It works again once you are online',
  '决定修改怎样进入主干：三档里选一档；需要更细的规则时选「多级审批」并配置审批阶段':
    'Decides how changes reach main: pick one of the three levels; for finer rules choose “Multi-stage approval” and configure approval stages',
  '修订 {v0}': 'Revision {v0}',
  '保存被拒：主干保护已在别处被修改（现为修订 {v0}）。你没保存的修改还在，载入最新后可以在其上重新修改':
    'Save rejected: branch protection for main was changed elsewhere (now revision {v0}). Your unsaved changes are still here. Load the latest to edit on top of it',
  '主干保护已在别处被修改（现为修订 {v0}）。你没保存的修改还在，但直接保存会被拒绝；载入最新后可以在其上重新修改':
    'Branch protection for main was changed elsewhere (now revision {v0}). Your unsaved changes are still here, but saving them as they are will be rejected. Load the latest to edit on top of it',
  载入最新: 'Load latest',
  '没有成员能批准变更请求：这一档下变更请求都得不到批准':
    'No member can approve change requests: no change request can be approved at this level',
  '能批准变更请求的只有 {v0} 1 人，{v0} 自己发起的变更请求在这一档下没有人能批准':
    'Only {v0} can approve change requests, so nobody can approve the change requests {v0} opens at this level',
  '去「邀请成员」邀请审核者、合并者或管理员': 'Go to “Invite a member” to invite a reviewer, merger or administrator',
  '到「成员与权限」调整角色': 'Adjust roles in “Members and permissions”',
  改为无需审核: 'Switch to No review required',
  '至多 20 个审批阶段': 'At most 20 approval stages',
  阶段名不能为空: 'The stage name cannot be empty',
  所需人数: 'Required approvals',
  '人数须为 1～100 的整数': 'Must be a whole number from 1 to 100',
  '多级审批至少要有一个审批阶段；不需要审核时选「无需审核」':
    'Multi-stage approval needs at least one approval stage. Choose “No review required” when no review is needed',
  '只等待这些阶段：{v0}': 'Waits only for these stages: {v0}',
  '指定审核人（不选即所有有审核权的成员）': 'Designated reviewers (none selected means every member who can review)',
  '（已没有审核权：移除他或恢复他的审核权后才能保存）':
    '(can no longer review: remove them or restore their review permission before saving)',
  '（没有审核权）': '(cannot review)',
  '已离开的成员 {v0}': 'Member who left {v0}',
  '（移除后才能保存）': '(remove before saving)',
  '合格审核者 {v0} 人，少于所需的 {v1} 人：这一阶段凑不齐批准，仍可以保存':
    '{v0} eligible reviewers, fewer than the {v1} required: this stage cannot collect enough approvals. You can still save',
  '合格审核者恰好 {v0} 人：他们自己发起的变更请求在这一阶段凑不齐人数（不能审核自己的变更请求）':
    'Exactly {v0} eligible reviewers: change requests they open cannot collect enough approvals at this stage (nobody reviews their own change request)',
  '指定审核人里有已没有审核权或已离开的成员：移除他们或恢复审核权后才能保存':
    'Some designated reviewers can no longer review or have left: remove them or restore their review permission before saving',
  没有改动: 'No changes',
  '主干保护仍为「{v0}」，审批阶段的配置会更新':
    'Branch protection for main stays “{v0}”; the approval stage settings will be updated',
  '主干保护将由「{v0}」改为「{v1}」': 'Branch protection for main changes from “{v0}” to “{v1}”',
  '这份配置与「{v0}」相同，保存后显示为「{v0}」': 'These settings match “{v0}”, so it shows as “{v0}” after saving',
  '将被替换掉的阶段：{v0}': 'Stages to be replaced: {v0}',
  '{v0} 条进行中的变更请求的合并预览与已有批准会过期，之后由分支所有者或有合并权的成员重新生成合并预览':
    'The merge previews and approvals of {v0} open change requests will expire; the branch owner or a member with merge permission then regenerates each merge preview',
  没有进行中的变更请求受影响: 'No open change request is affected',
  保存后通知工作台的其他成员: 'Other workbench members are notified after saving',
  确认保存: 'Confirm and save',
  '主干保护需要联网才能查看与修改，联网后自动载入':
    'Branch protection for main needs a connection to view and change. It loads automatically once you are online',
  '上次在线读取于 {v0}': 'Last read online at {v0}',
  '所需人数 {v0}': 'Required approvals {v0}',
  '指定审核人 {v0} 人': '{v0} designated reviewers',
  不限审核人: 'Any reviewer',
  '第 {v0} 阶段：{v1}': 'Stage {v0}: {v1}',
  不等待其他阶段: 'Does not wait for other stages',
  主干保护已调整: 'Branch protection for main changed',
  '{v0} 把主干保护由「{v1}」改为「{v2}」（修订 {v3}）':
    '{v0} changed branch protection for main from “{v1}” to “{v2}” (revision {v3})',
  退出账号: 'Sign out',
  确认或重试上次请求: 'Confirm or retry previous request',
  邮箱验证码登录: 'Sign in with email code',
  邮箱: 'Email',
  验证码: 'Verification code',
  发送验证码: 'Send code',
  登录: 'Sign in',
  邀请链接: 'Invitation link',
  接受邀请: 'Accept invitation',
  邀请链接格式错误: 'Invalid invitation link',
  邀请已接受: 'Invitation accepted',
  空分支: 'Empty branch',
  分支名称: 'Branch name',
  名称不能为空: 'The name cannot be empty',
  '分支名称太长，请改短后再推送': 'The branch name is too long. Shorten it, then push again',
  主干: 'Main',
  '修改来自历史版本的恢复，推送后形成新的版本':
    'These changes come from restoring a past version; pushing creates a new version',
  '另存为新分支…': 'Save as new branch…',
  新分支名称: 'New branch name',
  '已保存的修改先存成版本，再另存为一条新分支；原分支与它的变更请求保持原来的云端版本，之后可以拉取跟随。':
    'Saved changes are first stored as a version, then saved as a new branch; the original branch and its change request keep their cloud version and can follow it after a pull.',
  '还没存成版本的修改会全部撤回，列表与表单回到这条分支上次存成的版本；已存成的版本不受影响。':
    'Changes not yet stored as a version are all reverted; lists and forms return to the last stored version of this branch. Stored versions are not affected.',
  '本机副本需要修复，修改没有丢': 'The local copy needs repair; your changes are not lost',
  // 本机副本自检与修复（ADMIN-US-236）：条目、遮罩、停用原因与轻修复「搬到新分支」
  本机副本需要修复: 'The local copy needs repair',
  '本机副本与云端对不上，需要重新载入': 'The local copy does not match the cloud and needs to be reloaded',
  '有 {v0} 条修改存到了不该存的位置，修改没有丢':
    '{v0} changes were saved to the wrong place; your changes are not lost',
  '有 {v0} 条修改存到了不该存的位置': '{v0} changes were saved to the wrong place',
  '本机副本与云端对不上，需要重新载入；将保留 {v0} 项未推送的修改，涉及分支：{v1}':
    'The local copy does not match the cloud and needs to be reloaded; {v0} unpushed changes will be kept, on branches: {v1}',
  '本机副本与云端对不上，需要重新载入；此设备没有未推送的修改':
    'The local copy does not match the cloud and needs to be reloaded; this device has no unpushed changes',
  '本机副本修复未完成：导出的修改仍在此设备上，修复完成之前不能编辑；点继续修复，结果与一次做完相同':
    'Local copy repair is unfinished: the exported changes are still on this device and editing is blocked until the repair completes; select Continue repair to finish with the same result as an uninterrupted repair',
  重新载入本机副本: 'Reload the local copy',
  继续修复: 'Continue repair',
  // 移除工作台副本的确认（ADMIN-US-268）
  '从云端重建只取回已推送的内容；未推送的修改只能凭导出的清单人工补回':
    'Rebuilding from the cloud only brings back pushed content; unpushed changes can only be re-entered by hand from the exported list',
  // 重新载入本机副本（ADMIN-US-236 步骤二）：修复对话框、预检、核对清单与 repairing 遮罩
  '此页面不能移除工作台副本，无法重新载入本机副本':
    'This page cannot remove the workbench copy, so the local copy cannot be reloaded',
  修复还没有做到核对这一步: 'The repair has not reached the review step yet',
  没有进行中的修复: 'There is no repair in progress',
  '重新载入要从云端取回数据：联网后再试': 'Reloading needs data from the cloud. Try again when online',
  '你已不是工作台的成员，不能从云端重新载入':
    'You are no longer a member of the workbench and cannot reload from the cloud',
  '还有结果不确定的请求：先在需要处理里确认结果，再重新载入':
    'Some requests have uncertain results. Confirm them in Needs attention first, then reload',
  '标签页「{v0}」有未保存的输入：先在那里保存或取消，再重新载入':
    'The tab "{v0}" has unsaved input. Save or cancel it there first, then reload',
  '先导出修改清单，再移除此设备上的工作台副本、从云端重新载入，最后把未推送的修改放回各自的分支。全程不改云端的数据。':
    'First the change list is exported, then the workbench copy on this device is removed and reloaded from the cloud, and finally your unpushed changes are put back on their branches. Nothing in the cloud is changed.',
  '正在导出修改清单…': 'Exporting the change list…',
  '正在检查能不能开始…': 'Checking whether the repair can start…',
  '正在移除并从云端重新载入本机副本…': 'Removing the local copy and reloading it from the cloud…',
  '正在放回未推送的修改…': 'Putting back unpushed changes…',
  '正在回到修复前的位置…': 'Returning to where you were before the repair…',
  已放回: 'Put back',
  已在云端: 'Already in the cloud',
  需核对: 'Needs review',
  已放弃: 'Discarded',
  稍后再修: 'Repair later',
  再试一次: 'Try again',
  '本机副本没有被移除。': 'The local copy was not removed.',
  '分支「{v0}」没有导出：它的本机副本已损坏，读不出来。先修复本机副本，再导出一次':
    'Branch “{v0}” was not exported: its local copy is damaged and cannot be read. Repair the local copy first, then export again',
  '读不出分支「{v0}」上未推送的修改，这些修改将无法保留':
    'Unpushed changes on branch "{v0}" cannot be read and will not be kept',
  放弃这条分支的修改: "Discard this branch's changes",
  '本机副本还没有被移除。逐条确认放弃之后才继续；取消不做任何改动。':
    'The local copy has not been removed yet. Confirm each discard to continue; cancelling changes nothing.',
  '没有编辑权时这 {v0} 项修改放不回原分支。可以放弃这些修改后继续（已下载的清单文件仍在），或取消、恢复编辑权后再修复':
    'Without edit permission these {v0} changes cannot be put back on their branch. Discard them and continue (the downloaded list stays), or cancel and repair after edit permission is restored',
  放弃这些修改后继续: 'Discard these changes and continue',
  '确认放弃这 {v0} 项修改？放弃之后不能恢复，只能凭清单文件人工补回':
    'Discard these {v0} changes? This cannot be undone; you can only re-enter them by hand from the list file',
  '将保留 {v0} 项未推送的修改，涉及分支：{v1}': '{v0} unpushed changes will be kept, on branches: {v1}',
  '此设备没有未推送的修改：只移除并从云端重新载入':
    'This device has no unpushed changes: the copy is only removed and reloaded from the cloud',
  '另有 {v0} 个标签页开着此工作台：修复期间它们会被遮住，完成后不刷新即恢复':
    '{v0} other tabs have this workbench open: they are covered during the repair and resume without reloading afterwards',
  '不会保留的本机状态：最近活动': 'Local state that is not kept: recent activity',
  开始重新载入: 'Start reloading',
  '已载入 {v0} / {v1} 个版本': 'Loaded {v0} / {v1} versions',
  '本机副本已修复，已回到修复前的位置': 'The local copy is repaired and you are back where you were',
  '还有需要核对的修改：逐条核对之后修复才完成':
    'Some changes need review: the repair finishes after you review each one',
  '仍需要这项修改时，到实体页手动改；这里不会自动写入':
    'If you still need this change, make it by hand on the entity page; nothing is written automatically here',
  我已核对: 'I have reviewed it',
  导出的改前: 'Exported before',
  导出的改后: 'Exported after',
  当前值: 'Current value',
  '（记录已不在）': '(record no longer exists)',
  本机副本修复未完成: 'The local copy repair is not finished',
  '导出的修改仍在此设备上；修复完成之前不能编辑。点继续修复，结果与一次做完相同':
    'The exported changes are still on this device; editing is blocked until the repair finishes. Continue the repair and the result is the same as finishing it in one go',
  '继续修复要从云端取回数据：联网后再试': 'Continuing the repair needs data from the cloud. Try again when online',
  '没有编辑权，修改放不回分支：重新载入本机副本时可以先导出再放弃':
    'Without edit permission, changes cannot be put back on a branch. When reloading the local copy, you can export them first and then discard them',
  '在「我的修改」页的需要处理里修复本机副本': 'Repair the local copy under Needs attention on the My changes page',
  '此浏览器不能保存修复进度，无法修复本机副本':
    'This browser cannot save repair progress, so the local copy cannot be repaired',
  主干镜像上已没有要搬的修改: 'There are no changes left to move on the local copy of main',
  没能读出要搬的修改: 'Could not read the changes to move',
  '云端下发的版本本机无法导入：应用更新后再拉取':
    'Versions from the cloud cannot be imported on this device. Update the app, then pull again',
  '找回 {v0}': 'Recovered {v0}',
  '把这 {v0} 条修改搬到新分支「{v1}」？搬完回到原来的位置；全程在此设备上完成，不需要联网':
    'Move these {v0} changes to the new branch “{v1}”? You return to where you were afterwards. This happens entirely on this device and needs no connection',
  '表单里未保存的输入将被放弃，不能恢复': 'Unsaved input in the form will be discarded and cannot be recovered',
  确认搬走: 'Move them',
  离开工作台: 'Leave the workbench',
  另一个标签页正在拉取: 'Another tab is pulling',
  另一个标签页正在切换分支: 'Another tab is switching branches',
  另一个标签页正在进入工作台: 'Another tab is entering the workbench',
  另一个标签页正在推送: 'Another tab is pushing',
  // 本页自己的推送段还没结束时本页又要推送（ADMIN-US-250）：锁是本页占着的，不写成另一个标签页
  本页正在推送: 'This tab is already pushing',
  // 本机副本修复占独占段（ADMIN-US-236）：拿不到锁时的说法与遮罩上的动作名
  另一个标签页正在修复本机副本: 'Another tab is repairing the local copy',
  本机副本修复: 'Repair the local copy',
  // 更新分支占独占段（ADMIN-US-256）：拿不到锁时的说法；遮罩上的动作名「更新分支」与分支菜单入口同一词条
  另一个标签页正在更新分支: 'Another tab is updating a branch',
  '另一个标签页已切换到分支：{v0}': 'Another tab switched to branch: {v0}',
  知道了: 'Got it',
  另一个标签页: 'Another tab',
  本页: 'This tab',
  '{v0}正在{v1}，结束后自动恢复': '{v0} is running: {v1}. This page resumes when it finishes',
  切换分支: 'Switch branches',
  '已进行 {v0} 秒': '{v0} seconds elapsed',
  '这张表单是在「{v0}」上打开的，另一个标签页已切到「{v1}」':
    'This form was opened on “{v0}”; another tab switched to “{v1}”',
  '切回「{v0}」': 'Switch back to “{v0}”',
  放弃输入并跟随: 'Discard input and follow',
  '放弃这张表单里未保存的输入，跟随到「{v0}」？放弃的输入不能恢复':
    'Discard the unsaved input in this form and follow to “{v0}”? Discarded input cannot be recovered',
  '刚才保存的记录（{v0} {v1}）存到了分支「{v2}」，保存没有回退':
    'The record you just saved ({v0} {v1}) was stored on branch “{v2}”. The save was not rolled back',
  '已拉取 {v0} 个主干版本': 'Pulled {v0} Main versions',
  已是最新: 'Already up to date',
  '合并：{v0}': 'Merged: {v0}',
  合并人: 'Merged by',
  作者: 'Author',
  '新增 {v0} 条、修改 {v1} 条、删除 {v2} 条记录': 'Records: {v0} added, {v1} changed, {v2} deleted',
  '还有 {v0} 个版本，可在历史里查看': '{v0} more versions are in the history',
  查看本次更新: 'Show updated records',
  '上次检查：{v0}': 'Last checked: {v0}',
  正在进入工作台: 'Opening the workbench',
  浏览器不支持: 'Browser not supported',
  '这条分支建在更新的主干版本上：先点「拉取」拉取 {v0} 个主干版本，再打开它':
    'This branch starts from a newer Main version: click “Pull” to pull {v0} Main versions first, then open it',
  '这条分支在另一台设备上推送了 {v0} 个版本，本机也有 {v1} 项云端没有的修改':
    'This branch got {v0} versions pushed from another device, and this device has {v1} changes that are not in the cloud',
  '下一步：用「另存为新分支…」把本机的内容另存成一条新分支，原分支随后再拉取就跟上云端':
    'Next: use “Save as new branch…” to keep what is on this device as a new branch; pulling again then brings the original branch up to date',
  '正在推送，结束后可以切换分支': 'A push is in progress; you can switch branches when it finishes',
  '正在拉取，结束后可以切换分支': 'A pull is in progress; you can switch branches when it finishes',
  已合并的分支只读: 'Merged branches are read-only',
  加载更早的分支: 'Load earlier branches',
  '新建分支…': 'New branch…',
  '改名…': 'Rename…',
  未取回: 'Not fetched',
  改名: 'Rename',
  保存名称: 'Save name',
  '当前有 {v0} 项未推送的修改，选择怎么处理': 'There are {v0} unpushed changes. Choose what to do with them',
  把这些修改带到新分支: 'Carry these changes to the new branch',
  留在原分支: 'Leave them on the current branch',
  '已推送分支上的修改不能带到新分支，可以留在原分支':
    'Changes on a pushed branch cannot be carried to a new branch; you can leave them on the original branch',
  已推送的分支不能在这里改名: 'A pushed branch cannot be renamed here',
  与我已有的分支重名: 'You already have a branch with this name',
  上次推送的结果尚未确认: 'The result of the last push is not confirmed yet',
  // 把已推送分支上的未推送修改带到新分支（ADMIN-US-273）：带不走时的说明与停用原因
  '上次推送的结果尚未确认，先重试或确认上次推送':
    'The result of the last push is not confirmed yet. Retry or confirm the last push first',
  '这些修改都没有带走，仍留在原分支上':
    'None of these changes were carried over; all of them stay on the original branch',
  '「{v0}」的修改依赖本分支已推送的内容': 'The change to “{v0}” depends on content already pushed on this branch',
  '「{v0}」的「{v1}」与本机主干不一致': '“{v1}” of “{v0}” differs from Main on this device',
  '「{v0}」与本机主干不一致': '“{v0}” differs from Main on this device',
  '可以改选「留在原分支」': 'You can choose “Leave them on the current branch” instead',
  '可以留在原分支，之后用「更新分支」处理': 'Leave them on the current branch, then resolve this with “Update branch”',
  没能把修改完整写到新分支: 'Could not write all of the changes to the new branch',
  '修改保存在此设备；推送后工作台有查看权的成员可以看到，合并后才进入主干':
    'Changes are saved on this device. After you push, members who can view the workbench can see them; they reach Main once merged',
  '已推送的版本成员可见；合并后才进入主干': 'Pushed versions are visible to members; they reach Main once merged',
  '当前位置：主干': 'Current position: Main',
  '分支：{v0}': 'Branch: {v0}',
  仅在此设备: 'Only on this device',
  已推送: 'Pushed',
  审核中: 'In review',
  '未推送 {v0}': 'Unpushed {v0}',
  '落后 {v0}': 'Behind {v0}',
  // 芯片的可访问名称（WCAG 2.5.3）：可见文字「Unpushed {v0}」「Behind {v0}」须原样出现在名称里，单位只能接在后面
  '未推送 {v0} 条记录': 'Unpushed {v0} records',
  '落后 {v0} 个主干版本': 'Behind {v0} Main versions',
  '{v0}的修改': 'Changes by {v0}',
  找回的修改: 'Recovered changes',
  '还没有分支：新建一条分支来修改数据': 'No branches yet: create one to change data',
  '同 ID 记录：{v0}；完整性或唯一性冲突：{v1}': 'Matching record IDs: {v0}; integrity or uniqueness conflicts: {v1}',
  '同 ID 记录将采用本机内容：{v0}': 'Local content will replace the record with the same ID: {v0}',
  取消: 'Cancel',
  历史与审计: 'History and audit',
  '{v0} 条审计事件': '{v0} audit events',
  加载更早的审计事件: 'Load earlier audit events',
  '正在加载…': 'Loading…',
  '父版本：{v0}': 'Parent version: {v0}',
  '通知（{v0} 条未读）': 'Notifications ({v0} unread)',
  '较早的变更请求 {v0}': 'Earlier change request {v0}',
  '{v0} · {v1}': '{v0} · {v1}',
  已读: 'Read',
  未读: 'Unread',
  '在线成员：{v0}': 'Online members: {v0}',
  暂无: 'None',
  '验证码已发送，请检查邮箱': 'Code sent. Check your email.',
  '验证码已过期或无效，请重新获取': 'The code has expired or is invalid. Request a new one.',
  邮箱地址无效: 'The email address is invalid',
  '发送过于频繁，请稍后再试': 'Codes are being sent too often. Try again later.',
  '请求过于频繁，请稍后再试': 'Too many requests. Try again later.',
  '登录失败，请稍后重试': 'Sign-in failed. Try again later.',
  '退出失败，请刷新页面后重试': 'Sign-out failed. Reload the page and try again.',
  '已另存为新分支，原分支与变更请求保持云端版本':
    'Saved as a new branch. The original branch and change request keep their cloud version.',
  '会话已过期，请联网登录': 'Session expired. Connect to sign in.',
  '会话已过期，请重新登录': 'Session expired. Sign in again.',
  '上次请求记录损坏，已清理': 'The saved request record was corrupted and has been cleared.',
  '工作台里的修改已锁定，请重新验证身份与权限':
    'Changes in the workbench are locked. Verify your identity and permissions again.',
  '先确认或重试上次请求，再执行新的云端变更':
    'Confirm or retry the previous request before making another server change.',
  '邀请无效或登录邮箱不匹配，请切换账号': 'Invalid invitation or mismatched email. Switch accounts and try again.',
  协作服务尚未配置或响应格式不正确: 'The collaboration service is not configured or returned an invalid response.',
  加载更早的版本: 'Load earlier versions',
  重新发送上次请求: 'Resend previous request',
  放弃上次请求: 'Discard previous request',
  '待上传版本已超过回执保留期，请核对云端版本后确认推送':
    'Unsent versions are older than the receipt retention period. Check the cloud version, then confirm the push.',
  工作台与应用标识不能包含冒号: 'Workbench and application IDs cannot contain a colon',
  身份校验必须且只能配置一种签名密钥: 'Configure exactly one token signing key source',
  签名密钥地址格式错误: 'The signing key URL is invalid',
  '使用 JWKS 校验令牌时必须配置签发者': 'Configure the token issuer when verifying with JWKS',
  审计归档规则至少要按天数或按条数之一: 'An audit archive rule needs an age in days, a per-workbench count, or both',
  审计归档策略的取值不合法: 'An audit archive policy setting is invalid',
  '读取工作台数据失败，请稍后重试': 'Could not read workbench data. Try again later',
  工作台副本配置不正确: 'The workbench database is not configured correctly',
  '已复制到分支，尚未推送': 'Copied into the branch; not pushed yet',
  '已放弃修改，分支回到上一个版本': 'Changes discarded; the branch is back at its last version',
  放弃修改: 'Discard changes',
  无法在本机建立分支: 'Could not create the branch on this device',
  先在编辑界面里保存或取消未保存的输入: 'Save or cancel the unsaved input in the editor first',
  '本机历史与服务端不一致，无法导入云端版本':
    'The local history does not match the server, so cloud versions cannot be imported',
  确认放弃: 'Discard',
  加载更早的变更请求: 'Load earlier change requests',
  加载更早的变更请求动态: 'Load earlier change request activity',
  加载更早的通知: 'Load earlier notifications',
  '给每名成员选一个角色，保存前会写明这次改动的后果；移除成员会立即撤销他在工作台的全部权限':
    'Choose a role for each member. The confirmation spells out what the change does. Removing a member immediately revokes all of their permissions in the workbench',
  成员: 'Member',
  角色: 'Role',
  操作: 'Actions',
  你: 'You',
  '{v0} 的权限：{v1}': '{v0} permission: {v1}',
  '{v0} 的角色': 'Role of {v0}',
  '我的角色：{v0}': 'My role: {v0}',
  角色未知: 'Role unknown',
  '自定义…': 'Custom…',
  自定义权限: 'Custom permissions',
  查看权限必须保留: 'View permission is always kept',
  保存: 'Save',
  '离线时不能修改成员与权限，联网后可用':
    'You are offline, so members and permissions cannot be changed. This works again once you are online',
  '工作台里至少要保留一名管理员（六项权限俱全），要先把另一名成员设为管理员':
    'The workbench must keep at least one administrator who holds all six permissions. Make another member an administrator first',
  '成员与权限需要联网，联网后自动载入名单':
    'Members and permissions need a connection. The list loads automatically once you are online',
  '已被其他管理员修改，显示的是最新角色，你的操作没有生效；你的选择还在，核对后可以重新保存':
    'Another administrator changed this member first. The latest role is shown and your change did not apply. Your selection is kept, so you can save it again after checking',
  '已被其他管理员修改，显示的是最新角色，你的操作没有生效':
    'Another administrator changed this member first. The latest role is shown and your change did not apply',
  修改角色: 'Change role',
  确认修改: 'Confirm change',
  '{v0} 的角色将从「{v1}」改为「{v2}」': 'The role of {v0} changes from “{v1}” to “{v2}”',
  '新的权限：{v0}': 'New permissions: {v0}',
  '{v0} 将失去工作台的全部权限，账号仍可登录':
    '{v0} loses all permissions in the workbench. Their account can still sign in',
  '{v0} 将不能编辑与推送；对方设备上未推送的修改会保留':
    '{v0} will no longer be able to edit or push. Changes not yet pushed from their device are kept',
  '{v0} 设备上未推送的修改不会上传，锁定保留在那台设备上':
    'Changes not yet pushed from the device of {v0} will not be uploaded; they stay locked on that device',
  '{v0} 已有的批准会失效': 'Approvals {v0} has already given become invalid',
  '{v0} 已有的批准会失效；之后改回原角色，原来的批准也不会恢复':
    'Approvals {v0} has already given become invalid, and switching back to the old role does not restore them',
  '{v0} 是阶段「{v1}」的指定审核人，改后该阶段还剩 {v2} 名合格审核者':
    '{v0} is a designated reviewer of the “{v1}” stage. After this change the stage has {v2} qualified reviewers left',
  '{v0} 是阶段「{v1}」的指定审核人，移除后该阶段还剩 {v2} 名合格审核者':
    '{v0} is a designated reviewer of the “{v1}” stage. After removal the stage has {v2} qualified reviewers left',
  '阶段「{v0}」不限审核人，改后该阶段还剩 {v1} 名合格审核者':
    'The “{v0}” stage accepts any reviewer. After this change it has {v1} qualified reviewers left',
  '阶段「{v0}」不限审核人，移除后该阶段还剩 {v1} 名合格审核者':
    'The “{v0}” stage accepts any reviewer. After removal it has {v1} qualified reviewers left',
  '该阶段需要 {v0} 人批准，将没有足够的人能批准':
    'This stage needs {v0} approvals, so not enough people will be able to approve',
  去调整审批阶段: 'Adjust approval stages',
  保存后你将不能再管理成员与主干保护:
    'After saving you will no longer be able to manage members or branch protection for main',
  名下没有进行中的分支与变更请求: 'There are no branches or change requests in progress under their name',
  '名下有 {v0} 条进行中的分支、{v1} 条进行中的变更请求（已合并的不计入），不会自动处置：变更请求可以由有合并权的成员在变更请求页关闭；这些分支可以由管理员移交给其他成员，处置之前保持原状、内容不丢':
    'They have {v0} branches and {v1} change requests in progress (merged ones are not counted). Nothing is handled automatically: a member with merge permission can close the change requests on the change requests page; an admin can hand these branches over to other members, and until then they stay as they are with their content intact',
  确认移除: 'Remove member',
  '把链接发给 {v0}；对方用这个邮箱登录后即可接受邀请，链接 7 天内有效。':
    'Send this link to {v0}; they can accept after signing in with that email. The link is valid for 7 days.',
  复制链接: 'Copy link',
  已复制: 'Copied',
  引用: 'Quote',
  已复制到剪贴板: 'Copied to clipboard',
  '浏览器不允许直接复制，已选中链接，请手动复制': 'The browser blocked copying. The link is selected; copy it manually',
  完成: 'Done',
  邀请成员: 'Invite a member',
  '为一个邮箱创建一次性邀请链接（7 天内有效）；对方用受邀邮箱登录后接受':
    'Create a one-time invitation link for an email (valid for 7 days); the invitee accepts after signing in with that email',
  授予权限: 'Permissions to grant',
  已接受: 'Accepted',
  已撤销: 'Revoked',
  已过期: 'Expired',
  待接受: 'Pending',
  邀请记录: 'Invitations',
  权限: 'Permissions',
  有效期至: 'Valid until',
  '第 {v0} 阶段': 'Stage {v0}',
  分支: 'Branch',
  通知: 'Notifications',
  在线: 'Online',
  离线: 'Offline',
  工作台: 'Workbench',
  还没有邀请记录: 'No invitations yet',
  '{v0} 人在线': '{v0} online',
  在线成员: 'Online members',
  '（你）': ' (you)',
  暂无成员在线: 'No one is online',
  '正在查看变更请求：{v0}': 'Viewing change request: {v0}',
  '正在查看记录：{v0}': 'Viewing record: {v0}',
  '在分支「{v0}」上': 'On branch “{v0}”',
  // 顶栏通知铃铛与待我审核（ADMIN-US-265）
  调整人: 'Changed by',
  原角色: 'Previous role',
  新角色: 'New role',
  原档: 'Previous level',
  新档: 'New level',
  离开者: 'Member who left',
  进行中的分支: 'Branches in progress',
  进行中的变更请求: 'Change requests in progress',
  '{v0} 条未读通知': '{v0} unread notifications',
  筛选通知: 'Filter notifications',
  '离线：显示的是 {v0} 读到的通知': 'Offline: showing notifications read at {v0}',
  联网后显示通知: 'Notifications appear once you are online',
  '正在读取待我审核的变更请求…': 'Loading change requests awaiting your review…',
  '正在读取变更请求…': 'Loading change requests…',
  '读取于 {v0}': 'Read at {v0}',
  没有待你审核的变更请求: 'No change requests are waiting for your review',
  变更请求分组: 'Change request groups',
  我发起的: 'Opened by me',
  你还没有发起过变更请求: 'You have not opened any change requests',
  还没有变更请求: 'No change requests yet',
  离线时无法显示在线成员: 'Online members are unavailable while offline',
  没有数据变化: 'No data changes',
  关闭提示: 'Dismiss',
  最大化: 'Maximize',
  还原: 'Restore',
  主干历史: 'Main history',
  '其他页面已改动这条分支：请重试': 'Another page changed this branch: try again',
  '恢复时新分支上已有修改，这是内部错误：请重试':
    'The new branch already had changes while restoring, which is an internal error: try again',
  '这个版本含有本应用不认识的数据：请改选其他版本，或在应用更新后再试':
    'This version contains data this app does not recognize: choose another version, or try again after the app is updated',
  '这个版本尚未拉取到此设备：先拉取再恢复':
    'This version has not been pulled to this device yet: pull first, then restore',
  '只能恢复到主干上的版本：分支上的版本不能恢复':
    'You can only restore to a version on main: versions on a branch cannot be restored',
  '这个版本尚未下载到此设备：先载入更早的历史再恢复':
    'This version has not been downloaded to this device yet: load earlier history first, then restore',
  '这就是此设备主干的最新版本，没有需要恢复的改动':
    'This is already the latest main version on this device; there is nothing to restore',
  '没有编辑权限，不能恢复': 'Without edit permission you cannot restore',
  '恢复到 {v0}': 'Restore to {v0}',
  '已恢复到新分支「{v0}」：{v1} 项修改，下一步是推送':
    'Restored to the new branch "{v0}": {v1} changes; next, push them',
  分支的版本: 'Branch versions',
  '这条分支上已推送的版本，新的在上；分支上的版本可以查看与对比，只能恢复到主干上的版本':
    'Pushed versions of this branch, newest first; versions on a branch can be viewed and compared, but you can only restore to a version on main',
  '每次合并都在主干上形成一个版本；可以把主干上的旧版本恢复成一条新分支上的修改，主干与历史都不会被改动':
    'Every merge creates a version on main; you can restore an earlier main version as changes on a new branch, and neither main nor its history changes',
  位置: 'Location',
  '历史需要联网读取：恢复联网后即可查看': 'History is read online: it can be viewed once you are back online',
  '当前离线：只显示本次已读到的内容': 'Offline: only what was already read in this session is shown',
  '当前离线：显示的是 {v0} 读到的内容；没读过的改动、更早的版本与对比需要联网':
    'Offline: showing what was read at {v0}; changes not read yet, earlier versions and comparisons need a connection',
  这条分支还没有已推送的版本: 'This branch has no pushed versions yet',
  '改了 {v0} 条记录': 'Changed {v0} records',
  尚未拉取到此设备: 'Not pulled to this device yet',
  '来自变更请求「{v0}」': 'From change request "{v0}"',
  '来自分支「{v0}」': 'From branch "{v0}"',
  没有新建分支的权限: 'You do not have permission to create branches',
  '已从这个版本新建分支「{v0}」': 'Created branch "{v0}" from this version',
  '分支上的版本不能作为起点：只能从主干上的版本新建分支':
    'A version on a branch cannot be a starting point: create branches from versions on main',
  '这个版本尚未拉取到此设备：先拉取再新建分支':
    'This version has not been pulled to this device: pull first, then create the branch',
  从此版本新建分支: 'New branch from this version',
  '新分支以「{v0}」为起点，不带任何修改；当前分支的修改留在原处，不会自动推送。':
    'The new branch starts at "{v0}" with no changes; changes on the current branch stay where they are and nothing is pushed automatically.',
  查看这个版本的完整数据: 'View all data of this version',
  需要联网才能读取这个版本的改动: 'Reading the changes of this version needs a connection',
  对比: 'Compare',
  '两个版本之间的差异超过上限：请选更近的两个版本':
    'The difference between the two versions exceeds the limit: choose two versions closer together',
  较早: 'Earlier',
  较晚: 'Later',
  '查看分支「{v0}」的版本': 'View versions of branch "{v0}"',
  '分支上的版本不能恢复：只能恢复到主干上的版本':
    'Versions on a branch cannot be restored: you can only restore to a version on main',
  恢复到此版本: 'Restore to this version',
  '会新建一条分支「{v0}」，数据恢复成这个版本时的样子':
    'Creates a new branch "{v0}" whose data is restored to how it was at this version',
  '会撤销这个版本之后 {v0} 个版本带来的改动': 'Undoes the changes brought by the {v0} versions after this one',
  '不改动主干与当前分支，历史一行不少': 'Main and the current branch stay unchanged, and no history is lost',
  '不会自动推送：恢复出的修改推送并合并后才进入主干':
    'Nothing is pushed automatically: the restored changes reach main only after they are pushed and merged',
  '此设备的主干落后云端 {v0} 个版本：恢复以此设备的主干为准':
    'Main on this device is {v0} versions behind the cloud: the restore is based on main on this device',
  先拉取: 'Pull first',
  恢复: 'Restore',
  '本分支「{v0}」的版本': 'Versions of this branch "{v0}"',
  '这条分支仅在此设备：推送后才有云端版本': 'This branch is only on this device: it has cloud versions after you push',
  还没有已推送的版本: 'No pushed versions yet',
  主干的版本: 'Main versions',
  此设备上还没有主干版本: 'No main versions on this device yet',
  在历史页查看: 'View in history',
  需要联网才能读取版本历史: 'Reading version history needs a connection',
  尚未拉取: 'Not pulled yet',
  两个版本不在同一条历史上: 'The two versions are not on the same history',
  还没有任何合并: 'Nothing has been merged yet',
  审计日志: 'Audit log',
  时间: 'Time',
  操作者: 'Actor',
  动作: 'Action',
  详情: 'Details',
  查看原文: 'View raw details',
  这个版本的改动: 'Changes in this version',
  '无需密码：用邮箱收到的验证码登录，在工作台里一起编辑、审核和合并数据':
    'No password needed: sign in with the code sent to your email to edit, review and merge data together in the workbench',
  '已识别邀请链接：用受邀邮箱登录后即可接受邀请':
    'Invitation link detected: sign in with the invited email to accept it',
  '6 位数字': '6-digit code',
  或: 'or',
  '正在连接认证服务…': 'Connecting to the sign-in service…',
  '离线时无法登录，联网后再试': 'You cannot sign in while offline. Try again once connected',
  暂时连不上认证服务: 'The sign-in service cannot be reached right now',
  重试: 'Retry',
  '订阅的变更请求有新动态、或有人在讨论里提及你时收到通知':
    'You get notified when a change request you follow changes or someone mentions you in a discussion',
  暂无通知: 'No notifications',
  '订阅一条变更请求，或等其他成员在讨论里提及你':
    'Subscribe to a change request, or wait for a teammate to mention you in a discussion',
  讨论里有新的意见或提及了你: 'New feedback or a mention in a discussion',
  讨论里有新的意见: 'New feedback in a discussion',
  你订阅的变更请求有新动态: 'A change request you follow has changed',
  未送审: 'Not submitted',
  待审核: 'In review',
  已关闭: 'Closed',
  已合并: 'Merged',
  选择一条变更请求查看详情: 'Select a change request to see its details',
  '分支推送之后，在「我的修改」页或分支菜单里送审；审核通过并通过检查后合并进主干。':
    'After a branch is pushed, submit it for review from My changes or the branch menu; it is merged into main once approved and checks pass.',
  '说明这次改了什么、为什么改': 'Describe what changed and why',
  '分支推送后发起，审核并通过检查后合并': 'Opened after a branch is pushed; merged once approved and checks pass',
  '还没有变更请求：分支推送之后，在「我的修改」页或分支菜单里送审':
    'No change requests yet: after a branch is pushed, submit it for review from My changes or the branch menu',
  '{v0} 发起 · 修订 {v1} · 目标：{v2} · 来源分支：{v3}':
    'Opened by {v0} · revision {v1} · target: {v2} · source branch: {v3}',
  检查全部通过: 'All checks passed',
  '有 {v0} 处冲突尚未处理：在「数据变更」里选择处理方式后重新生成合并预览':
    '{v0} conflicts are unresolved: choose how to resolve them under Data changes, then regenerate the merge preview',
  '按共同起点、来源与目标三个版本预览合并结果；有冲突时逐项选择处理方式，再生成合并预览并检查':
    'Preview the merge from the base, source and target versions; resolve each conflict, then generate and check the merge preview',
  '没有冲突：可以直接生成合并预览': 'No conflicts: you can generate the merge preview directly',
  '最终合并预览 {v0}': 'Final merge preview {v0}',
  查看记录: 'Go to record',
  '（不指定）': '(none)',
  审核与合并: 'Review and merge',
  尚未生成最终合并预览: 'No final merge preview yet',
  '没有审批阶段：仍要通过检查，且没有冲突与阻塞意见':
    'No approval stages: checks must still pass with no conflicts or blocking feedback',
  写给作者与其他审核者: 'Visible to the author and other reviewers',
  编辑: 'Edit',
  回复这条讨论: 'Reply to this discussion',
  没有符合筛选的讨论: 'No discussions match this filter',
  '对这条变更请求、某条记录或某个字段发表意见': 'Comment on this change request, a record or a field',
  批准: 'Approved',
  初始化工作台: 'Initialized workbench',
  创建邀请: 'Created invitation',
  更新成员权限: 'Updated member permissions',
  更新主干保护: 'Updated branch protection for main',
  登记数据模式: 'Registered data schema',
  新建分支: 'New branch',
  推送版本: 'Pushed versions',
  更改变更请求状态: 'Changed change request status',
  生成合并预览: 'Generated merge preview',
  撤销阻塞意见: 'Dismissed blocking feedback',
  回复讨论: 'Replied to discussion',
  编辑评论: 'Edited comment',
  处理讨论: 'Resolved or reopened discussion',
  阅读通知: 'Read notification',
  是: 'Yes',
  否: 'No',
  暂无记录: 'No records',
  查看变更请求: 'View change request',
  '已从当前地址读取邀请链接，确认后点「接受邀请」':
    'The invitation link was read from the current address. Check it and click Accept invitation',
  我的分支: 'My branches',
  '例如：采购电脑': 'e.g. Buy laptops',
  只读: 'Read-only',
  '同 ID 记录 {v0} 条': '{v0} with the same ID',
  '冲突 {v0} 条': '{v0} conflicts',
  '你已不是工作台的成员，工作台里的修改已锁定': 'You are no longer a member of the workbench; its changes are locked',
  首次使用需要联网登录: 'Connect to sign in the first time',
  '账号：{v0}': 'Account: {v0}',
  已登录: 'Signed in',
  '离线 · 使用上次验证过的身份': 'Offline \u00b7 using the identity verified last time',
  '无需密码：用邮箱收到的验证码登录，登录后直接进入工作台':
    'No password needed: sign in with the code sent to your email and go straight to the workbench',
  '登录不会上传本机数据。工作台里的修改在会话确认前保持锁定。':
    'Signing in does not upload local data. Changes in the workbench stay locked until your session is confirmed.',
  去登录: 'Sign in',
  '登录状态已失效或已退出，重新登录后回到这里。':
    'You signed out or your session expired. Sign in again to come back here.',
  协作: 'Collaboration',
  设置: 'Settings',
  回到工作台: 'Back to the workbench',
  '这些数据只在此设备上，不会进入工作台，其他成员也看不到。':
    'This data stays on this device only — it never enters the workbench, and other members cannot see it.',
  先登录: 'Sign in first',
  进入工作台: 'open the workbench',
  '正在载入工作台…': 'Loading the workbench…',
  '此设备第一次进入工作台，正在载入主干；载入完成之前不显示记录':
    'This device is opening the workbench for the first time and is loading main; records appear once loading finishes',
  载入已暂停: 'Loading paused',
  载入没有完成: 'Loading did not finish',
  '已载入 {v0} 个版本': 'Loaded {v0} versions',
  '已载入 {v0} / 共 {v1} 个版本': 'Loaded {v0} of {v1} versions',
  需要联网: 'Online connection required',
  '这个页面的内容从云端读取，离线时不发请求；恢复联网后即可查看。实体页离线照常可用。':
    'This page is read from the cloud, so no requests are sent while offline; it is available again once you are back online. Entity pages keep working offline.',
  '离线页面缓存失败：离线时可能打不开页面，在线使用不受影响':
    'Pages could not be saved for offline use: pages may not open while offline. Online use is not affected',
  '恢复联网后点「重试」，从已载入的版本继续':
    'Once you are back online, select Retry to continue from the versions already loaded',
  另一个标签页的首次载入已中断: 'The first load in another tab was interrupted',
  '此设备的存储空间不足，载入停在这里：释放此设备的存储空间后点「重试」，从已载入的版本继续':
    'This device is out of storage space, so loading stopped here. Free up storage on this device, then select Retry to continue from the versions already loaded',
  '正在进入工作台…': 'Opening the workbench…',
  登录后进入工作台: 'Sign in to open the workbench',
  '上次请求还没有得到确认：可以按原请求确认结果或重试':
    'Your last request has not been confirmed yet: confirm its result or retry it with the original request',
  '上次请求已超过回执保留期，无法确认是否已生效，请核对工作台状态后重新发送或放弃':
    'Your last request is past the receipt retention period and its result cannot be confirmed. Check the workbench, then resend or discard it',
  我的修改: 'My changes',
  // 「我的修改」页（ADMIN-US-231）
  历史: 'History',
  需要处理: 'Needs attention',
  没有需要处理的事项: 'Nothing needs attention',
  '出路：{v0}': 'Ways forward: {v0}',
  还没有检查过更新: 'Not checked for updates yet',
  未推送的修改: 'Unpushed changes',
  没有未推送的修改: 'No unpushed changes',
  '保存的修改会列在这里，推送之前可以逐条核对': 'Saved changes appear here so you can review them before pushing',
  '你在工作台是{v0}，不能修改数据': 'You are {v0} in this workbench and cannot change data',
  '你现在是{v0}，修改保留在此设备；恢复编辑权后可以推送':
    'You are now {v0}. Your changes stay on this device and can be pushed once your edit permission is restored',
  修改详情: 'Change details',
  '选一条修改，查看字段的改前与改后': 'Select a change to see each field before and after',
  这条记录在上次未完成上传的版本里也有修改: 'This record also has changes in the version that did not finish uploading',
  '打开这条记录所在的实体页，只看这一条': 'Open the entity page filtered to this record',
  改前: 'Before',
  改后: 'After',
  返回: 'Back',
  返回列表: 'Back to list',
  继续载入: 'Load more',
  上次未完成上传的版本: 'Versions that did not finish uploading',
  '上次的推送已超过自动重试期限，请先核对云端版本；重试即按原请求再发一次':
    'The last push is past the automatic retry period. Check the cloud versions first; retrying sends the original request again',
  '存成于 {v0} · {v1} 条记录': 'Saved {v0} · {v1} records',
  '还没存成版本的修改会全部撤回，列表与表单回到这条分支上次存成的版本；放弃后不能恢复。':
    'All changes not yet saved as a version are reverted, and lists and forms return to the last version of this branch. This cannot be undone.',
  '将丢失 {v0} 条记录的修改：': 'Changes to {v0} records will be lost:',
  '（在上次未完成上传的版本里另有修改，放弃后仍计入待推送）':
    ' (also changed in the version that did not finish uploading; still counted as unpushed after discarding)',
  '上次未完成上传的版本不受影响，仍计入待推送':
    'Versions that did not finish uploading are not affected and still count as unpushed',
  '清单在你核对之后有变化，已换成最新的修改；核对后再点一次推送':
    'The list changed after you reviewed it and now shows the latest changes. Review it, then push again',
  推送说明: 'Push description',
  待拉取的版本: 'Versions to pull',
  当前分支: 'Current branch',
  '当前离线：显示的是离线前检查到的结果': 'Offline: showing what was found before going offline',
  '当前离线，联网后可以查看待拉取的版本': 'Offline. Go online to see the versions to pull',
  '已恢复联网，修改没有自动推送': 'Back online. Your changes were not pushed automatically',
  '当前分支「{v0}」有 {v1} 项修改待推送': 'Branch “{v0}” has {v1} changes waiting to be pushed',
  '主干有 {v0} 个新版本待拉取': 'Main has {v0} new versions to pull',
  '有 {v0} 个新版本待拉取': '{v0} new versions to pull',
  需要联网才能取回这条分支: 'Go online to fetch this branch',
  需要联网重新验证身份后才能打开这条分支: 'Go online to verify your identity again before opening this branch',
  需要联网才能另存为新分支: 'Go online to save as a new branch',
  '没有编辑权，不能另存为新分支': 'Without edit permission you cannot save as a new branch',
  '另有 {v0} 个更早的版本': '{v0} earlier versions not shown',
  还有更早的版本: 'There are earlier versions',
  版本详情: 'Version details',
  '选一个待拉取的版本，查看它的说明、人物与时间': 'Select a version to pull to see its description, person and time',
  版本标识: 'Version ID',
  推拉记录: 'Push and pull log',
  '本机最近 20 轮推送、拉取与检查更新，最新的在前':
    'The last 20 pushes, pulls and update checks on this device, newest first',
  '还没有推送、拉取或检查更新的记录': 'No pushes, pulls or update checks yet',
  成功: 'Succeeded',
  失败: 'Failed',
  '{v0} 条记录': '{v0} records',
  '{v0} 个版本': '{v0} versions',
  审计: 'Audit',
  主干保护: 'Main protection',
  还不是成员: 'Not a member yet',
  '这里是成员共享的工作台，需要由工作台的管理员邀请加入：把收到的邀请链接粘贴到下面即可加入。登录不会自动成为管理员。':
    'This is a workbench shared by its members. A workbench administrator has to invite you: paste the invitation link you received below to join. Signing in does not make you an administrator.',
  '修改已保存在此设备的一条分支上（分支芯片显示它的名字），推送之前只有你能看到':
    'Your change is saved on a branch on this device (the branch chip shows its name). Only you can see it until you push.',
  '已推送到云端的同一条分支，工作台的成员现在可以看到；送审并合并进主干后才成为正式数据':
    'Pushed to the same branch in the cloud; workbench members can see it now. It becomes official data once it is submitted for review and merged into main.',
  '已推送到云端的同一条分支，工作台的成员现在可以看到；请求合并、由有合并权的成员合并进主干后才成为正式数据':
    'Pushed to the same branch in the cloud; workbench members can see it now. It becomes official data once you request a merge and a member who can merge merges it into main.',
  '已推送到云端的同一条分支，工作台的成员现在可以看到；合并到主干后才成为正式数据':
    'Pushed to the same branch in the cloud; workbench members can see it now. It becomes official data once you merge it into main.',
  '这些是已进入主干的修改，拉取不会覆盖你未推送的修改':
    'These are changes already in main. Pulling never overwrites your unpushed changes.',
  无权访问: 'No access',
  '你已不是这个工作台的成员，此设备上的工作台副本已锁定。':
    'You are no longer a member of this workbench. The workbench copy on this device is locked.',
  '此设备还没有完成工作台的首次载入，联网后再进入。':
    'This device has not finished loading the workbench for the first time. Go online to open it.',
  '工作台在此设备上的数据已锁定：联网登录同一账号、确认仍是成员后解锁。':
    'The workbench data on this device is locked. Sign in to the same account online and confirm your membership to unlock it.',
  '这个浏览器缺少多标签页协调所需的能力（Web Locks），无法进入工作台。请换用较新的浏览器。':
    'This browser lacks the multi-tab coordination the workbench needs (Web Locks). Use a newer browser.',
  '工作台的首次载入没有完成，此设备上不显示载入了一半的数据。可以重试。':
    'The first load of the workbench did not finish. Partially loaded data is not shown on this device. You can retry.',
  粘贴工作台管理员发来的邀请链接: 'Paste the invitation link from a workbench administrator',
  接受工作台邀请: 'Accept a workbench invitation',
  '邀请链接由工作台管理员创建，只对受邀邮箱有效；接受后即进入工作台':
    'Invitation links are created by workbench administrators and work only for the invited email. Accepting opens the workbench',
  // 成员与邀请改走平台的 RPC（ADMIN-US-290 阶段 M）：平台拒绝了这次请求、原因不在已知的说明里（函数没有执行权、平台改了说明）
  '操作没有完成：服务端拒绝了这次请求，原因不明，请联系管理员':
    'The action did not complete: the server refused the request for an unknown reason. Contact an administrator',
  // 成员与邀请动作的结果不确定、重读之后仍核对不出（ADMIN-US-290 阶段 M）：没有待确认记录，用户按原参数重试
  '结果未确认：重新读取之后仍看不出这次修改是否已生效，可以重试':
    'Result not confirmed: reloading still does not show whether this change took effect. You can retry',
  // 邀请：按角色、落地卡片一键加入（ADMIN-US-245）
  '邀请已失效，请管理员重新邀请': 'This invitation is no longer valid. Ask an administrator to invite you again',
  '邀请已过期，请管理员重发邀请': 'This invitation has expired. Ask an administrator to resend it',
  '邀请已被拒绝，如需加入请管理员重发邀请': 'This invitation was declined. To join, ask an administrator to resend it',
  邀请只能授予五个预设角色之一: 'An invitation can only grant one of the five preset roles',
  '对方已是工作台成员，要改角色请在「成员与权限」页调整':
    'This person is already a workbench member. To change their role, use “Members and permissions”',
  '正在查看邀请…': 'Checking the invitation…',
  '这份邀请已过期，请管理员重发邀请': 'This invitation has expired. Ask an administrator to resend it',
  '过期的邀请不能加入，也不能拒绝。': 'An expired invitation can be neither accepted nor declined.',
  '这份邀请已被拒绝，如需加入请管理员重发邀请':
    'This invitation was declined. To join, ask an administrator to resend it',
  '拒绝之后不会成为工作台的成员。': 'Declining does not make you a member of the workbench.',
  '这份邀请已失效，请管理员重新邀请': 'This invitation is no longer valid. Ask an administrator to invite you again',
  '失效的邀请不能加入，也不能拒绝。': 'An invalid invitation can be neither accepted nor declined.',
  查看邀请需要联网: 'Viewing an invitation needs a connection',
  '联网后会自动显示这份邀请，不会消耗它。':
    'The invitation appears automatically once you are online. It is not used up.',
  邀请人: 'Invited by',
  这份邀请的角色: 'Role in this invitation',
  '拒绝后这份邀请作废，需要管理员重发才能再加入。':
    'Declining voids this invitation. An administrator has to resend it before you can join.',
  确认拒绝: 'Confirm decline',
  加入: 'Join',
  拒绝: 'Decline',
  '邀请你加入工作台「{v0}」': 'You are invited to join the workbench “{v0}”',
  '你已是工作台「{v0}」的成员': 'You are already a member of the workbench “{v0}”',
  '当前角色：{v0}。这份邀请不会改变你的角色。': 'Your current role is {v0}. This invitation does not change your role.',
  '这份邀请无效，或不属于当前登录的邮箱': 'This invitation is invalid or does not belong to the signed-in email',
  '可以换用受邀的邮箱登录，或向发来链接的人索取最新的邀请链接。':
    'Sign in with the invited email, or ask whoever sent the link for the latest invitation link.',
  换用其他账号: 'Use another account',
  '没能确认是否已加入工作台，请重试；重试不会重复加入。':
    'We could not confirm whether you joined the workbench. Retry; retrying never joins twice.',
  '没能确认是否已拒绝这份邀请，请重试；重试只会拒绝一次。':
    'We could not confirm whether the invitation was declined. Retry; retrying declines it only once.',
  '暂时读不到这份邀请，请重试。': 'The invitation cannot be read right now. Retry.',
  结果未确认: 'Result not confirmed',
  查看邀请: 'View invitation',
  '这份邀请是升级前发出的自定义权限组合，重发时须改选一个角色':
    'This invitation was issued before the upgrade with a custom set of permissions. Pick a role to resend it',
  '对方已是成员，可以撤销这份邀请': 'The invitee is already a member. You can revoke this invitation',
  已拒绝: 'Declined',
  '每份邀请的角色与状态；明文链接只在创建或重发之后显示一次，这里不能再次显示':
    'Each invitation’s role and status. The link is shown once, right after creating or resending, and cannot be shown again here',
  '重发邀请：选择角色': 'Resend invitation: choose a role',
  '{v0} 邀请你加入工作台「{v1}」，角色是{v2}。\n打开链接查看并加入：{v3}\n链接在 {v4} 前有效，须用受邀邮箱登录（{v5}）。':
    '{v0} invited you to join the workbench “{v1}” as {v2}.\nOpen the link to review and join: {v3}\nThe link is valid until {v4}. Sign in with the invited email ({v5}).',
  邀请已生效: 'Invitation already created',
  '没能确认邀请是否已创建，请重试；重试不会重复创建。':
    'We could not confirm whether the invitation was created. Retry; retrying never creates it twice.',
  '邀请已经创建，但链接没能显示出来。请在「邀请记录」里点「重发邀请」生成新链接。':
    'The invitation was created, but its link could not be shown. Open “Invitations” and choose “Resend invitation” to generate a new link.',
  '把链接发给 {v0}；对方用受邀邮箱登录后，在落地卡片上加入或拒绝。链接 7 天内有效，关闭这个对话框后不能再显示。':
    'Send the link to {v0}. After signing in with the invited email they can join or decline on the invitation card. The link is valid for 7 days and cannot be shown again once this dialog is closed.',
  邀请文案: 'Invitation text',
  '浏览器不允许直接复制，已选中文字，请手动复制':
    'The browser does not allow copying directly. The text is selected; copy it manually',
  复制邀请文案: 'Copy invitation text',
  '为一个邮箱选一个角色并创建一次性邀请链接（7 天内有效）；对方用受邀邮箱登录后，在落地卡片上加入或拒绝':
    'Pick a role for one email and create a one-time invitation link (valid for 7 days). After signing in with the invited email, they join or decline on the invitation card',
  '不能授予自己没有的权限：{v0}': 'You cannot grant permissions you do not have: {v0}',
  '默认角色是{v0}（主干保护为「{v1}」），可以改选':
    'The default role is {v0} (main protection: {v1}). You can change it',
  '默认角色是{v0}（主干保护为「{v1}」），你没有{v2}，所以改为{v3}':
    'The default role is {v0} (main protection: {v1}), but you do not have {v2}, so {v3} is preselected',
  前往成员表里的这一行: 'Go to this row in the member table',
  查看权: 'View permission',
  编辑权: 'Edit permission',
  评论权: 'Comment permission',
  审核权: 'Review permission',
  合并权: 'Merge permission',
  成员管理权: 'Member management permission',
  无需审核: 'No review required',
  需要审核: 'Review required',
  多级审批: 'Multi-stage approval',
  '离线时不能创建、重发与撤销邀请，联网后可用':
    'Invitations cannot be created, resent or revoked offline. They work again once you are online',
  邀请被拒绝: 'Invitation declined',
  '受邀人拒绝了这份邀请，可以在「邀请记录」里重发':
    'The invitee declined this invitation. You can resend it from “Invitations”',
  拒绝邀请: 'Declined invitation',
  '粘贴邀请链接后会显示这份邀请的内容，由你决定加入或拒绝；邀请只对受邀邮箱有效':
    'Paste an invitation link to see what it offers, then decide whether to join or decline. An invitation only works for the invited email',
  // 需要处理：分叉、结果不确定与会话过期（ADMIN-US-232）
  放弃本机修改并跟上: 'Discard local changes and catch up',
  确认结果: 'Confirm result',
  重新发送: 'Resend',
  放弃: 'Discard',
  '云端新版本：{v0}': 'New version in the cloud: {v0}',
  '当前离线。联网后可用；离线时不会发出请求':
    'You are offline. Available once you are online; nothing is sent while offline',
  技术详情: 'Technical details',
  评论的修改: 'Comment edit',
  讨论的处理: 'Discussion resolution',
  审核结论: 'Review decision',
  审核结论的撤销: 'Review dismissal',
  成员的修改: 'Member change',
  主干保护的修改: 'Branch protection change',
  数据模式的修改: 'Data schema change',
  撤回邀请: 'Invitation revocation',
  变更请求的状态修改: 'Change request status change',
  合并预览的生成: 'Merge preview generation',
  登记分支: 'Branch registration',
  云端操作: 'Cloud operation',
  错误码: 'Error code',
  幂等键: 'Idempotency key',
  '{v0}已超过可自动确认的期限，结果无法确认：核对云端后重新发送，或放弃（版本仍留在此设备）':
    '{v0}: past the automatic confirmation window, so the result cannot be confirmed. Check the cloud, then resend or discard (the version stays on this device)',
  '{v0}已超过可自动确认的期限，结果无法确认：重新发送可能重复生效，先核对云端现状':
    '{v0}: past the automatic confirmation window, so the result cannot be confirmed. Resending may apply it twice, so check the cloud first',
  '服务端没有收到这次{v0}：可以按原请求重试':
    'The server never received this request ({v0}). You can retry the original request',
  '{v0}还没收到结果：可能已生效，也可能没有送到。确认结果，或按原请求重试':
    'No result yet for {v0}: it may have taken effect, or it may not have arrived. Confirm the result, or retry the original request',
  '核对上次请求的结果时连不上服务端：这次没有发出，本机什么都没改':
    'Could not reach the server to check the previous request: nothing was sent and nothing changed on this device',
  '网络中断：没有收到服务端的回应，可以按原请求重试':
    'Network interrupted: no response from the server. You can retry the original request',
  '网络中断：请求没有送到，联网后可以重试':
    'Network interrupted: the request did not get through. You can retry once you are online',
  '操作没有完成：发生了未预期的错误，可以再试一次':
    'The operation did not finish because of an unexpected error. You can try again',
  '有两条「{v0}」的「{v1}」重复，没有写进此设备，再试一次也没有用：先把其中一条改成别的取值（已经在主干里的，改好之后要合并到主干），再回来继续。此设备上的修改都还在':
    'Two “{v0}” records have the same “{v1}”, so nothing was written to this device and trying again will not help: change one of them first (if they are already in main, merge the change into main), then come back. The changes on this device are all still here',
  '推送没有完成：已推送 {v0} 批，还剩 {v1} 批（{v2}）。修改都在此设备，联网后再点推送从剩下的批次继续':
    'Push not finished: {v0} batches pushed, {v1} remaining ({v2}). Your changes are safe on this device; push again once online to continue with the remaining batches',
  '推送没有完成：已推送 {v0} 批，还剩 {v1} 批（{v2}）。修改都在此设备，核对之后再推送一次':
    'Push not finished: {v0} batches pushed, {v1} remaining ({v2}). Your changes are safe on this device; review them, then push again',
  '第 {v0} 批，共 {v1} 批': 'Batch {v0} of {v1}',
  数据模式只由部署登记: 'The data schema is registered only by the deployment',
  '回执缺少 Admin 结果': 'The receipt is missing the Admin result',
  '请求没有写明是哪一种 Admin 操作，或写的与它不符':
    "The request doesn't say which Admin operation it is, or names one that doesn't match",
  '这个操作不能直接向平台发送，请在工作台里进行':
    "This operation can't be sent to the platform directly. Do it in the workbench",
  工作台不存在: 'Workbench not found',
  '工作台已登记这个编号的数据模式，内容与这份清单不同':
    'The workbench already has this data schema version registered with different content',
  '有一条修改超过单次推送的上限（约 {v0} KiB，最多 {v1} KiB），这次没有推送；修改都在此设备':
    'One change exceeds the push limit (about {v0} KiB, at most {v1} KiB). Nothing was pushed; your changes are safe on this device',
  '「{v0}」的「{v1}」有 {v2} 个字符，最多 {v3} 个：改短之后再试；修改都在此设备':
    '“{v1}” of “{v0}” has {v2} characters; the limit is {v3}. Shorten it and try again. Your changes are safe on this device',
  '「{v0}」的「{v1}」里有云端存不下的字符：重新填写这一项之后再试；修改都在此设备':
    '“{v1}” of “{v0}” contains characters the cloud cannot store. Enter it again and retry. Your changes are safe on this device',
  '「{v0}」的「{v1}」原来的内容云端收不下（最多 {v2} 个字符），对它的修改推送不上去：请联系管理员处理云端原来的内容；修改都在此设备':
    'The original “{v1}” of “{v0}” is not accepted by the cloud (at most {v2} characters), so changes to it cannot be pushed. Ask an admin to fix the original content in the cloud. Your changes are safe on this device',
  '「{v0}」的「{v1}」用了这批修改里另一条记录让出来的取值，之前存成的版本因此放不回待推送的清单：先把它改成别的取值再试，推送之后可以改回来；修改都在此设备':
    'The “{v1}” of “{v0}” reuses a value that another record in these changes gave up, so the earlier versions cannot be put back in the list to push. Change it to a different value and try again; you can change it back after pushing. Your changes are safe on this device',
  '这批修改里有「{v0}」的「{v1}」与另一条记录重复，之前存成的版本因此放不回待推送的清单：先把其中一条改成别的取值再试；修改都在此设备':
    'In these changes, the “{v1}” of a “{v0}” record repeats that of another record, so the earlier versions cannot be put back in the list to push. Change one of them to a different value and try again; your changes are safe on this device',
  '版本说明里有云端存不下的字符：重新填写之后再试；修改都在此设备':
    'The version message contains characters the cloud cannot store. Enter it again and retry. Your changes are safe on this device',
  '版本说明有 {v0} 个字符，最多 {v1} 个：改短之后再试；修改都在此设备':
    'The version message has {v0} characters; the limit is {v1}. Shorten it and try again. Your changes are safe on this device',
  '之前存成的版本里有云端存不下的内容，推送不上去：修改已放回待推送的清单，改好之后再推送':
    'An earlier version contains content the cloud does not accept, so it cannot be pushed. Its changes are back in the list to push: fix them, then push again',
  '服务端没有收到上次的{v0}：修改仍在这条分支上，这次照常发出':
    'The server never received the last {v0}. Your changes are still on this branch, and this request goes ahead',
  '这条分支的更新结果还没确认：先在「我的修改」页的需要处理里确认结果或重试':
    'The result of updating this branch is not confirmed yet. First confirm the result or retry it under Needs attention on the My changes page',
  '这条分支之前的版本已另存为新分支：之后的修改请新建分支时选「把这些修改带到新分支」带走':
    'The earlier versions of this branch were already saved as a new branch. To move the changes made since then, create a branch and choose “Carry these changes to the new branch”',
  '这条分支只有一部分版本已另存为新分支，其余的不能再另存、也带不走：请在新分支上重做，再放弃这条分支上的修改':
    'Only some versions of this branch were saved as a new branch. The rest cannot be saved again or carried over. Redo them on the new branch, then discard the changes on this one',
  '当前离线：联网后再试，离线时不会发出请求':
    'You are offline. Try again once you are online; nothing is sent while offline',
  '已另存为新分支，原变更请求仍对应原分支；应用更新之后在原分支点「拉取」跟上云端。下一步是为新分支创建变更请求':
    'Saved as a new branch. The change request still points to the original branch, which can pull from the cloud once the app is updated. Next: create a change request for the new branch',
  '已另存为新分支；之后在原分支上保存的修改没有带走，仍留在原分支。下一步是为新分支创建变更请求':
    'Saved as a new branch. Changes saved on the original branch after that were not moved and are still there. Next: create a change request for the new branch',
  '已另存为新分支；下一步是为新分支创建变更请求':
    'Saved as a new branch. Next: create a change request for the new branch',
  '已另存为新分支，原分支已跟上云端，原变更请求仍对应原分支；下一步是为新分支创建变更请求':
    'Saved as a new branch. The original branch now matches the cloud and its change request still points to it. Next: create a change request for the new branch',
  '已放弃本机修改，这条分支已跟上云端': 'Local changes discarded. This branch now matches the cloud',
  已放弃这条分支上未推送的修改: 'Unpushed changes on this branch discarded',
  '你已不是工作台的成员（被移出或被停用），账号仍保持登录。':
    "You're no longer a member of the workbench (removed or deactivated). You're still signed in.",
  退出工作台: 'Leave workbench',
  需要联网才能退出工作台: 'Leaving the workbench needs a connection',
  '退出的结果未确认：你仍是工作台的成员，可以重试':
    'The result of leaving is unconfirmed: you are still a member of the workbench and can retry',
  '此设备有 {v0} 项未推送的修改：退出后锁定保留在此设备、不会上传，也不能再导出；确认之前可以导出修改清单':
    'This device has {v0} unpushed changes: after you leave they stay locked on this device, are not uploaded and can no longer be exported; you can export the change list before confirming',
  此设备没有未推送的修改: 'This device has no unpushed changes',
  '你名下有 {v0} 条进行中的分支、{v1} 条进行中的变更请求（已合并的不计入），不会自动处置：变更请求可以由有合并权的成员在变更请求页关闭；这些分支可以由管理员移交给其他成员，处置之前保持原状、内容不丢':
    'You have {v0} branches and {v1} change requests in progress (merged ones not counted); they are not handled automatically: a member with merge permission can close the change requests on the change request page; an admin can hand these branches over to other members, and until then they stay as they are with nothing lost',
  你名下没有进行中的分支与变更请求: 'You have no branches or change requests in progress',
  '{v0}没有送达：退出后不会再发出': 'The {v0} was not delivered: it will not be sent again after you leave',
  '此浏览器有 {v0} 个标签页开着工作台，确认后都会离开':
    '{v0} tabs in this browser have the workbench open; all of them will leave once you confirm',
  '这里是成员共享的工作台，此账号还不在成员名单里：请联系工作台的管理员把它加为成员。登录不会自动成为管理员。':
    'This is a workbench shared by its members, and this account is not on the member list yet: ask a workbench administrator to add it. Signing in does not make you an administrator.',
  '退出后你不再是这个工作台的成员，账号仍保持登录；重新加入需要管理员把你加为成员。':
    'After leaving you are no longer a member of this workbench and stay signed in; to rejoin, an administrator has to add you as a member.',
  '工作台里只剩你一名成员，没有可接任的成员，不能退出：先加入另一名成员并让他接任管理员。':
    'You are the only member left in the workbench and nobody can take over, so you cannot leave: add another member first and make them the admin.',
  '重新成为成员后，这些修改解锁、可以继续：请联系工作台的管理员。':
    'Once you are a member again, these changes unlock and you can continue: contact a workbench administrator.',
  '退出后你不再是这个工作台的成员，账号仍保持登录；重新加入需要新的邀请。':
    'After leaving you are no longer a member of this workbench and stay signed in; rejoining needs a new invitation.',
  先选择接任管理员的成员: 'Choose the member who takes over as admin first',
  确认退出: 'Leave',
  '已把 {v0} 设为管理员，退出没有完成：可以重试退出':
    '{v0} is now an admin, but leaving did not finish: you can retry leaving',
  '你退出之后工作台里不再有管理员（六项权限俱全）：先选一名成员接任管理员':
    'After you leave the workbench would have no admin (all six permissions): choose a member to take over as admin first',
  接任管理员的成员: 'Member taking over as admin',
  请选择接任者: 'Choose a successor',
  '接任者将成为管理员；他已有的批准会因角色调整失效':
    'The successor becomes an admin; their existing approvals become invalid because of the role change',
  '工作台里只剩你一名成员，没有可接任的成员，不能退出：先邀请一名成员并让他接任管理员。':
    'You are the only member left in the workbench and nobody can take over, so you cannot leave: invite a member first and make them the admin.',
  '有 {v0} 条发往云端的请求核对不出结果：先联网确认这几条的结果，再退出工作台':
    'The result of {v0} requests sent to the cloud cannot be checked: go online and confirm their results first, then leave the workbench',
  '{v0} 已退出工作台': '{v0} left the workbench',
  '名下有 {v0} 条进行中的分支、{v1} 条进行中的变更请求：变更请求可以在变更请求页关闭；这些分支可以由管理员移交给其他成员，处置之前保持原状、内容不丢':
    'They have {v0} branches and {v1} change requests in progress: the change requests can be closed on the change request page; an admin can hand these branches over to other members, and until then they stay as they are with nothing lost',
  '{v0} 已被移出工作台': '{v0} was removed from the workbench',
  逐条处置: 'Handle one by one',
  名下已没有进行中的分支与变更请求: 'No branches or change requests in progress remain under their name',
  '分支「{v0}」': 'Branch “{v0}”',
  '变更请求「{v0}」': 'Change request “{v0}”',
  关闭变更请求需要合并权: 'Closing a change request needs merge permission',
  关闭变更请求: 'Close change request',
  '移交自 {v0}': 'Handed over from {v0}',
  '分支已移交给 {v0}，此后的修改不能推送到它':
    'The branch was handed over to {v0}; later changes cannot be pushed to it',
  '分支「{v0}」已移交给 {v1}，此设备上还有 {v2} 项未推送的修改：另存为新分支，或放弃这些修改':
    'Branch “{v0}” was handed over to {v1}, and this device still has {v2} unpushed changes: save them as a new branch, or discard them',
  '覆盖了主干的更新：主干值「{v0}」，{v1}，{v2} {v3}': 'Overrides a main update: main value “{v0}”, {v1}, {v2} {v3}',
  '覆盖了主干的更新：主干值「{v0}」': 'Overrides a main update: main value “{v0}”',
  更新时新增: 'Added during update',
  '取值与更新前不同：更新前「{v0}」': 'Differs from before the update: before “{v0}”',
  只看带标注的: 'Only flagged changes',
  '这条分支在首次推送前更新过，没有可供比对的云端版本':
    'This branch was updated before its first push, so there is no cloud version to compare with',
  与更新前的修改一致: 'Same changes as before the update',
  '与更新前相比：更新时新增 {v0} 处、消失 {v1} 处、取值不同 {v2} 处':
    'Compared with before the update: {v0} added during update, {v1} gone, {v2} with a different value',
  '{v0}：更新前「{v1}」': '{v0}: before “{v1}”',
  '{v0} 的「{v1}」': '“{v1}” of {v0}',
  '你已退出工作台，账号仍保持登录。': 'You left the workbench and are still signed in.',
  '工作台里只剩你一名成员，不能退出：先邀请一名成员并让他接任管理员':
    'You are the only member left in the workbench and cannot leave: invite a member first and make them the admin',
  '退出之后工作台里不再有管理员（六项权限俱全）：先指定一名成员接任管理员':
    'After leaving the workbench would have no admin (all six permissions): make another member the admin first',
  '此设备保留并锁定了 {v0} 项未推送的修改。': 'This device kept and locked {v0} unpushed changes.',
  '当时表单里未保存的输入没有保留。': 'Unsaved input in the form at that time was not kept.',
  '重新被邀请加入后，这些修改解锁、可以继续：从邀请链接加入即可。':
    'If you are invited again, these changes unlock and you can continue: just join from the invitation link.',
  '这些修改只保存在此设备，其他设备看不到；退出会清除此设备上的当前账号数据，未推送修改将永久丢失，已推送的内容可重新登录后从云端恢复。':
    "These changes exist only on this device and aren't visible elsewhere. Signing out deletes this account's data from this device, including these unpushed changes; pushed content can be downloaded again after you sign in.",
  '{v0}：{v1} 项未推送的修改': '{v0}: {v1} unpushed changes',
  '当前离线，不能推送；未推送的修改会在退出时删除':
    "You're offline and can't push. Unpushed changes will be deleted when you sign out",
  先去推送: 'Push first',
  清理并退出: 'Clear this device and sign out',
  已推送的版本成员可见: 'Pushed versions are visible to members',
  '此设备的数据不会被浏览器自动清理；主动清除站点数据仍会丢失':
    "The browser won't clear this device's data automatically; clearing the site's data yourself still deletes it",
  浏览器可能在存储紧张或长期未使用时自动清理此设备的数据:
    "The browser may clear this device's data automatically when storage runs low or the site goes unused for a long time",
  '这条分支已合并，{v0} 项修改将在拉取时搬到一条以最新主干为起点的新分支':
    'This branch has been merged. {v0} changes will move to a new branch based on the latest main when you pull',
  '这条分支已合并，{v0} 项修改已搬到分支「{v1}」': 'This branch has been merged. {v0} changes moved to branch “{v1}”',
  '这条分支已合并，修改与主干新版本不一致，没有搬：{v0}。可先导出清单，回到主干后重新录入需要保留的修改，再放弃这些修改':
    'This branch has been merged, but your changes conflict with the new main versions and were not moved: {v0}. Export the list first, re-enter the changes you want to keep on main, then discard these changes',
  // 搬不动的条目多一条出路（ADMIN-US-256 AC#7）：逐项选择后搬到新分支
  '这条分支已合并，修改与主干新版本不一致，没有搬：{v0}。可以逐项选择后搬到新分支；或先导出清单，回到主干后重新录入需要保留的修改，再放弃这些修改':
    'This branch has been merged, but your changes conflict with the new main versions and were not moved: {v0}. You can choose item by item and move them to a new branch, or export the list first, re-enter the changes you want to keep on main, then discard these changes',
  逐项选择后搬到新分支: 'Choose item by item and move to a new branch',
  '这条分支上的修改已经搬走或放弃，不用再搬':
    'The changes on this branch were already moved or discarded; nothing to move',
  '上一次搬到新分支还没做完：重新打开工作台会接着做完，之后再试':
    'The last move to a new branch has not finished. Reopen the workbench to finish it, then try again',
  '按所选没有要搬到新分支的修改：主干上已是这些取值，可以在需要处理里放弃这些修改':
    'With these choices there is nothing to move to a new branch: main already has these values. You can discard these changes under Needs attention',
  搬到新分支: 'Move to a new branch',
  查看搬到的分支: 'Open the new branch',
  '{v0}（合并后的修改）': '{v0} (changes after merge)',
  这条分支还没有合并: 'This branch has not been merged',
  '先拉取主干的新版本，再搬到新分支': 'Pull the new main versions first, then move to a new branch',
  没有可以关闭的条目: 'Nothing to close',
  '已把 {v0} 项修改搬到分支「{v1}」': 'Moved {v0} changes to branch “{v1}”',
  '修改与主干新版本不一致，没有搬；需要处理里写明了是哪几项':
    'The changes conflict with the new main versions and were not moved; Needs attention lists which ones',
  '已切到分支「{v0}」': 'Switched to branch “{v0}”',
  '这条分支已合并，它在此设备上的这些修改都会丢掉，不再计入未推送；放弃后不能恢复，主干与合并的结果不变，你回到「主干」。':
    'This branch has been merged. These changes on this device will be lost and no longer count as unpushed. This cannot be undone; main and the merge stay as they are, and you go back to main.',
  未推送的修改将在拉取时搬到一条以最新主干为起点的新分支:
    'Your unpushed changes will move to a new branch based on the latest main when you pull',
  '拉取后这些修改搬到一条新分支；与主干新版本不一致时在需要处理里导出或放弃':
    'Pulling moves these changes to a new branch; if they conflict with the new main versions, export or discard them in Needs attention',
  '拉取后回到主干，看到合并后的数据': 'Pulling takes you back to main, where you see the merged data',
  '分支「{v0}」已合并': 'Branch “{v0}” has been merged',
  '有未保存的输入：先保存或取消，再拉取': 'You have unsaved input: save or cancel it, then pull',
  继续编辑: 'Keep editing',
  拉取后回到主干: 'Pull to go back to main',
  '已合并到主干，本机已在这次合并上；一并落地了之前没拉取的 {v0} 个主干版本':
    'Merged into main. This device is now on this merge, along with {v0} earlier main versions you had not pulled',
  '已合并到主干，本机已在这次合并上': 'Merged into main. This device is now on this merge',
  '工作台仍在其他标签页里开着：关闭那些标签页后重试':
    'The workbench is still open in other tabs: close those tabs and try again',
  '「此设备上的数据」没有打开：联网后再试': '"Data on this device" did not open: try again when online',
  账号清理入口尚未就绪: "Account cleanup isn't ready yet",
  你的角色已调整: 'Your role was changed',
  '{v0} 把你的角色由「{v1}」改为「{v2}」': '{v0} changed your role from "{v1}" to "{v2}"',
  '{v2} 把你改为{v0}：{v1} 项未推送的修改仍保留在此设备，恢复编辑权后即可推送；不再需要时可以放弃这些修改':
    '{v2} made you {v0}: {v1} unpushed changes are still kept on this device and can be pushed once edit access is restored; if you no longer need them, you can discard them',
  '不再需要时，可以到「此设备上的数据」移除这份副本。':
    'If you no longer need it, you can remove this copy in "Data on this device".',
  去推送: 'Go push',
  '有 {v0} 项修改已在此设备上停留 {v1} 天未推送，只存在于此设备':
    '{v0} changes have stayed unpushed on this device for {v1} days and exist only here',
  稍后: 'Later',
  进入工作台后才能导出修改清单: 'Enter the workbench to export the change list',
  '标签页「{v0}」有未保存的输入：先在那里保存或取消，再退出':
    'The tab "{v0}" has unsaved input: save or cancel it there, then sign out',
  此设备上的数据: 'Data on this device',
  此设备的存储不支持移除工作台副本: "This device's storage can't remove the workbench copy",
  检查未保存输入: 'Check for unsaved input',
  移除工作台副本: 'Remove workbench copy',
  清除此账号的本机记录: "Clear this account's records on this device",
  移除失败: 'Removal failed',
  '只列出当前账号在此设备上的数据；其他账号的数据不在这里。':
    "Only the current account's data on this device is listed; other accounts' data isn't shown here.",
  '工作台副本在此设备上占用约 {v0} MB': 'The workbench copy uses about {v0} MB on this device',
  此设备上没有当前账号的数据: 'There is no data for the current account on this device',
  '工作台副本：{v0}': 'Workbench copy: {v0}',
  '未推送 {v0} 项': '{v0} unpushed',
  已锁定: 'Locked',
  正常: 'Normal',
  '上次打开：{v0}': 'Last opened: {v0}',
  还没有打开过: 'Not opened yet',
  '移除未完成：{v0}。副本与本机记录保持原样，仍可打开；关闭仍占用它的标签页后重试':
    "Removal didn't finish: {v0}. The copy and its records are unchanged and can still be opened; close the tabs still using it, then retry",
  '移除未完成：{v0}。已移除：{v1}；工作台副本与它的记录保持原样，仍可打开；关闭仍占用它的标签页后重试':
    "Removal didn't finish: {v0}. Already removed: {v1}. The workbench copy and its records are unchanged and can still be opened; close the tabs still using it, then retry",
  移除: 'Remove',
  '失败：{v0}。{v1}': 'Failed: {v0}. {v1}',
  关闭其他标签页后从这一项重试: 'Close other tabs, then retry from this step',
  保存或取消未保存的输入后重试: 'Save or cancel unsaved input, then retry',
  '标签页「{v0}」有未保存的输入：先在那里保存或取消，再移除':
    'The tab "{v0}" has unsaved input: save or cancel it there, then remove',
  已从此设备移除工作台副本: 'Workbench copy removed from this device',
  '标签页「{v0}」有未保存的输入': 'The tab "{v0}" has unsaved input',
  全部移除并退出: 'Remove all and sign out',
  '移除后此设备上不再有这个工作台的数据，无法恢复；云端的数据不受影响。':
    "After removal this device no longer has this workbench's data and it can't be recovered; cloud data isn't affected.",
  '将永久丢失 {v0} 项未推送的修改': '{v0} unpushed changes will be lost permanently',
  '有 {v0} 个标签页开着工作台，移除时它们会离开':
    '{v0} tabs have the workbench open; they will leave it when you remove',
  '当前离线：移除后再次进入工作台需要联网':
    "You're offline: after removal you need to be online to enter the workbench again",
  '移除当前账号在此设备上的全部数据后退出账号，移除后无法恢复。':
    "Removes all of the current account's data on this device, then signs out. This can't be undone.",
  '工作台副本「{v0}」：将永久丢失 {v1} 项未推送的修改':
    'Workbench copy "{v0}": {v1} unpushed changes will be lost permanently',
  '可能还有标签页没有应答（例如被浏览器挂起的后台标签页），其中未保存的输入在退出后会丢失':
    'Some tabs may not have answered (for example background tabs the browser suspended); their unsaved input is lost when you sign out',
  工作台副本已移除: 'Workbench copy removed',
  '此设备上的工作台副本已移除，页面不会自动重新载入。需要时点「重新载入」，从云端重新载入工作台。':
    'The workbench copy on this device was removed and the page won\'t reload by itself. Click "Reload" to load the workbench from the cloud again.',
  重新载入: 'Reload',
  导出修改清单: 'Export change list',
  修改清单: 'changes',
  实体: 'Entity',
  '你现在是{v0}：{v1} 项未推送的修改仍保留在此设备，恢复编辑权后即可推送；不再需要时可以放弃这些修改':
    'You are now {v0}: {v1} unpushed changes are still kept on this device and can be pushed once edit access is restored. Discard them if you no longer need them',
  '这条分支在此设备上的修改与没推送的版本都会丢掉，回到云端已确认的版本；放弃后不能恢复，你的角色不变。其他分支上的修改不受影响。':
    "This branch's changes and unpushed versions on this device will be lost and it returns to the version confirmed in the cloud. This can't be undone and your role doesn't change. Changes on other branches are not affected.",
  '这条分支在本机已有变化，无法按原请求重试':
    'This branch has changed on this device, so the original request cannot be retried',
  还没进入工作台: 'You have not entered the workbench yet',
  '已另存为新分支「{v0}」，原变更请求仍对应原分支；应用更新之后在原分支点「拉取」跟上云端。下一步：为新分支创建变更请求':
    'Saved as new branch "{v0}". The change request still points to the original branch, which can pull from the cloud once the app is updated. Next: create a change request for the new branch',
  '已另存为新分支「{v0}」；之后在原分支上保存的修改没有带走，仍留在原分支。下一步：为新分支创建变更请求':
    'Saved as new branch "{v0}". Changes saved on the original branch after that were not moved and are still there. Next: create a change request for the new branch',
  '已另存为新分支「{v0}」。下一步：为新分支创建变更请求':
    'Saved as new branch "{v0}". Next: create a change request for the new branch',
  '已另存为新分支「{v0}」，原分支已跟上云端，原变更请求仍对应原分支。下一步：为新分支创建变更请求':
    'Saved as new branch "{v0}". The original branch now matches the cloud and its change request still points to it. Next: create a change request for the new branch',
  '已放弃本机修改，分支「{v0}」已跟上云端': 'Local changes discarded. Branch "{v0}" now matches the cloud',
  '已放弃确认这次{v0}；没有向服务端发送任何内容':
    'Stopped confirming this request ({v0}). Nothing was sent to the server',
  '{v0}已完成': '{v0}: done',
  云端版本: 'Cloud version',
  本机记下的云端版本: 'Cloud version recorded on this device',
  '推送结果未确认：{v0}。修改都在此设备；在「我的修改」页的需要处理里确认结果或重试':
    'Push result not confirmed: {v0}. Your changes are on this device; confirm the result or retry under Needs attention on the My changes page',
  '推送没有完成：这条分支在另一台设备上已有新版本。修改都在此设备；在「我的修改」页的需要处理里另存为新分支，或放弃本机修改并跟上':
    'Push did not finish: this branch already has a new version from another device. Your changes are on this device; under Needs attention on the My changes page, save them as a new branch or discard them and catch up',
  '推送没有完成：登录已失效。重新登录后回到这里，可以在「我的修改」页重试上次未完成上传的版本':
    'Push did not finish: your sign-in expired. Sign in again to come back here, then retry the unfinished version on the My changes page',
  '没有完成：{v0}': 'Not finished: {v0}',
  '正在处理另一项，结束后可用': 'Another item is being handled. Available when it finishes',
  '先在分支菜单里切到分支「{v0}」，再在这里处理':
    'Switch to branch "{v0}" in the branch menu first, then handle it here',
  '将把这条分支上 {v0} 项未推送的修改上传成一条新分支，并切到新分支；新分支一经上传，工作台里有查看权的成员都能看到。原分支随后跟上云端，原变更请求仍对应原分支。':
    'The {v0} unpushed changes on this branch will be uploaded as a new branch, and you will switch to it. Once uploaded, every workbench member with read access can see the new branch. The original branch then catches up with the cloud, and its change request still points to it.',
  '这条分支在此设备上的修改与没推送的版本都会丢掉，分支跟上云端；云端这条分支上的版本保留。放弃后不能恢复，不会向云端发送任何修改。':
    'The changes and unpushed versions of this branch on this device will be lost and the branch catches up with the cloud; the versions of this branch in the cloud are kept. This cannot be undone, and nothing is sent to the cloud.',
  放弃并跟上: 'Discard and catch up',
  '这次{v0}可能已经生效：重新发送可能让它重复生效（例如重复发表同一条评论）。先查看云端现状再决定。':
    'This request ({v0}) may already have taken effect. Resending may apply it twice (for example, posting the same comment twice). Check the cloud before you decide.',
  查看该讨论: 'View the discussion',
  '在「我的修改」页的需要处理里确认结果或重试':
    'Confirm the result or retry under Needs attention on the My changes page',
  此分支已分叉: 'This branch has diverged',
  '在「我的修改」页的需要处理里另存为新分支，或放弃本机修改并跟上':
    'Under Needs attention on the My changes page, save as a new branch, or discard local changes and catch up',
  '当前离线，重新登录需要先联网': 'You are offline; signing in again needs a connection',
  重新登录: 'Sign in again',
  需要先联网才能重新登录: 'Connect to the internet to sign in again',
  前往需要处理: 'Go to Needs attention',
  '需要处理 {v0} 项': '{v0} need attention',
  '错误码：{v0}': 'Error code: {v0}',
  '上次推送没有完成：修改都在此设备，可以在「我的修改」页的「上次未完成上传的版本」里重试':
    'Your last push did not finish. Your changes are on this device; retry it under Versions that did not finish uploading on the My changes page',
  // 一步送审与请求合并（ADMIN-US-262）：主动作、送审对话框、停用原因、结果提示与变更请求页的撤回、重新打开
  推送并送审: 'Push and submit for review',
  请求合并: 'Request merge',
  推送并请求合并: 'Push and request merge',
  '送审分支「{v0}」': 'Submit branch “{v0}” for review',
  '请求合并分支「{v0}」': 'Request merge of branch “{v0}”',
  '目标：主干': 'Target: main',
  标题不能为空: 'The title cannot be empty',
  '推送后工作台成员可见，审核的是推送之后的版本':
    'After the push, workbench members can see these changes; the review covers the pushed versions',
  '推送后工作台成员可见，合并的是推送之后的版本':
    'After the push, workbench members can see these changes; the merge covers the pushed versions',
  '审核的是已推送的 {v0} 个版本，截至 {v1}': 'The review covers the {v0} pushed versions, up to {v1}',
  '合并的是已推送的 {v0} 个版本，截至 {v1}': 'The merge covers the {v0} pushed versions, up to {v1}',
  '审核的是已推送的版本，截至 {v0}': 'The review covers the pushed versions, up to {v0}',
  '合并的是已推送的版本，截至 {v0}': 'The merge covers the pushed versions, up to {v0}',
  '本机还有 {v0} 项未推送的修改，不纳入这次送审':
    '{v0} unpushed changes on this device are not included in this submission',
  工作台里有查看权的成员都能看到这条变更请求: 'Workbench members with view access can see this change request',
  '送审后合并预览随即生成，审核者批准之后才能合并':
    'The merge preview is generated on submission; it can be merged once a reviewer approves',
  '不需要批准，由有合并权的成员合并': 'No approval is needed; a member with merge permission merges it',
  还有未推送的修改: 'There are unpushed changes',
  '先推送，再合并到主干': 'Push first, then merge into main',
  这条分支还没有可合并的修改: 'This branch has no changes to merge yet',
  保存并推送修改后可合并到主干: 'Save and push your changes to merge into main',
  没有可送审的修改: 'There are no changes to submit for review',
  保存修改后可送审: 'Save your changes to submit them for review',
  '联网后可用；不会排队，联网后需要再点一次':
    'Available when online; it is not queued, so click it again once you are back online',
  '修改在确认之后有变化，已按最新的修改重读，请再确认一次':
    'The changes were edited after you confirmed. They were reloaded; confirm once more',
  '分支在确认之前有了新的版本，已按云端重读，请核对后再确认':
    'The branch got a new version before you confirmed. It was reloaded from the cloud; check it and confirm again',
  '这条分支已有审核中的变更请求，已为你打开它': 'This branch already has a change request in review; it is open now',
  审核中的变更请求与合并预览已随这次推送更新:
    'The change request in review and its merge preview were updated by this push',
  '下一步：{v0}': 'Next: {v0}',
  '已送审，变更请求进入审核中': 'Submitted for review; the change request is now in review',
  '已请求合并，变更请求进入审核中': 'Merge requested; the change request is now in review',
  '{v0}。合并预览有 {v1} 处冲突、{v2} 项检查不通过：可以先讨论，处理完才能批准与合并':
    '{v0}. The merge preview has {v1} conflicts and {v2} failed checks: you can discuss them now; approval and merge wait until they are resolved',
  '送审结果未确认：{v0}。在「我的修改」页的需要处理里确认结果或重试':
    'The submission result is unconfirmed: {v0}. Confirm the result or retry under Needs attention on My changes',
  '没有送审：{v0}': 'Not submitted: {v0}',
  '送审没有完成：{v0}。已推送的版本留在分支上，可以再送审一次':
    'The submission did not finish: {v0}. The pushed versions stay on the branch; you can submit again',
  撤回: 'Withdraw',
  重新打开: 'Reopen',
  // 一键合并到主干（ADMIN-US-262 步骤四）：对话框的合并模式、结果提示与服务端的裁决
  '合并分支「{v0}」到主干': 'Merge branch “{v0}” into main',
  '将进入主干的 {v0} 条记录': '{v0} records will enter main',
  '不需要批准，确认即合并进主干': 'No approval is needed; confirming merges it into main',
  '合并后分支「{v0}」归档': 'After the merge, branch “{v0}” is archived',
  '与主干有同字段冲突：先更新分支，再合并到主干':
    'There are same-field conflicts with main: update the branch first, then merge into main',
  '合并之后有检查不通过：修改后再推送，或先更新分支':
    'Checks would fail after the merge: fix the changes and push again, or update the branch first',
  '分支上的修改已全部在主干上，没有可合并的修改':
    'Every change on this branch is already on main; there is nothing to merge',
  '没有合并权，不能直接合并到主干：请求合并，由有合并权的成员合并':
    'You do not have merge permission, so you cannot merge into main directly: request a merge and a member with merge permission merges it',
  '主干保护需要审核，请先送审': 'Main protection requires review; submit the branch for review first',
  '已将分支「{v0}」合并到主干。拉取之后在本机主干看到这个版本':
    'Branch “{v0}” was merged into main. Pull to see this version in main on this device',
  '合并到主干的结果未确认：{v0}。在「我的修改」页的需要处理里确认结果或重试':
    'The merge into main is unconfirmed: {v0}. Confirm the result or retry under Needs attention on My changes',
  '合并到主干没有完成：{v0}': 'The merge into main did not finish: {v0}',
  '合并到主干没有完成：与主干有 {v0} 处同字段冲突（{v1}）。先更新分支，再合并到主干':
    'The merge into main did not finish: {v0} same-field conflicts with main ({v1}). Update the branch first, then merge into main',
  '合并到主干没有完成：合并之后有 {v0} 项检查不通过（{v1}）。修改后再推送，或先更新分支':
    'The merge into main did not finish: {v0} checks would fail after the merge ({v1}). Fix the changes and push again, or update the branch first',
  '{v0} 等': '{v0}, and more',
  '分支在云端有此设备还没有的版本：先拉取，再合并到主干':
    'The branch has versions in the cloud that this device does not have yet: pull first, then merge into main',
  // 预览待刷新、打开即重算与三类通知（ADMIN-US-262 步骤三）
  预览待刷新: 'Preview needs refresh',
  刷新合并预览: 'Refresh merge preview',
  '正在刷新合并预览…': 'Refreshing the merge preview…',
  '主干的新版本与这条分支有冲突，等待分支所有者处理':
    'The new version of main conflicts with this branch; waiting for the branch owner to resolve it',
  '等待分支所有者、审核者或有合并权的成员打开这条变更请求，合并预览随之刷新':
    'Waiting for the branch owner, a reviewer or a member with merge permission to open this change request; the merge preview is refreshed then',
  '合并预览待刷新，刷新之后才能批准与合并':
    'The merge preview needs a refresh; approval and merge are available once it is refreshed',
  按所选重新生成合并预览: 'Regenerate the merge preview with these choices',
  '没有冲突：合并预览自动生成，不需要手动操作': 'No conflicts: the merge preview is generated automatically',
  '冲突：{v0}': 'Conflict: {v0}',
  '检查不通过：{v0}：{v1}': 'Failed check: {v0}: {v1}',
  '分支所有者更新分支，或由分支所有者、有合并权的成员在「数据变更」里逐项选择处理方式':
    'The branch owner updates the branch, or the branch owner or a member with merge permission chooses how to resolve each conflict under Data changes',
  分支所有者修改后再推送: 'The branch owner fixes it and pushes again',
  '合并预览有 {v0} 处冲突：由分支所有者更新分支，或由分支所有者、有合并权的成员在「数据变更」里逐项选择处理方式':
    'The merge preview has {v0} conflicts: the branch owner updates the branch, or the branch owner or a member with merge permission chooses how to resolve each one under Data changes',
  '记录标识：{v0}': 'Record ID: {v0}',
  '新增 {v0} 条 · 修改 {v1} 条 · 删除 {v2} 条': '{v0} added · {v1} changed · {v2} deleted',
  差异分页: 'Change pages',
  '第 {v0}–{v1} 条，共 {v2} 条': 'Records {v0}–{v1} of {v2}',
  上一页: 'Previous page',
  下一页: 'Next page',
  '分支所有者到实体页修改、推送后重新生成合并预览':
    'the branch owner edits it on the entity page, pushes, and regenerates the merge preview',
  在改动里查看: 'Show in changes',
  '正在读取记录…': 'Loading record…',
  '合并预览有 {v0} 项检查不通过：由分支所有者到实体页修改、推送后重新生成合并预览':
    'The merge preview has {v0} failed checks: the branch owner edits them on the entity page, pushes, and regenerates the merge preview',
  '（已删除的记录）': '(deleted record)',
  请填写取值: 'Enter a value',
  请选择一条记录: 'Choose a record',
  处理冲突: 'Resolve conflicts',
  查看冲突: 'View conflicts',
  '每处冲突并排列出共同起点、分支与主干三方的取值；全部处理后按所选重新生成合并预览':
    'Each conflict lists the common starting point, the branch, and main side by side. Once all are resolved, regenerate the merge preview with your choices',
  共同起点: 'Common starting point',
  我的: 'Mine',
  分支的: 'Branch',
  主干的: 'Main',
  用我的: 'Use mine',
  用分支的: "Use the branch's",
  用主干的: "Use main's",
  手动填写: 'Enter manually',
  保留记录: 'Keep the record',
  删除记录: 'Delete the record',
  用我的整条: 'Use my whole record',
  用分支的整条: "Use the branch's whole record",
  用主干的整条: "Use main's whole record",
  '我删除了这条记录，主干改了下列字段': 'I deleted this record; main changed the fields below',
  '分支删除了这条记录，主干改了下列字段': 'The branch deleted this record; main changed the fields below',
  '主干删除了这条记录，我改了下列字段': 'Main deleted this record; I changed the fields below',
  '主干删除了这条记录，分支改了下列字段': 'Main deleted this record; the branch changed the fields below',
  '双方各自新建了这条记录，下列字段不同': 'Both sides created this record; the fields below differ',
  '删除后仍有 {v0} 条记录关联到它：': 'After deletion, {v0} records still link to it:',
  尚未处理: 'Not resolved',
  已处理: 'Resolved',
  待重新确认: 'Needs reconfirming',
  '已处理 {v0} / {v1} 处': 'Resolved {v0} / {v1}',
  '{v0} 处冲突都已处理': 'All {v0} conflicts resolved',
  '其余全部用我的（{v0} 处）': 'Use mine for the rest ({v0})',
  '其余全部用分支的（{v0} 处）': "Use the branch's for the rest ({v0})",
  '其余全部用主干的（{v0} 处）': "Use main's for the rest ({v0})",
  没有未处理的冲突: 'No unresolved conflicts',
  没有需要处理的冲突了: 'No conflicts left to resolve',
  '只有分支所有者与有合并权的成员可以处理冲突；这里只显示三方的取值与各处的选择':
    'Only the branch owner and members with merge permission can resolve conflicts. This view only shows the three values and each choice',
  '主干刚有新版本：不再冲突的那处已移除，其余选择保留，请逐项重新确认':
    'Main just got a new version: conflicts that no longer exist were removed and the remaining choices were kept. Reconfirm each one',
  '分支或主干已变化：三个值都没变的选择保留并标「待重新确认」，值变了的已清空，请逐项确认':
    'The branch or main changed: choices whose three values are unchanged were kept and marked "Needs reconfirming"; those whose values changed were cleared. Confirm each one',
  '{v0}的手动填写': 'Manual value for {v0}',
  按标题检索: 'Search by title',
  '按标题检索{v0}': 'Search by title: {v0}',
  请选择: 'Choose…',
  请选择记录: 'Choose a record…',
  '（不关联）': '(no link)',
  清空这个字段: 'Clear this field',
  确认这处选择: 'Confirm this choice',
  '选择：{v0}': 'Choice: {v0}',
  '选择：手动填写，取值 {v0}': 'Choice: entered manually, value {v0}',
  '正在刷新合并预览，稍后再确认': 'The merge preview is refreshing. Confirm in a moment',
  '「{v0}」的手动填写有误：{v1}': 'The manual value for "{v0}" is invalid: {v1}',
  '还有 {v0} 处冲突未处理': '{v0} conflicts are not resolved yet',
  '还有 {v0} 处待重新确认': '{v0} choices need reconfirming',
  '还差 {v0} 处：{v1} 处未处理，{v2} 处待重新确认': '{v0} remaining: {v1} not resolved, {v2} need reconfirming',
  转到这一处: 'Go to it',
  '共同起点 {v0} · 分支 {v1} · 主干 {v2}': 'Common starting point {v0} · Branch {v1} · Main {v2}',
  '按共同起点、分支与主干三方比较合并结果；有冲突时逐处选择结果，按所选重新生成合并预览':
    'Compares the common starting point, the branch, and main to preview the merge. When there are conflicts, choose a result for each, then regenerate the merge preview with your choices',
  '有 {v0} 处冲突': '{v0} conflicts',
  重新处理这处冲突: 'Resolve this conflict again',
  '分支所有者或有合并权的成员重新处理这处冲突，按所选重新生成合并预览':
    'The branch owner or a member with merge permission resolves this conflict again and regenerates the merge preview with the new choice',
  未改动: 'Unchanged',
  请你审核这条变更请求: 'You were asked to review this change request',
  请你合并这条变更请求: 'You were asked to merge this change request',
  你批准或退回修改过的变更请求有了新版本: 'A change request you approved or sent back has a new version',
  '有人请你审核或合并、你审核过的变更请求有了新版本、订阅的变更请求有新动态，或有人在讨论里提及你时收到通知':
    'Notifications arrive when you are asked to review or merge, when a change request you reviewed has a new version, when a change request you follow has updates, or when someone mentions you in a discussion',
  // 退回修改与必须处理的讨论按分支延续（ADMIN-US-262 步骤五，AC#13）：变更请求页的合并条件与一键合并被拒的提示写明拦在哪一条上
  这条分支上另一条变更请求的退回修改尚未解除:
    'A send-back on another change request on this branch is still unresolved',
  这条分支上另一条变更请求的必须处理讨论尚未解决:
    'A required discussion on another change request on this branch is still unresolved',
  '在变更请求「{v0}」（{v1}）上': 'On change request “{v0}” ({v1})',
  打开这条变更请求: 'Open this change request',
  '{v0} 条必须处理的讨论未解决': '{v0} required discussions are unresolved',
  '合并到主干没有完成：拦在{v0}上。处理之后再合并':
    'The merge into main did not finish: it is blocked by {v0}. Resolve them, then merge',
  '变更请求「{v0}」的退回修改与必须处理的讨论': 'the send-back and required discussions on change request “{v0}”',
  '变更请求「{v0}」的退回修改': 'the send-back on change request “{v0}”',
  '变更请求「{v0}」的必须处理的讨论': 'the required discussions on change request “{v0}”',
  // 另存为新分支沿来源链延续（ADMIN-US-262 AC#14）：拦截项在另存前的原分支上时连分支名一起写明
  另存前的原分支上还有未解除的退回修改: 'The branch this one was saved from still has an unresolved send-back',
  另存前的原分支上还有未解决的必须处理讨论:
    'The branch this one was saved from still has unresolved required discussions',
  '在分支「{v0}」的变更请求「{v1}」（{v2}）上': 'On change request “{v1}” ({v2}) of branch “{v0}”',
  '分支「{v0}」的变更请求「{v1}」的退回修改与必须处理的讨论':
    'the send-back and required discussions on change request “{v1}” of branch “{v0}”',
  '分支「{v0}」的变更请求「{v1}」的退回修改': 'the send-back on change request “{v1}” of branch “{v0}”',
  '分支「{v0}」的变更请求「{v1}」的必须处理的讨论':
    'the required discussions on change request “{v1}” of branch “{v0}”',
  // 审核中再推送（ADMIN-US-262 AC#5）：变更请求页写明本机还有几项未推送
  '本机还有 {v0} 项未推送，审核的仍是已推送的版本':
    'This device has {v0} unpushed changes; the review still covers the pushed versions',
  // 来源链的深度上限（RV-01a239c809df74599b501219fa5b274d）：合并与一键合并被拒、变更请求页的合并停用原因
  '来源链过长（超过 100 层），无法合并':
    'The chain of branches this one was saved from is too long (more than 100 levels), so it cannot be merged',
  // 更新分支的接替登记（ADMIN-US-256 步骤一）：分支状态「已被接替」，以及服务端对接替登记、对已被接替分支与首次登记原起点的拒绝
  已被接替: 'Superseded',
  // 审计动作「更新分支」（审计页的操作一栏）
  更新分支: 'Update branch',
  '此分支已被接替，请在更新后的分支上继续': 'This branch has been superseded. Continue on the updated branch',
  '分支有进行中的变更请求：在变更请求里处理冲突，或先撤回':
    'This branch has an open change request. Resolve conflicts in the change request, or withdraw it first',
  新起点不在主干的历史上: 'The new base is not in the history of main',
  新起点早于分支原来的起点: 'The new base is earlier than the current base of this branch',
  分支的原起点不在主干的历史上或晚于起点:
    'The original base of the branch is not in the history of main, or is later than its base',
  // 接替分支比被接替分支多一层来源，到来源链深度上限时接替登记被拒（不登记一条永远无法合并的分支）
  '来源链已达 100 层上限，不能再更新：更新后的分支将无法合并':
    'The chain of branches this one was updated or saved from has reached the limit of 100 levels, so it cannot be updated again: the updated branch could not be merged',
  // 已登记分支的改名、归档、恢复与删除（ADMIN-US-253 步骤二）：服务端对四条命令的拒绝，以及对已归档、已删除分支上的推送、送审与更新的拒绝
  此分支已删除: 'This branch has been deleted',
  '已合并的分支只读留档，不能改名、归档、恢复或删除':
    'A merged branch is kept read-only for the record and cannot be renamed, archived, restored, or deleted',
  '分支有进行中的变更请求：先撤回变更请求': 'This branch has an open change request. Withdraw the change request first',
  此分支没有归档: 'This branch is not archived',
  '此分支已归档，先恢复再改名': 'This branch is archived. Restore it before renaming it',
  // 更新分支的本机重放与接替登记（ADMIN-US-256 步骤二～四）：确认框、冲突处理、结果提示、停用原因与本机拒绝
  '本机主干与分支的起点对不上，无法更新分支':
    'Main on this device does not line up with the base of this branch, so the branch cannot be updated',
  '更新分支：并入主干的 {v0} 个版本': 'Update branch: bring in {v0} versions from main',
  '主干的 {v0} 个新版本将并进分支「{v1}」': '{v0} new versions from main will be brought into branch “{v1}”',
  '不会推送，修改仍只存在于此设备': 'Nothing is pushed. Your changes stay only on this device',
  '当前离线：只并入此设备已有的主干版本':
    'You are offline: only the versions of main already on this device are brought in',
  更新后这条分支没有修改: 'After the update this branch has no changes',
  '会把主干的 {v0} 个版本并进分支并一并推送':
    '{v0} versions from main will be brought into the branch and pushed with it',
  '推送到「{v0}」': 'Pushes to “{v0}”',
  本工作台有查看权的成员都能看到: 'Workbench members with view access can see it',
  '其中 {v0} 项是未推送、只存在于此设备的修改': '{v0} of the changes are unpushed and only on this device',
  '原来的 {v0} 个版本收进「更新前的历史」': 'The {v0} earlier versions move to “History before the update”',
  '原来的 {v0} 个版本收进「更新前的历史」，更新后的分支从 1 个版本开始':
    'The {v0} earlier versions move to “History before the update”, and the updated branch starts with 1 version',
  '原来的 {v0} 个版本收进「更新前的历史」，更新后的分支拆成 {v1} 个版本':
    'The {v0} earlier versions move to “History before the update”, and the updated branch is split into {v1} versions',
  '修改超过单个版本的上限：一个请求装得下的版本随更新发出，其余留在此设备、计入未推送，之后点推送续传':
    'Your changes exceed the limit of one version: the versions that fit in one request go out with the update, the rest stay on this device as unpushed until you push again',
  更新并推送: 'Update and push',
  '此设备上有升级之前没确认结果的成员或邀请操作：成员与邀请改由平台处理之后已无法确认，记录已清除，请到「成员与权限」与「邀请记录」页核对现状':
    'This device had member or invitation actions from before the upgrade whose results were never confirmed. Members and invitations are now handled by the platform, so they can no longer be confirmed and the records were cleared. Check the current state on the “Members and permissions” and “Invitations” pages',
  '此设备上有升级之前没确认结果的变更请求或主干保护操作：升级之后已无法按原请求确认，记录已清除，请到「变更请求」与「主干保护」页核对现状':
    'This device had change request or main protection actions from before the upgrade whose results were never confirmed. After the upgrade they can no longer be confirmed by their original request, so the records were cleared. Check the current state on the “Change requests” and “Main protection” pages',
  '上一次的更新分支已经生效：已停到更新后的分支上':
    'Your last branch update already took effect: you are now on the updated branch',
  上一次的更新分支已经生效: 'Your last branch update already took effect',
  '更新分支没有完成：合并之后有检查不通过，分支与修改都没有变':
    'The branch was not updated: some checks failed after merging. The branch and your changes are unchanged',
  改掉其中一方后再更新分支: 'Change one of them, then update the branch again',
  '已并入主干的 {v0} 个版本': 'Brought in {v0} versions from main',
  '已推送到「{v0}」': 'Pushed to “{v0}”',
  '修改仍只存在于此设备，没有推送': 'Your changes are still only on this device and were not pushed',
  '当前离线：只并入了此设备已有的主干版本':
    'You are offline: only the versions of main already on this device were brought in',
  '先取回了云端主干的 {v0} 个新版本': 'First fetched {v0} new versions of main from the cloud',
  更新前的历史: 'History before the update',
  '「{v0}」的「{v1}」与主干上的「{v2}」撞了：{v3}': '“{v1}” of “{v0}” collides with “{v2}” on main: {v3}',
  '「{v0}」的「{v1}」：{v2}': '“{v1}” of “{v0}”: {v2}',
  转到这条记录: 'Go to this record',
  '每处冲突并排列出共同起点、我的与主干三方的取值；全部处理后按所选更新分支':
    'Each conflict lists the common starting point, mine, and main side by side. Once all are resolved, update the branch with your choices',
  按所选更新分支: 'Update the branch with these choices',
  '没有编辑权，不能更新分支': 'You do not have edit permission, so you cannot update the branch',
  '当前分支已变化，请重新更新': 'The current branch has changed. Update it again',
  更新分支的停用原因缺少分支现场: 'The branch state needed to decide whether Update branch is available is missing',
  这条分支有进行中的变更请求: 'This branch has an open change request',
  '在变更请求里处理冲突，或先撤回变更请求后再更新':
    'Resolve conflicts in the change request, or withdraw the change request first and then update',
  此分支已在另一台设备更新: 'This branch was updated on another device',
  '在「我的修改」页的需要处理里把修改搬到更新后的分支，或另存为新分支':
    'Under Needs attention on the My changes page, move your changes to the updated branch or save them as a new branch',
  '联网后再试：更新已推送的分支要一并推送': 'Try again when you are online: updating a pushed branch also pushes it',
  没有进行中的更新分支: 'No branch update is in progress',
  '上次推送的结果尚未确认，先在需要处理里确认结果或重试':
    'The result of the last push is not confirmed yet. Confirm the result or retry under Needs attention first',
  更新已推送的分支要发出接替登记: 'Updating a pushed branch must register the updated branch with the cloud',
  '分支在确认之前有了新的修改，已重新计算': 'The branch changed before you confirmed, so the update was recalculated',
  还有冲突未处理: 'Some conflicts are not resolved yet',
  '主干在确认之前有了新的版本，已重新计算':
    'Main got new versions before you confirmed, so the update was recalculated',
  '这条分支已在最新的主干上，不需要更新': 'This branch is already on the latest main, so it does not need an update',
  '更新后的版本超过单个请求的上限，暂时不能更新这条分支':
    'The updated version exceeds the limit for a single request, so this branch cannot be updated for now',
  // 重试待确认的接替登记时接替标记已不在（ADMIN-US-256 步骤六）
  '这次更新分支在此设备上已经结束（结果已确认或已放弃），已清掉这条记录':
    'This branch update has already ended on this device (its result was confirmed or discarded), so the record was cleared',
  // 更新分支被未完成的推送或待确认的接替登记拦下、确认结果之后的改指（ADMIN-US-256 修复）
  '这条分支有一批版本还没推送完：先推送，再更新分支':
    'Some versions of this branch have not finished pushing. Push first, then update the branch',
  这条分支有一批版本还没推送完: 'Some versions of this branch have not finished pushing',
  '先推送，再更新分支': 'Push first, then update the branch',
  '更新分支的结果还没确认：先在「我的修改」页的需要处理里确认结果或放弃':
    'The result of the branch update is not confirmed yet. Confirm the result or discard it under Needs attention on the My changes page first',
  '另一次更新分支还没结束，稍后再试': 'Another branch update has not finished yet. Try again later',
  更新后的分支不在此设备上: 'The updated branch is not on this device',
  // 更新前的历史与另一台设备（ADMIN-US-256 步骤三，计划步骤五）：已被接替的状态、跟到更新后的分支、succeeded 条目与搬到更新后的分支
  把修改搬到更新后的分支: 'Move changes to the updated branch',
  '这条分支已在另一台设备更新，此设备还有 {v0} 项未推送的修改：可以搬到更新后的分支，或另存为新分支':
    'This branch was updated on another device, and this device still has {v0} unpushed changes. Move them to the updated branch, or save them as a new branch',
  更新后的分支: 'Updated branch',
  '每处冲突并排列出共同起点、我的与主干三方的取值；全部处理后按所选把修改搬到新分支':
    'Each conflict lists the common starting point, mine, and main side by side. Once all are resolved, move your changes to a new branch with your choices',
  按所选搬到新分支: 'Move to a new branch with these choices',
  '每处冲突并排列出共同起点、我的与更新后的分支三方的取值；全部处理后按所选把修改搬到更新后的分支':
    'Each conflict lists the common starting point, mine, and the updated branch side by side. Once all are resolved, move your changes to the updated branch with your choices',
  按所选搬到更新后的分支: 'Move to the updated branch with these choices',
  用更新后的分支: "Use the updated branch's",
  '其余全部用更新后的分支（{v0} 处）': "Use the updated branch's for the rest ({v0})",
  用更新后的分支的整条: "Use the updated branch's whole record",
  '我删除了这条记录，更新后的分支改了下列字段': 'I deleted this record; the updated branch changed the fields below',
  '更新后的分支删除了这条记录，我改了下列字段': 'The updated branch deleted this record; I changed the fields below',
  '这条分支更新之前的版本，只读；展开一行可以查看那个版本的改动':
    'Versions of this branch from before the update, read-only. Expand a row to see the changes in that version',
  展开说明: 'Expand description',
  收起说明: 'Collapse description',
  '查看这条讨论的 {v0} 条评论': 'View the {v0} comment(s) in this thread',
  '分支「{v0}」更新之前的版本': 'Versions of branch “{v0}” from before the update',
  '更早：这条分支更新之前的历史': 'Earlier: history of this branch before its previous update',
  这条分支更新之前没有版本: 'This branch had no versions before the update',
  需要联网才能读取更新前的历史: 'Reading the history before the update needs a connection',
  拉取后跟到更新后的分支: 'Pull to follow the updated branch',
  '先切到这条分支，再把修改搬到更新后的分支':
    'Switch to this branch first, then move the changes to the updated branch',
  '没有编辑权，不能把修改搬到更新后的分支': 'Without edit access you cannot move changes to the updated branch',
  这条分支没有在另一台设备更新: 'This branch was not updated on another device',
  '更新后的分支已经合并：把修改另存为新分支': 'The updated branch is already merged. Save your changes as a new branch',
  '当前分支已变化，请重新把修改搬到更新后的分支':
    'The current branch has changed. Move the changes to the updated branch again',
  '已取消：修改原样留在这条分支上': 'Canceled. Your changes stay on this branch as they were',
  '已把 {v0} 项修改搬到更新后的分支「{v1}」，还没有推送':
    'Moved {v0} changes to the updated branch “{v1}”. They are not pushed yet',
  '这条分支在此设备上还有修改，没有跟到更新后的分支':
    'This branch still has changes on this device, so it did not follow the updated branch',
  这条分支在此设备上没有要搬的修改: 'This branch has no changes on this device to move',
  '更新后的分支在确认之前有了新的版本，已重新计算':
    'The updated branch got new versions before you confirmed, so it was recalculated',
  没能把修改完整写到更新后的分支: 'Could not write all the changes to the updated branch',
  '更新后的分支在此设备上也有未推送的修改：先推送或放弃那边的修改，再把这里的修改搬过去':
    'The updated branch also has unpushed changes on this device. Push or discard those first, then move these changes over',
  '这条分支上还有没结束的更新分支：先在「我的修改」页的需要处理里处理那一条':
    'A branch update on this branch has not finished yet. Handle it under Needs attention on the My changes page first',
  '先拉取主干的新版本，再跟到更新后的分支': 'Pull the new main versions first, then follow the updated branch',
  '先拉取主干的新版本，再把修改搬到更新后的分支':
    'Pull the new main versions first, then move the changes to the updated branch',
  // 另一台设备的修复（ADMIN-US-256 计划步骤五）：更新后的分支也已合并时只能另存、拉取回到主干；搬过去的面板重开时写更新后的分支；
  // 「更新前的历史」补读的分支清单里也没有原分支
  '这条分支已在另一台设备更新，更新后的分支也已合并，此设备还有 {v0} 项未推送的修改：另存为新分支':
    'This branch was updated on another device and the updated branch is already merged. This device still has {v0} unpushed changes: save them as a new branch',
  '在「我的修改」页的需要处理里把修改另存为新分支':
    'Under Needs attention on the My changes page, save your changes as a new branch',
  '分支或更新后的分支已变化：三个值都没变的选择保留并标「待重新确认」，值变了的已清空，请逐项确认':
    'The branch or the updated branch changed: choices whose three values are unchanged were kept and marked "Needs reconfirming"; those whose values changed were cleared. Confirm each one',
  '找不到这条分支，读不出它更新之前的历史':
    'This branch could not be found, so its history before the update cannot be read',
  // 批准由服务端归入阶段与排除名单（ADMIN-US-263 步骤二）：变更请求页的阶段行、批准的停用原因、不合格说明，服务端对撤销阻塞意见的拒绝
  '你在当前合并预览上手动填写过取值，不能批准它':
    'You entered values by hand in the current merge preview, so you cannot approve it',
  不能撤销自己变更请求上的阻塞意见: 'You cannot dismiss blocking feedback on your own change request',
  '你在当前合并预览上手动填写过取值，不能撤销阻塞意见':
    'You entered values by hand in the current merge preview, so you cannot dismiss blocking feedback',
  '在等「{v0}」完成，之后才能批准': 'Waiting for "{v0}" to finish before you can approve',
  '{v0}：已满足（已有 {v1} 人）': '{v0}: met ({v1} approved)',
  '{v0}：已有 {v1} 人，还差 {v2} 人': '{v0}: {v1} approved, {v2} more needed',
  '计入此阶段：{v0}': 'Counted in this stage: {v0}',
  '此阶段已满：{v0} 的批准已接受，暂不计入':
    'This stage is full: the approval from {v0} was accepted but is not counted for now',
  '{v0} 的批准已接受，等前置阶段完成后计入此阶段':
    'The approval from {v0} was accepted and will count in this stage once the earlier stages finish',
  '{v0} 的批准已计入「{v1}」：「{v1}」另有一名合格成员批准之后，{v0} 再批准一次即改计入这一阶段':
    'The approval from {v0} counts in "{v1}". After another eligible member approves for "{v1}", {v0} can approve again to count in this stage instead',
  '{v0} 的批准已计入「{v1}」：{v0} 再批准一次即改计入这一阶段':
    'The approval from {v0} counts in "{v1}". {v0} can approve again to count in this stage instead',
  '{v0} 的批准已计入「{v1}」': 'The approval from {v0} counts in "{v1}"',
  // 「后续阶段可以审核了」通知（ADMIN-US-263 步骤二）
  '前置审批阶段已完成，现在可以审核这条变更请求':
    'The earlier approval stages are done, so you can now review this change request',
  // 「主干保护」页按一人只计一个阶段判断合格审核者（ADMIN-US-263 步骤二）
  '一人只计一个阶段时合格审核者凑不齐全部审批阶段：共需 {v0} 人次，至多凑得出 {v1} 人次，变更请求得不到全部阶段的批准，仍可以保存':
    'With each person counting in only one stage, the eligible reviewers cannot fill every approval stage: {v0} approvals are needed but at most {v1} can be given, so change requests cannot get approval for every stage. You can still save',
  '一人只计一个阶段时合格审核者刚好够：{v0} 自己发起的变更请求凑不齐全部审批阶段（不能审核自己的变更请求）':
    'With each person counting in only one stage, there are just enough eligible reviewers: change requests started by {v0} cannot get approval for every stage (you cannot review your own change request)',
  // 被提及、被退回修改与已合并的通知（ADMIN-US-263 步骤三，AC#8）
  '{v0} 在讨论里提及了你': '{v0} mentioned you in a discussion',
  '{v0} 退回了修改': '{v0} sent it back',
  '{v0} 合并了这条变更请求': '{v0} merged this change request',
  // 变更请求页一屏：合并条件清单、改动、讨论与版本（ADMIN-US-263 步骤三）
  合并条件: 'Merge conditions',
  未满足: 'Not met',
  等待中: 'Waiting',
  审核状态: 'Review status',
  合并预览: 'Merge preview',
  冲突: 'Conflicts',
  改动: 'Changes',
  来源链: 'Source chain',
  必须处理的讨论: 'Required discussions',
  '正在读取改动…': 'Reading the changes…',
  '{v0}：等前面的条件满足后判定': '{v0}: decided once the conditions above are met',
  变更请求在审核中: 'The change request is in review',
  '变更请求{v0}，不在审核中': 'The change request is {v0}, not in review',
  '变更请求已合并，合并条件不再判定': 'This change request has been merged; merge conditions are no longer evaluated',
  合并预览是最新的: 'The merge preview is up to date',
  合并预览待刷新: 'The merge preview needs a refresh',
  还没有当前的合并预览: 'There is no current merge preview yet',
  没有未解决的冲突: 'No unresolved conflicts',
  '还有 {v0} 处未解决的冲突': '{v0} conflicts are still unresolved',
  '{v0} 项检查未通过': '{v0} checks failed',
  '合并预览有 {v0} 处改动': 'The merge preview has {v0} changes',
  来源链没有超过深度上限: 'The source chain is within the depth limit',
  没有未解除的退回修改: 'Nothing is sent back',
  '{v0} 条未解除的退回修改': '{v0} send-backs are still in effect',
  必须处理的讨论都已解决: 'All required discussions are resolved',
  审批阶段还没有满足: 'The approval stages are not met yet',
  各审批阶段都已满足: 'Every approval stage is met',
  '不需要批准：没有审批阶段': 'No approval needed: there are no approval stages',
  查看讨论: 'View discussion',
  版本与历史合并预览: 'Versions and earlier merge previews',
  整条变更请求: 'The whole change request',
  '分支所有者更新分支，或由分支所有者、有合并权的成员在「改动」里逐项选择处理方式':
    'The branch owner updates the branch, or the branch owner or a member with merge permission chooses how to resolve each conflict under Changes',
  '合并预览有 {v0} 处冲突：由分支所有者更新分支，或由分支所有者、有合并权的成员在「改动」里逐项选择处理方式':
    'The merge preview has {v0} conflicts: the branch owner updates the branch, or the branch owner or a member with merge permission chooses how to resolve each one under Changes',
  '还能批准：{v0}': 'Can still approve: {v0}',
  当前没有可以批准此变更的成员: 'No member can approve this change right now',
  邀请审核者: 'Invite a reviewer',
  修改主干保护: 'Change branch protection for main',
  '可以联系管理员：{v0}': 'You can contact an admin: {v0}',
  定位到改动: 'Show in changes',
  '评论：{v0}': 'Comment: {v0}',
  '评论 {v0}': 'Comment on {v0}',
  对这一处的评论: 'Comment on this place',
  写下你对这一处的意见: 'Write what you think about this place',
  评论整条变更请求: 'Comment on the whole change request',
  '对整条变更请求发表意见；对某条记录或某个字段的意见在改动里那一行上评论':
    'Comment on the whole change request; to comment on a record or a field, use that row under Changes',
  // 审计页与事件文案登记表（ADMIN-US-259）
  成员与邀请: 'Members and invitations',
  变更请求与审核: 'Change requests and reviews',
  进入主干: 'Into main',
  初始化了工作台: 'Set up the workbench',
  '初始化了工作台，主干保护为 {v0}': 'Set up the workbench with branch protection for main: {v0}',
  修改了主干保护: 'Changed branch protection for main',
  '登记了数据模式版本 {v0}': 'Registered data schema version {v0}',
  登记了新的数据模式版本: 'Registered a new data schema version',
  '创建了邀请，角色为 {v0}': 'Created an invitation as {v0}',
  创建了邀请: 'Created an invitation',
  撤销了一条邀请: 'Revoked an invitation',
  '接受邀请，加入了工作台': 'Accepted an invitation and joined the workbench',
  拒绝了邀请: 'Declined an invitation',
  '把 {v0} 移出了工作台': 'Removed {v0} from the workbench',
  '重新启用了 {v0}': 'Re-enabled {v0}',
  '调整了 {v0} 的角色': 'Changed the role of {v0}',
  退出了工作台: 'Left the workbench',
  '新建了分支 {v0}': 'Created branch {v0}',
  '首次推送了分支 {v0}': 'Pushed branch {v0} for the first time',
  '向分支 {v0} 推送了新版本': 'Pushed new versions to branch {v0}',
  '把分支 {v1} 另存为新分支 {v0}': 'Saved branch {v1} as new branch {v0}',
  '更新了分支 {v0}，在新的主干起点上接着做': 'Updated branch {v0} to continue from a newer point on main',
  给分支改了名: 'Renamed a branch',
  '归档了分支 {v0}': 'Archived branch {v0}',
  '恢复了分支 {v0}': 'Restored branch {v0}',
  '删除了分支 {v0}': 'Deleted branch {v0}',
  '创建了变更请求 {v0}': 'Created change request {v0}',
  '送审了变更请求 {v0}': 'Submitted change request {v0} for review',
  '撤回了变更请求 {v0} 的送审': 'Withdrew change request {v0} from review',
  '关闭了变更请求 {v0}': 'Closed change request {v0}',
  '更改了变更请求 {v0} 的状态': 'Changed the status of change request {v0}',
  '刷新了变更请求 {v0} 的合并预览': 'Refreshed the merge preview of change request {v0}',
  '批准了变更请求 {v0}': 'Approved change request {v0}',
  '把变更请求 {v0} 退回修改，理由：{v1}': 'Sent back change request {v0}. Reason: {v1}',
  '把变更请求 {v0} 退回修改': 'Sent back change request {v0}',
  '撤销了 {v1} 在变更请求 {v0} 上的阻塞意见，理由：{v2}':
    'Dismissed the blocking review by {v1} on change request {v0}. Reason: {v2}',
  '把变更请求 {v0} 合并到主干': 'Merged change request {v0} into main',
  '一键把分支 {v0} 合并到主干': 'Merged branch {v0} into main in one step',
  '在变更请求 {v0} 里发表了必须处理的意见': 'Left a comment that must be resolved on change request {v0}',
  '在变更请求 {v0} 里发表了评论': 'Commented on change request {v0}',
  回复了一条讨论: 'Replied to a discussion',
  删除了一条评论: 'Deleted a comment',
  编辑了一条评论: 'Edited a comment',
  重新打开了一条讨论: 'Reopened a discussion',
  把一条讨论标为已处理: 'Marked a discussion as resolved',
  '在变更请求 {v0} 里回复了一条讨论': 'Replied to a discussion on change request {v0}',
  '在变更请求 {v0} 里删除了一条评论': 'Deleted a comment on change request {v0}',
  '在变更请求 {v0} 里编辑了一条评论': 'Edited a comment on change request {v0}',
  '在变更请求 {v0} 里重新打开了一条讨论': 'Reopened a discussion on change request {v0}',
  '把变更请求 {v0} 里的一条讨论标为已处理': 'Marked a discussion on change request {v0} as resolved',
  未登记的事件: 'Unregistered event',
  '改为 {v0}': 'Changed to {v0}',
  部署方: 'Deployer',
  受邀人: 'Invitee',
  已离开: 'Left',
  '工作台里谁在何时对什么做了什么，新的在上；展开「技术详情」查看事件、操作与对象的标识':
    'Who did what to what in the workbench, and when; newest first. Expand Technical details for the event, operation and object IDs',
  审计条目: 'Audit entries',
  还没有审计事件: 'No audit events yet',
  事件标识: 'Event ID',
  操作标识: 'Operation ID',
  操作者标识: 'Actor ID',
  对象标识: 'Object IDs',
  部署运行标识: 'Deployment run ID',
  完整时间: 'Full time',
  加载更早的事件: 'Load earlier events',
  没有更早的事件: 'No earlier events',
  '查看审计需要联网：恢复联网后即可查看': 'Viewing the audit log needs a connection. It loads once you are back online',
  '当前离线：显示的是 {v0} 读到的条目；加载更早的事件与切换筛选需要联网':
    'Offline: showing the entries read at {v0}. Loading earlier events and changing filters need a connection',
  类别: 'Category',
  全部成员: 'All members',
  没有符合筛选条件的事件: 'No events match the filters',
  '地址里有认不出的筛选条件：{v0}': 'The address has filters that are not recognized: {v0}',
  '为免显示与地址不符的结果，列表暂不显示：可以在上面重新选择，或清除筛选':
    'The list is hidden so that it does not show results that differ from the address. Choose the filters again above, or clear them',
  '清除筛选，查看全部事件': 'Clear the filters and show all events',
  '邀请了 {v0}，角色为 {v1}': 'Invited {v0} as {v1}',
  '邀请了 {v0}': 'Invited {v0}',
  '撤销了对 {v0} 的邀请，角色为 {v1}': 'Revoked the invitation for {v0} as {v1}',
  '撤销了对 {v0} 的邀请': 'Revoked the invitation for {v0}',
  '拒绝了邀请，角色为 {v0}': 'Declined an invitation as {v0}',
  '接受邀请，以 {v0} 加入了工作台': 'Accepted an invitation and joined the workbench as {v0}',
  合并追溯: 'Merge trace',
  冲突选择: 'Conflict choices',
  批准人: 'Approved by',
  被撤销的阻塞意见: 'Dismissed blocking reviews',
  主干版本: 'Main version',
  来源分支上的版本: 'Versions on the source branch',
  还没读到: 'Not loaded yet',
  '{v1} 于 {v0} 生成': 'Generated by {v1} at {v0}',
  没有冲突选择: 'No conflict choices',
  '{v0} · {v1}：{v2}': '{v0} · {v1}: {v2}',
  没有批准: 'No approvals',
  没有被撤销的阻塞意见: 'No blocking reviews were dismissed',
  '{v0} 撤销了 {v1} 的阻塞意见，理由：{v2}': "{v0} dismissed {v1}'s blocking review. Reason: {v2}",
  '修订 {v0}，{v1}': 'Revision {v0}, {v1}',
  没有记下: 'Not recorded',
  没有版本: 'No versions',
  // 分支页（ADMIN-US-253）
  已归档: 'Archived',
  '管理分支…': 'Manage branches…',
  '这是当前所在的分支：先切到别的分支': 'This is your current branch: switch to another branch first',
  '这条分支有进行中的变更请求：先撤回变更请求':
    'This branch has an open change request: withdraw the change request first',
  '需要联网：恢复联网后可用': 'Requires a connection: available once you are back online',
  '落后超过 100 个主干版本': 'Behind by more than 100 main versions',
  '领先超过 100 个版本': 'Ahead by more than 100 versions',
  '领先 {v0} 个版本': 'Ahead by {v0} versions',
  '分支「{v0}」已在另一台设备删除，此设备上还有 {v1} 项未推送的修改：另存为新分支，或放弃这些修改':
    'Branch “{v0}” was deleted on another device and this device still has {v1} unpushed changes: save them as a new branch, or discard them',
  切换: 'Switch',
  归档: 'Archive',
  '删除…': 'Delete…',
  查看改动: 'View changes',
  已撤回: 'Withdrawn',
  还没有分支: 'No branches yet',
  没有已归档的分支: 'No archived branches',
  删除分支: 'Delete branch',
  '删除分支「{v0}」': 'Delete branch “{v0}”',
  '将丢失 {v0} 项未推送的修改': '{v0} unpushed changes will be lost',
  云端已有的版本会保留: 'Versions already in the cloud are kept',
  删除后不能撤销: 'Deleting cannot be undone',
  当前所在: 'Current',
  '领先 {v0}': 'Ahead {v0}',
  '最近推送 {v0}': 'Last pushed {v0}',
  '变更请求：{v0}': 'Change request: {v0}',
  去分支页恢复: 'Restore on the Branches page',
  '分支「{v0}」已在另一台设备归档': 'Branch “{v0}” was archived on another device',
  '在这里保存的修改只留在此设备，恢复分支后才能推送':
    'Changes saved here stay on this device; restore the branch before you can push',
  分支改名: 'branch rename',
  归档分支: 'branch archive',
  恢复分支: 'branch restore',
  另一个标签页正在删除分支: 'Another tab is deleting a branch',
  此分支已在另一台设备删除: 'This branch was deleted on another device',
  '在「我的修改」页的需要处理里另存为新分支或放弃修改':
    'Save as a new branch or discard the changes under Needs attention on the My changes page',
  已推送的分支不能在这里归档: 'A pushed branch cannot be archived here',
  '{v0} 关闭了你开启的自动合并': '{v0} turned off the auto-merge you enabled',
  '为变更请求 {v0} 开启了通过后自动合并': 'Enabled auto-merge on approval for change request {v0}',
  主干保护为无需审核时没有自动合并: 'Auto-merge is not available when main protection is set to no review',
  '关闭了 {v1} 为变更请求 {v0} 开启的自动合并': 'Turned off the auto-merge {v1} enabled on change request {v0}',
  '关闭了变更请求 {v0} 的自动合并': 'Turned off auto-merge on change request {v0}',
  '关闭了变更请求 {v0}，{v1} 开启的自动合并随之关闭':
    'Closed change request {v0}; the auto-merge {v1} enabled was turned off with it',
  关闭自动合并: 'Turn off auto-merge',
  '向分支 {v0} 推送了新版本，{v1} 开启的自动合并因来源有新版本而关闭':
    'Pushed new versions to branch {v0}; the auto-merge {v1} enabled was turned off because the source has new versions',
  '已开启通过后自动合并（{v0} 开启）': 'Auto-merge on approval is on (enabled by {v0})',
  '批准了变更请求 {v0}，{v1} 开启的自动合并因开启者已没有合并权而失效':
    'Approved change request {v0}; the auto-merge {v1} enabled lapsed because they no longer have merge permission',
  '批准了变更请求 {v0}，{v1} 开启的自动合并因来源有新版本而失效':
    'Approved change request {v0}; the auto-merge {v1} enabled lapsed because the source has new versions',
  '批准到位，按 {v1} 开启的自动合并把变更请求 {v0} 合并到主干':
    'Approvals complete: merged change request {v0} into main through the auto-merge {v1} enabled',
  批准并合并: 'Approve and merge',
  '批准并合并了变更请求 {v0}': 'Approved and merged change request {v0}',
  '撤回了变更请求 {v0} 的送审，{v1} 开启的自动合并随之关闭':
    'Withdrew change request {v0} from review; the auto-merge {v1} enabled was turned off with it',
  未开启通过后自动合并: 'Auto-merge on approval is off',
  '条件已全部满足，但自动合并只在批准时触发：需由有合并权的成员手动合并':
    'All conditions are met, but auto-merge only runs on approval: a member with merge permission needs to merge manually',
  '自动合并已关闭：变更请求被关闭': 'Auto-merge turned off: the change request was closed',
  '自动合并已关闭：变更请求被撤回': 'Auto-merge turned off: the change request was withdrawn',
  '自动合并已关闭：来源分支有了新版本': 'Auto-merge turned off: the source branch has new versions',
  '自动合并已失效：开启者已没有合并权，需重新开启':
    'Auto-merge lapsed: the member who enabled it no longer has merge permission; enable it again',
  '自动合并已失效：批准到位时开启者已没有合并权，需重新开启或由有合并权的成员手动合并':
    'Auto-merge lapsed: when approvals completed, the member who enabled it no longer had merge permission; enable it again or have a member with merge permission merge manually',
  '自动合并已失效：来源分支有了新版本': 'Auto-merge lapsed: the source branch has new versions',
  自动合并已开启: 'Auto-merge is already on',
  自动合并没有开启: 'Auto-merge is not on',
  自动合并的开关: 'auto-merge toggle',
  通过后自动合并: 'Auto-merge on approval',
  '主干版本数已用 {v0} / {v1} 个版本': 'Main versions used: {v0} / {v1}',
  '存储已用 {v0} / {v1}': 'Storage used: {v0} / {v1}',
  '当前离线，显示的是上次读到的值（{v0}）': 'Offline: showing the values last read ({v0})',
  接近上限: 'Near limit',
  '正在读取用量…': 'Reading usage…',
  用量与配额: 'Usage and quota',
  用量接近上限: 'Usage near limit',
  '把 {v0} 加为成员': 'Added {v0} as a member',
  '把 {v0} 加为成员，角色为 {v1}': 'Added {v0} as a member with the {v1} role',
  设置了工作台的配额: 'Set the workbench quota',
  '设置了工作台的配额：版本数 {v0} → {v1}，存储配额 {v2} → {v3}':
    'Set the workbench quota: versions {v0} → {v1}, storage {v2} → {v3}',
  部署默认值: 'deployment default',
  正在读取数据模式: 'Loading the data schema',
  这条分支还没有版本: 'This branch has no versions yet',
  '分支「{v0}」，所有者 {v1}': 'Branch “{v0}”, owned by {v1}',
  正在读取这条分支的改动: 'Loading the changes on this branch',
  '更新了分支 {v0}，变更请求 {v1} 随之改指到更新后的这条分支':
    'Updated branch {v0}; change request {v1} now points to the updated branch',
  '覆盖了主干的更新 {v0} 处，与更新前不一致 {v1} 处':
    'Overrides of main updates: {v0}; differences from before the update: {v1}',
  '另有 {v0} 处未逐一列出': '{v0} more not listed',
  超过工作台的配额: 'Workbench quota exceeded',
  配额必须是正整数: 'Quotas must be positive integers',
  '配额由部署方设置；需要提高时联系部署方': 'Quotas are set by the deployer; contact the deployer to raise them',
  '主干版本数：{v0} / {v1} 个版本（{v2}%）': 'Main versions: {v0} / {v1} ({v2}%)',
  '存储：{v0} / {v1}（{v2}%）': 'Storage: {v0} / {v1} ({v2}%)',
  '上次读取：{v0}': 'Last read: {v0}',
  '配额设置不合法：必须是正整数，份额在 1～100 之间':
    'Invalid quota setting: must be a positive integer, and the share must be 1–100',
  '主干已有 {v0} 个版本：新设备首次进入需要下载全部历史':
    'Main has {v0} versions: a new device downloads the full history on first entry',
  // 工作台的概览、搜索与命令面板（ADMIN-US-247）
  概览: 'Overview',
  搜索: 'Search',
  '正在打开工作台副本…': 'Opening the workbench copy…',
  '正在为搜索建立索引，完成后即可搜索': 'Building the search index. You can search once it finishes',
  '{v0} 条': '{v0} records',
  未推送: 'Unpushed',
  分支状态: 'Branch status',
  尚未检查: 'Not checked yet',
  待拉取: 'To pull',
  尚未读到: 'Not loaded yet',
  待我审核: 'Awaiting my review',
  记录搜索失败: 'Record search failed',
  '范围是当前分支在此设备上的数据，含未推送的修改':
    'Searches this device’s data on the current branch, including unpushed changes',
  输入关键词搜索记录: 'Type a keyword to search records',
  搜索记录: 'Search records',
  '搜索暂不可用：此工作台副本没有装上搜索': 'Search is unavailable: search is not installed in this workbench copy',
  '搜索暂不可用：为搜索建立索引失败（{v0}）。实体页、概览、推送与拉取照常可用':
    'Search is unavailable: building the search index failed ({v0}). Entity pages, the overview, push and pull still work',
  加载更多: 'Load more',
  '正在搜索…': 'Searching…',
  '搜索失败：{v0}': 'Search failed: {v0}',
  没有找到匹配的记录: 'No matching records',
  // 分支移交与审核资格（ADMIN-US-254）
  只有分支所有者或管理员可以移交这条分支: 'Only the branch owner or an administrator can hand over this branch',
  只能移交给有编辑权的其他成员: 'You can only hand a branch over to another member who can edit',
  这条分支已有待接收的移交: 'This branch already has a handover waiting to be accepted',
  这条移交已撤回或已失效: 'This handover was withdrawn or is no longer valid',
  只有接收方本人可以答复这条移交: 'Only the recipient can answer this handover',
  '你没有编辑权，不能接收移交': 'You cannot accept a handover without edit permission',
  '只有发起人、分支所有者或管理员可以撤回这条移交':
    'Only the person who started it, the branch owner or an administrator can withdraw this handover',
  '已合并的分支只读留档，不能移交': 'A merged branch is kept read-only and cannot be handed over',
  只有分支的当前或历任所有者可以另存这条分支:
    'Only a current or former owner of this branch can save it as a new branch',
  '你持有过或写过这条分支，不能撤销阻塞意见':
    'You have owned or written to this branch, so you cannot dismiss blocking feedback',
  '你是这条分支的当前或历任所有者，不能审核它的变更请求':
    'You are a current or former owner of this branch, so you cannot review its change request',
  '你写过这条分支上的版本，不能审核它的变更请求':
    'You wrote versions on this branch, so you cannot review its change request',
  '把分支 {v0} 从 {v1} 移交给了自己': 'took over branch {v0} from {v1}',
  '发起把分支 {v0} 移交给 {v1}': 'offered branch {v0} to {v1}',
  '接收了 {v1} 移交的分支 {v0}': 'accepted branch {v0} from {v1}',
  '拒绝了分支 {v0} 的移交': 'declined the handover of branch {v0}',
  '撤回了分支 {v0} 的移交': 'withdrew the handover of branch {v0}',
  '移交…': 'Hand over…',
  撤回移交: 'Withdraw handover',
  接收: 'Accept',
  团队分支: 'Team branches',
  同事还没有已推送的分支: 'Your colleagues have no pushed branches yet',
  需要联网才能刷新团队分支: 'Connect to the internet to refresh team branches',
  '需要联网才能刷新团队分支；下面是 {v0} 读到的':
    'Connect to the internet to refresh team branches; shown below as read at {v0}',
  已归档的筛选: 'Archived filter',
  待你接收: 'Waiting for you to accept',
  '待 {v0} 接收': 'Waiting for {v0} to accept',
  '所有者：{v0}': 'Owner: {v0}',
  移交分支: 'Hand over branch',
  '把分支「{v0}」交给另一名有编辑权的成员': 'Hand branch “{v0}” over to another member who can edit',
  '接收方接收之后才生效。对方会看到：接收后你不能审核这条分支的变更请求':
    'It takes effect once the recipient accepts. They will see: once you accept, you cannot review this branch’s change request',
  接收方: 'Recipient',
  移交: 'Hand over',
  '工作台里没有其他有编辑权的成员，暂时不能移交':
    'No other member of the workbench can edit, so the branch cannot be handed over yet',
  '{v1} 要把分支「{v0}」移交给你': '{v1} wants to hand branch “{v0}” over to you',
  '{v1} 接收了分支「{v0}」': '{v1} accepted branch “{v0}”',
  '{v1} 拒绝接收分支「{v0}」': '{v1} declined branch “{v0}”',
  这条移交已撤回或已答复: 'This handover was withdrawn or already answered',
  这条移交已失效: 'This handover is no longer valid',
  这条分支已不再由你管理: 'You no longer manage this branch',
  接收后你不能审核这条分支的变更请求: 'Once you accept, you cannot review this branch’s change request',
  // 接替已送审的分支（ADMIN-US-257）
  '变更请求会跟到更新后的分支，已有的批准需要重新给出':
    'The change request moves to the updated branch; existing approvals must be given again',
  审核中的变更请求需要撤回: 'The change request under review needs to be withdrawn',
  答复移交: 'handover answer',
  主干版本数: 'main versions',
  存储: 'storage',
  分支版本数: 'branch versions',
  分支存储: 'branch storage',
  超限项: 'Exceeded item',
  '推送被拒：工作台的{v0}已达配额（已用 {v1}，配额 {v2}）。修改都在此设备，可以导出修改清单':
    'Push rejected: the workbench {v0} quota is reached (used {v1}, quota {v2}). Your changes stay on this device; you can export the change list',
  '推送被拒：已达你在工作台的分支用量份额（{v0}：已用 {v1}，份额 {v2}）。修改都在此设备，可以导出修改清单':
    'Push rejected: you reached your branch usage share in the workbench ({v0}: used {v1}, share {v2}). Your changes stay on this device; you can export the change list',
  '配额由部署方设置，请联系部署方提高': 'Quotas are set by the deployer; contact the deployer to raise them',
  '请联系管理员：{v0}': 'Contact an admin: {v0}',
  数据库已连接: 'Database connected',
  数据库未连接: 'Database disconnected',
  '正在连接数据库…': 'Connecting to database…',
  '记录总数：{v0}': 'Total records: {v0}',
  当前分支还没有记录: 'The current branch has no records yet',
  '在实体页用「+ 新增」录入，统计卡会随数据变化自动更新':
    'Add records with “+ New” on an entity page; the cards update as the data changes',
  // 「我的修改」与历史合成一页、照 GitHub Desktop（2026-12-08）
  修改与历史: 'Changes and history',
  筛选修改: 'Filter changes',
  没有符合筛选的修改: 'No changes match the filter',
  // 修改清单的树形 / 列表与「隐藏相同项」（2026-12-10）
  隐藏相同项: 'Hide identical items',
  '隐藏没有字段差异的记录（字段改回了原值，或新增的记录没有填数据）':
    'Hide records with no field differences (changed back to the original values, or new records with no data filled in)',
  以列表形式查看: 'View as list',
  以树形查看: 'View as tree',
  '没有可显示的修改：{v0} 项相同的修改已隐藏': 'No changes to show: {v0} identical changes are hidden',
  '已隐藏 {v0} 项相同的修改': '{v0} identical changes hidden',
  // 修改页签右栏的「查看这个版本的完整数据」（2026-12-11）：云端基线版本叠上未推送的修改
  完整数据: 'All data',
  需要联网才能读取这个版本的完整数据: 'Reading all data of this version needs a connection',
  '这条分支上没有还没推送的修改。下面是一些可以接着做的事：':
    'There are no unpushed changes on this branch. Here are some things you can do next:',
  '拉取 {v0} 个版本': 'Pull {v0} versions',
  '云端有此设备尚未拉取的版本，拉取后实体页显示最新的数据':
    'The cloud has versions this device has not pulled yet. Pull them to see the latest data on entity pages',
  在实体页修改数据: 'Change data on entity pages',
  '保存即进入当前分支，修改会列在左边，推送之前可以逐条核对':
    'Saved changes go to the current branch and are listed on the left, so you can review each one before pushing',
  打开概览: 'Open overview',
  管理分支: 'Manage branches',
  '查看我的分支与团队分支，切换、改名、归档或删除':
    'See your branches and team branches; switch, rename, archive or delete them',
  打开分支页: 'Open branches',
  '推送到 {v0}': 'Push to {v0}',
  本分支: 'This branch',
  本分支的版本: 'Versions on this branch',
  '选一个版本，查看它改了哪些记录': 'Select a version to see which records it changed',
  这个版本不在当前分支的历史里: 'This version is not in the current branch’s history',
  复制完整的版本标识: 'Copy the full version ID',
  查看改动的记录: 'View changed records',
  这个版本没有数据变化: 'This version has no data changes',
  '改动的记录（{v0}）': 'Changed records ({v0})',
  改动的记录: 'Changed records',
  新增后又删除: 'Added then deleted',
  调整左栏宽度: 'Resize the left column',
  // 审计页照 GitHub 拉取请求（2026-12-08）
  今天: 'Today',
  昨天: 'Yesterday',
  按类别查看: 'Filter by category',
  '{v0} 把分支 {v1} 合并进主干': '{v0} merged branch {v1} into main',
  '{v0} 合并进了主干': '{v0} merged into main',
  打开变更请求: 'Open the change request',
  在历史里查看这个主干版本: 'View this main version in history',
  在变更请求里查看全部版本: 'View all versions on the change request',
  // 分支页照 GitHub branches（2026-12-08）
  默认: 'Default',
  分支视图: 'Branch views',
  搜索分支: 'Search branches',
  '搜索分支…': 'Search branches…',
  没有匹配的分支: 'No matching branches',
  更新: 'Updated',
  '落后 | 领先': 'Behind | Ahead',
  复制分支名称: 'Copy branch name',
  // 分支页新建变更请求（2026-12-08，D-33）
  新建变更请求: 'New change request',
  '这条分支还没有推送过修改：先推送，再新建变更请求':
    'This branch has no pushed changes yet: push first, then create a change request',
  // 变更请求照 GitHub 拉取请求：列表 /pulls 与三页签详情 /pull/:id（2026-12-08，D-33）
  打开: 'Open',
  变更请求状态: 'Change request state',
  '搜索变更请求…': 'Search change requests…',
  搜索变更请求: 'Search change requests',
  没有匹配的变更请求: 'No matching change requests',
  没有匹配的可提及成员: 'No matching members to mention',
  没有打开的变更请求: 'No open change requests',
  没有已关闭的变更请求: 'No closed change requests',
  '分支推送之后，用「新建变更请求」、分支页或「我的修改」页送审；审核通过并通过检查后合并进主干。':
    'After you push a branch, submit it for review with “New change request”, the Branches page or My changes; once it is approved and the checks pass, it merges into main.',
  '{v0} 发起': 'opened by {v0}',
  '选择要合并到主干的分支。仅包含已推送的修改。':
    'Choose a branch to merge into main. Only pushed changes are included.',
  '请先推送本地修改，再新建变更请求。': 'Push your local changes before creating a change request.',
  '当前分支已有审核中的变更请求。': 'This branch already has a change request under review.',
  '暂无可选分支。只能选择已推送且未在审核中的分支。':
    'No branches available. Choose a branch with pushed changes and no pending review.',
  回到变更请求列表: 'Back to change requests',
  找不到这条变更请求: 'Change request not found',
  '它可能已被删除，或地址不完整。': 'It may have been deleted, or the address is incomplete.',
  '{v0} 请求把 {v1} 合并进 {v2}': '{v0} wants to merge {v1} into {v2}',
  '{v0} 的 {v1} 已合并进 {v2}': '{v1} by {v0} was merged into {v2}',
  变更请求页签: 'Change request tabs',
  对话: 'Conversation',
  '{v0} 发起了这条变更请求': '{v0} opened this change request',
  没有说明: 'No description',
  变更请求信息: 'Change request details',
  '{v0}：{v1}/{v2}': '{v0}: {v1}/{v2}',
  '{v0} 退回修改': '{v0} sent it back',
  在分支页查看: 'View on the Branches page',
  你会收到这条变更请求的动态通知: 'You will be notified of activity on this change request',
  '订阅之后，这条变更请求的动态会通知你': 'Subscribe to be notified of activity on this change request',
  '{v0} 位参与者': '{v0} participants',
  '{v0} 批准了': '{v0} approved',
  '{v0} 撤销了 {v1} 的阻塞意见': "{v0} dismissed {v1}'s blocking review",
  // 「此设备上的数据」里应用自己的本机数据（ADMIN-US-284 AC#12）
  移除工作台副本时一起移除: 'Removed together with the workbench copy',
  // 公开目录的版本清单与共享快照（US-248，server/catalog-snapshot.ts）
  '公开目录暂时读不到，请稍后重试': 'The public catalog cannot be read right now. Try again later',
  快照的版本不对: 'The snapshot version is not valid',
  快照的远端身份不对: 'The snapshot belongs to another backend'
};
/** 中文消息表，供应用的 i18n 运行时注册：消息键为 `collaboration.<中文原文>`，值就是中文原文。 */
export const collaborationZhMessages = Object.fromEntries(
  Object.keys(collaborationEnglish).map(key => [`collaboration.${key}`, key])
);
/** 英文消息表，供应用的 i18n 运行时注册：消息键为 `collaboration.<中文原文>`，值是英文译文。 */
export const collaborationEnMessages = Object.fromEntries(
  Object.entries(collaborationEnglish).map(([key, value]) => [`collaboration.${key}`, value])
);
