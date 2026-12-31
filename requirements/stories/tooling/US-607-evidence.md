# US-607 本机验收记录

对应故事见 [US-607 用 GitHub Actions 发布 npm 包](US-607-publish-from-github-actions.md)。

2026-12-31，Node 26.13.1、npm 11.20.0。只构建了三个包；没有向 npm 写过任何东西。

## 打包

`@aiao/utils`、`@aiao/rx-i18n`、`@aiao/rx-i18n-angular` 用 `release-pack.mjs` 的打包与核对函数打成 tgz。三个 package.json 里都没有 `workspace:`，兄弟包写成 `^0.0.33`，Angular 包的入口是构建后的 `fesm2022`。

## 发布

Verdaccio 用仓库的配置起在 4874，npm 用户配置只含替身令牌。发布脚本放在只有 `scripts/`、没有 `node_modules` 的目录里跑，与发布任务的检出相同。

这一轮之后加了「npm 上还没有的包一个也不发」，所以往空的 Verdaccio 里首次发布现在会停下；这条规则由用例覆盖，没有重跑 Verdaccio。

| 情形                                   | 结果                                     |
| -------------------------------------- | ---------------------------------------- |
| `--dry-run`                            | 列出 3 个，没有发布                      |
| 发布                                   | 发布 3 个，线上摘要与 tgz 相同           |
| 重跑                                   | 跳过 3 个                                |
| 撤掉 `@aiao/rx-i18n` 再跑              | 只补发它，跳过 2 个                      |
| `@aiao/rx-i18n-angular` 换成另一份内容 | 停下，点名这个包与两边的摘要，一个也没发 |
| 清单不变，换掉一个 tgz                 | 停在核对摘要                             |
| registry 停掉                          | 停在查询，报连不上                       |

## 真实仓库与 npm 上的只读核对

- `v0.0.33` 的检出上，`release-check.mjs tag` 通过，得到 `0.0.33` 与 `latest`；标签名写成 `v0.1.0` 时停下。
- `downstream` 与 `environment` 都停下：这个提交上还没有使用方状态，`npm` 环境还没有建。环境建好之后再跑一次 `environment`：审批人与标签规则都通过，停在「没有禁止管理员跳过审批」。
- 本机打的 `@aiao/utils@0.0.33` 与 npm 上的内容不同，`--dry-run` 停下并点名。
- `npm trust github @aiao/utils … --dry-run` 接受登记脚本用的全部参数，打印的仓库、文件、环境与权限都对。
