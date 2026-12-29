# 会话桥私有维护库

## 范围与来源

- 上游：https://github.com/heartmove/dsh-session-bridge ，分支 `master`。
- 初始上游提交：`893c86c768958626deaf6bb828d8a96096a85682`（`v0.9.2`）。保留完整可达历史与作者信息。
- 仅包含插件、定时器修复、隔离测试和维护配置；没有主项目、会话日志、DSH profile 或凭据。
- 上游在 `package.json` 声明 MIT；该提交未附独立 LICENSE 文件。本库保留原声明，不新增或改写上游授权。
- 包标为 `private: true`，防止误发 npm；上游发布工作流仍保留原作者账户限制，私库不会执行发布。

## 私有修订记录

`0.9.2-local.timer-compat.1`：当 Cordis 定时器属性无法读取时回退到原生接口，正确调用函数型取消句柄，保留旧宿主方法绑定。新增 19 项定时器回归。

版本清单与更新日志跟随上游，避免每次上游发版都因同一行版本号或日志标题而冲突。私库修订以 Git 提交标识，不发布到 npm。

## 自动同步规则

每天 **北京时间 11:17（UTC 03:17）** 检查一次，也可在 Actions 中手动运行 **Sync upstream safely**；本工作流配置推送到主分支时亦会自检。GitHub 定时执行可能延迟。

1. 获取上游 `master`，按完整历史合并，不挑选、跳过或重排依赖提交。
2. 无冲突才生成候选；上游涉及 `.github/`、`maintenance/`、`.gitmodules` 或私有定时器测试时一律转人工审查。
3. 在只读权限作业中，锁文件安装（禁用生命周期脚本），执行类型检查、构建、全部既有测试、新增定时器与同步测试、运行包挂载冒烟。
4. 仅全部成功才由新 runner 重建相同树；重新核对基线、上游提交和树哈希后正常推送，绝不 force push。
5. 冲突、验证失败或并发变化均停止，并创建/更新“上游同步需要人工处理”Issue；原主分支保留。

不向候选代码注入写令牌、npm token 或其他用户密钥；写令牌只在独立推送步骤使用。请勿向本工作流添加发布密钥。

## 本地使用

```sh
git remote -v
git pull --ff-only origin master
pnpm install --frozen-lockfile --ignore-scripts
pnpm typecheck
pnpm build
pnpm test
node --experimental-strip-types --test scripts/test-local-timers.mjs
node --test maintenance/test-sync-upstream.mjs
pnpm smoke
```

本库不会自动安装或热重载当前 DSH 插件。安装应另用插件管理器，不能直接修改 profile 的 node_modules。
构建产物遵从上游约定不入库；当前安装副本仍在原目录，创建本库不等于已恢复插件加载。

## 回退与人工处理

- 冲突时查看 Actions/Issue，在维护分支按根因解决并运行上述全部验证，再合并；不要用 `ours`/`theirs` 覆盖整个上游。
- 自动同步只新增合并提交；回退应新建 revert 提交，不重写已共享历史。
- 上游将来改动工作流或维护目录，即使文本无冲突也需人工审核，防止改变同步权限边界。
- 私库使用 GitHub Actions 分钟额度；依赖下载或供应链策略拒绝时停止，不关闭安全策略。
- 如果任务因账户账单或支出额度被 GitHub 拒绝启动，需要仓库所有者在 Billing & plans 处理；本流程不更改付款或额度设置。
