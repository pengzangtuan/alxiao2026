# 旧首页保留映射（邻里生活圈改版）

- 当前默认首页：`src/pages/index/index.tsx`，页面路由 `pages/index/index`，现为邻里生活圈信息流。
- 旧版首页真实备份：`src/pages/legacy-home/index.tsx`，页面路由 `pages/legacy-home/index`。
- 旧首页子组件：`src/pages/legacy-home/components/`，与旧首页一同完整保留，避免相对导入失效。
- 备份注册位置：`src/app.config.ts` 的 `subPackages`，独立分包 `pages/legacy-home`。
- 原首页样式：`src/pages/legacy-home/index.css`。
- TabBar 保持不变：`pages/index/index`、`pages/tuantuan/index`、`pages/user-center/index`，中央发布动作放在邻里生活圈首页内部悬浮按钮，不增加伪 Tab。

旧首页只作为工程内备用版本，不在新版首页提供默认跳转入口。如需恢复，将 `src/pages/legacy-home/index.tsx` 与其 `components` 恢复为 `src/pages/index/` 下对应文件即可；恢复前需先保存当前邻里生活圈首页。
