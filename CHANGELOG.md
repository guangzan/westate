# Changelog

## 0.1.0

首个公开版本。

### 核心

- `defineStore`：state / getters / actions，动作级批处理，`$patch`、`$reset`、`$subscribe`、`$dispose`。
- `defineConfig({ patchPage?, patchComponent?, devMode? })`：包装全局 `Page` / `Component`，页面/组件只需声明 `store` 字段；自动映射 state/getters、注入 actions、管理生命周期。两个补丁开关默认开启，关闭后仅应用 `devMode`。
- `devMode` 默认关闭，只控制开发期警告；错误始终输出。不再根据 `envVersion` / `NODE_ENV` 自动检测。

### 进阶

- `westate/advanced`：`reactive`、`snapshot`、`toRaw`、`isReactive`、`markRaw`、`bindData`、`getBinding`、`batch`、`flushTaskQueue`。
- 不 re-export alien-signals 原语；需要时直接依赖上游。

### 绑定

- 微任务合并、路径级 diff、数组阈值策略、512 KiB 分片、失败恢复与 `refresh()`。
- `store` 支持实例形态与函数视图：实例全自动映射 state/getters 与 actions；函数视图用普通值映射 data、函数值注入方法，且不设置 `$store`。
- 映射与注入采用严格冲突策略：data / properties / methods / `$store` / 框架保留名冲突均在注册阶段抛错。
- 函数视图的键集合在注册时冻结，运行期视图错误交给 `binding.onError`。

### 持久化

- `westate/persist`：路径/选择器持久化、防抖、版本迁移、自定义 storage。

### 工程

- 三个入口：`westate`、`westate/advanced`、`westate/persist`。
- ESM + CJS + 完整 d.ts；alien-signals 作为运行时依赖外部化，三个入口共享同一实例。
- 响应式节点表、调度队列与 devMode 使用全局单例，跨入口导入时行为一致。
- Vitest 测试与覆盖率门槛、体积门禁、CI、原生小程序示例。
