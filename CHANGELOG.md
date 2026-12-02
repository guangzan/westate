# Changelog

## Unreleased

### 破坏性变更

- 状态原语改为 [Preact Signals](https://preactjs.com/guide/v10/signals/#api) 形状：`signal(initial?)` 返回可写信号，用 `.value` 读写，并提供 `.peek()` / `.subscribe(fn)` / `valueOf()` / `toString()` / `toJSON()`；`computed(getter)` 返回只读信号，同样用 `.value` 读取。此前的可调用形式 `count()` / `count(2)` / `double()` 不再支持。
- 新增并公开 `effect(fn)`、`batch(fn)`、`untracked(fn)`、`action(fn)` 以及 `ReadonlySignal<T>` / `EffectStop` 类型；`untrack()` 更名为 `untracked()`。`batch` 由此前不公开变为公开。
- `persistStore()` 改为异步函数，返回 `Promise<PersistHandle>`；恢复不再保证在页面注册前同步完成。
- `PersistStorage` 的 `get` / `set` / `remove` 允许返回 Promise；默认 storage 优先使用微信异步 API，其次 `wx.*StorageSync`、`localStorage`、内存。
- `PersistHandle` 的 `stop()` / `flush()` / `clear()` 改为返回 `Promise<void>`；写入采用单队列 + latest-wins，`stop()` 先停订阅再 flush，`clear()` 等待在途写入后删除。
- `persistStore()` 的 `migrate` / `apply` 允许返回 Promise；`selector` 必须同步，返回 Promise 会走 `onError` 并跳过写入。
- 公开入口不再导出 `reactive` / `Reactive` 类型、`isReactive`、`toRaw`、`flushTaskQueue`；它们保留为内部实现，`signal()` 继续自动代理普通对象/数组。
- 所有运行时 API 与类型从单一入口 `westate` 导出：`defineStore`、`defineConfig`、`signal`、`computed`、`effect`、`batch`、`untracked`、`action`、`snapshot`、`bindData`、`persistStore`。
- 不再公开 `markRaw`，保留为内部实现；`batch` 重新公开为状态原语，绑定合并仍由微任务完成，action 自动批处理。
- 不再公开 `getBinding`；`getBinding` 改为内部实现。
- 移除手动刷新 API：绑定在 `onHide` 期间保持，`setData` 失败后下一次 flush 自动全量重发；绑定 handle 只保存在内部 WeakMap 中供生命周期释放。
- `bindData()` 返回的 `DataBinding` 收窄为仅 `dispose()`；`keys`、`flush`、`disposed` 仅作为内部实现。
- 移除 `Symbol.for('westate.raw')` / `Symbol.for('westate.isReactive')` 代理逃生口；`toRaw()` / `isReactive()` 继续以内部 WeakMap 实现。
- 移除页面/组件的 `binding` 字段、公开 `BindOptions` 和 `bindData()` 的 options 参数；绑定错误统一 `reportError`，`scheduler` 一并移除，绑定始终在微任务中合并写入。
- 移除 store 表面 `$subscribe(callback, options?)` 以及 `StoreSubscriber` / `SubscribeOptions` 类型。需要监听状态时用公开的 `effect()` 读取 `$state` 或具体字段；仅为它服务的 `mutationEpoch` 与同步重入补发逻辑一并移除，状态写入不再维护共享计数器。
- `persistStore().selector` 和 `persistStore().apply` 现在只接收 state，不再暴露 action / getter。
- `defineStore` 改为 `defineStore(setup)`，不再接收 `id`；store 表面移除 `$id`。
- 移除 `$patch`、`$dispose`、`$disposed`。批量写入放在 action 内，监听变化用 `effect()`。
- `persistStore()` 不再依赖 `$patch`；恢复时只写回当前 state 键。

### 修复

- `connectPage()` / `connectComponent()` 现在在注册阶段拒绝字符串、数字、数组等非 store 输入并抛 `TypeError`；此前真值原语会进入自动模式，把字符串字符或数组索引当成 data 键。
- 持久化编码支持 `Invalid Date`：不再因 `toISOString()` 抛 `RangeError` 导致该值（以及之后的每次写入）永久写不进去，恢复时重新得到 `Invalid Date`。
- `persistStore({ paths })` 恢复前会校验路径根键并回读写入结果；state 改名或删除根键时不再静默丢弃旧数据，也不会在后续 flush 中用 `undefined` 覆盖存储。
- `persistStore({ paths })` 恢复时不再为缺失或非对象的中间段创建 `{}` / `[]`；`user: null` 或空数组不会因为旧路径被物化，已有对象上新增叶子字段的行为保持不变。
- `persistStore()` 在入口拒绝非数组、非字符串或空字符串的 `paths`，避免字符串被逐字符当成路径。
- 冻结的普通对象/数组现在按 raw 值读取，不再触发 Proxy 不变量 `TypeError`；`snapshot()`、`bindData` 与 `persistStore` 对冻结常量也能正常工作。
- 数组 `includes` / `indexOf` / `lastIndexOf` 在代理未命中时会回查 raw 数组，`list.includes(rawObject)` 能正确返回结果。
- 宿主全局对象不再强依赖 `globalThis`：按 `globalThis` → `global` → `self` → `window` 回退，兼容未暴露 `globalThis` 的旧微信基础库。
- ESM 与 CJS 产物都内联 `alien-signals`，两条入口均自包含，避免微信「构建 npm」解析只有 `exports`、没有 `main` 的依赖时失败；`alien-signals` 同时从运行时依赖移至 devDependencies。
- `setData` 失败后，即使之后变化的是其他键，之前失败的键也会在下一次 flush 触发完整重发；保留失败值直到成功。
- 拒绝 `setData`、`selectComponent`、`createSelectorQuery`、`triggerEvent`、`animate` 等小程序运行时方法名作为 action，避免覆盖实例 API。
- `snapshot()` 现在拒绝 `Map` / `Set` / 类实例，错误信息包含字段路径与类型；不再把不可通过 `setData` 传输的引用当成普通值。
- 通过 store getter 读取深层 state 时会追踪整棵子树，嵌套对象变化能正确触发依赖它的 effect。
- 函数视图的数据键变成函数、或不再返回某个 action 时会给出开发期警告，并保留最后一次有效值/定义。
- `persistStore()` 恢复失败（读取异常、非法 JSON、`migrate`/`apply` 抛错、路径载荷不是对象、信封缺少 `d`）后不再写入默认值，`handle.restored` 返回 `false`；`clear()` 成功后重新允许写入。
- 持久化编码补齐 `undefined`、`NaN`、`±Infinity`、`-0` 与 `Date` 的往返；字符串、布尔和 `null` 原样写入，用户数据中的 `__westate_type__` 键不再与内部标记冲突。
- `persistStore()` 使用 `selector` 时必须提供 `apply`，否则直接抛 `TypeError`，避免持久化了无法自动恢复的数据。
- 写入失败但已有更新版本待写时，队列继续写入最新值，而不是丢弃更新。
- 路径解析不再把 `007` 这类前导零键转成数字 `7`，仅规范数字段（`0`、`10`）转换。
- 访问器 setter 现在通过代理调用，`this.x = ...` 不会再绕过响应式；等值短路也不会跳过 setter。
- 数组支持 `delete list[i]` 与 `Object.defineProperty(list, i, ...)`，不再因缺少属性信号表抛 `TypeError`。
- 数组 mutator 返回结果保持响应式：`sort/reverse/fill/copyWithin` 返回代理，`pop/shift/splice` 返回的元素为代理。
- 已代理对象作为嵌套初始值时会复用现有代理，修复二次包裹和 `toRaw` 不稳定。
- 支持 symbol 数据键的依赖追踪，并修正 `defineProperty` 新增 accessor 时的键集合通知。
- 重复打包的 westate 副本现在共享同一份 alien-signals 运行时，跨副本创建的 store 与 `bindData()` 绑定仍能互相触发。
- `signal()` / `computed()` 区分 `+0` 与 `-0`，从持久化恢复 `-0` 时不会被等值短路吞掉。
- 访问器 setter 只修改闭包变量时也会立即失效 getter 缓存，effect 能收到新值。
- 数组的继承成员（如 `__proto__`）不再被包装成响应式代理，读取原型保持原对象。
- `setData()` 返回 rejected Promise 时按同步失败处理：标记未知基线并在下一次 flush 全量重发，不再静默丢失页面数据；多个在途请求乱序失败时保留最新一次尝试的值。
- `setData()` 在绑定 `dispose()` 后不再处理迟到的 rejection；返回实例自身时不会被误判为 thenable。
- 绑定 diff 不再重复下发时间相同的 `Date` 兄弟字段，同时保留 `Invalid Date` 的既有替换行为。
- store 的属性描述符只对真实成员生效：未知键的 `hasOwnProperty` 为 false，state 描述符提供实时 getter/setter。
- `persistStore({ paths })` 在路径根键或中间段无法写回时直接标记恢复失败并停止自动写入，避免用默认值覆盖可能仍可恢复的旧数据。
- `persistStore().clear()` 会复校验 `paths`，配置仍然无效时保持关闭写入，避免恢复后每次状态变化重复报错。
- `persistStore({ paths })` 的路径恢复在 `batch()` 中执行，同步 effect 不会再观察到只恢复了一部分的中间状态。
- ESM gzip 体积预算从 15 KiB 调整为 18 KiB：ESM 也内联 alien-signals 运行时后增加约 2.3 KiB，`pnpm size` 继续作为 CI 关卡。

### 文档

- `bindData()` 补充组件 `properties` 场景测试与用法说明，并注明属性本身不是响应式来源。
- 修正 `bindData` 旧签名、`binding.flush()` 和 `connectPage` / `connectComponent` 的过时示例，移除 `signal()` JSDoc 中对未导出 `markRaw()` 的引用。
- `bindData()` 运行时只返回 `{ dispose() }`；文档不再拆分，`docs/api.md`、`docs/internals.md`、`docs/recipes.md` 全部合并进 `README.md`。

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
