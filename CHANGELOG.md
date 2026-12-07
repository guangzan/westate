# Changelog

## 0.1.1-alpha.5

### 新增

- 支持 `Behavior`。`defineConfig()` 默认包装全局 `Behavior`（`patchBehavior`），Behavior 的 `data` 可以声明 `selectState()`；页面或组件使用该 Behavior 后，在 `onLoad` / `attached` 时一次性绑定所有来源，嵌套 Behavior 会逐层合并。同一个 data 键在 Behavior 与页面/组件、或两个 Behavior 之间重复选择会在注册期抛错。全局没有 `Behavior` 时跳过包装。

### 修复

- README 快速开始的按钮绑定改为存在的方法：WXML 事件会传入 `event`，带参数的 action 用 `onIncrement()` 包一层。
- 持久化示例不再使用顶层 `await`，恢复流程放进 `App.onLaunch` 的异步函数。

### 类型

- `persistStore()` 的 `paths` 收窄为 `PersistPath<S>`：根键限定为 state 的键，嵌套段保持开放以容纳运行时数组下标；新增导出类型 `PersistPath`。

### 工程

- 接入 oxlint，并加入 `prepublishOnly` 与 CI；注意使用 `pnpm run lint`，`pnpm lint` 会被 pnpm 解释为运行 ESLint。
- 测试覆盖率门禁提升到 100%（statements / branches / functions / lines）。环境与不可达防御分支用 `/* v8 ignore */` 标注并写明原因。
- `engines.node` 收紧为 `>=22`，CI 只验证 Node 22。
- 体积门禁调整为每个入口 13 KiB gzip：Behavior 运行时使 gzip 从 11.7 KiB 增至约 12.1 KiB。
- CONTRIBUTING 与文档站同步更新，补充 `pnpm run lint`、`pnpm typecheck:dist`、示例准备/检查步骤。
- README 增加 Build Size 徽章。

## 0.1.1-alpha.4

### 工程

- 产物改用 terser 压缩。两个入口 gzip 从 12.2 KiB 降到 11.7 KiB，brotli 从 11.1 KiB 降到 10.6 KiB；目标仍为 ES2018，公开 API 与 CJS 入口自包含不变。体积门禁收紧到每个入口 12 KiB gzip。

## 0.1.1-alpha.3

### 工程

- 发版改为 antfu 风格自动流程：`pnpm release` 用 `bumpp` 提升版本、提交、打 tag、推送；tag 触发 workflow 后用 `changelogithub` 生成 GitHub Release notes。
- 预发布版本在 `latest` 仍为预发布时自动更新 `latest`，不再需要手动 `npm dist-tag add`。npm Trusted Publisher 已启用 `Allow npm dist-tag`。
- workflow 跳过已发布版本，重跑安全。

## 0.1.1-alpha.2

### 工程

- 产物 minify。ESM 与 CJS 两个入口都压缩，gzip 从 16.9 KiB 降到 12.2 KiB，brotli 从 14.9 KiB 降到 11.1 KiB；`npm pack` 从 62.7 kB 降到 48.1 kB。小程序「构建 npm」会把 `dist/index.cjs` 原样放进 `miniprogram_npm` 上传，这一项直接减少主包体积。体积门禁收紧到两个入口各 13 KiB gzip，防止回退。

## 0.1.1-alpha.1

### 变更

- 仓库与文档站地址统一为 xinhao：`https://github.com/guangzan/xinhao`、`https://guangzan.github.io/xinhao/`；发布包补充 `repository`、`homepage` 与 `bugs` 字段。

## 0.1.1-alpha.0

### 修复

- 接受跨 realm 的普通对象与 `Date`。小程序隔离上下文、`node:vm`、iframe 里的对象有另一个 `Object.prototype`，`isPlainObject` 改为检查原型链形状；`deepEqual`、`snapshot`、`bindData`、`persistStore` 改用标签判断 `Date`，不再依赖 `instanceof`。
- 微信「构建 npm」可以解析包入口。构建 npm 只读 `main`、给它补 `.js` 后缀，并且不读 `exports`；`main` 指向 `./dist/index.cjs` 时会被解析成 `dist/index.cjs.js` 并丢弃整个包。现在额外输出同内容的 `dist/index.cjs.js`，`main` 与 `exports` 保持 Node 语义不变。

### 工程

- 发布包不再携带 source map。`files` 只保留 `dist/*.js`、`dist/*.mjs`、`dist/*.cjs` 与 `dist/*.d.ts`，`npm pack` 从 168 KB 降到 74 KB；构建仍生成 map，仓库内调试不受影响。小程序的 `miniprogram_npm` 会被原样上传，未被 minify 的 CJS 本身可读，map 只会增加包体积。

## 0.1.0

首个公开版本。

### 核心

- `defineStore(setup)` 创建 setup store：`signal()` 成为 state，`computed()` 成为只读 getter，普通函数成为 action。setup 同步执行一次，state 键集合在定义期冻结；action 不绑定 `this`，通过闭包访问状态。store、`$state` 和 getter 返回深层只读视图，外部写、嵌套写、`delete` 与数组 mutator 都抛 `TypeError`，修改 state 只能走 action；类型层用 `DeepReadonly` / `DeepWritable` 同步约束。
- 状态原语采用 [Preact Signals](https://preactjs.com/guide/v10/signals/#api) 形状：`signal(initial?)` 用 `.value` 读写，并提供 `.peek()` / `.subscribe(fn)` / `valueOf()` / `toString()` / `toJSON()`；`computed(getter)` 用 `.value` 读取。深层对象/数组自动代理，按属性、数组索引与长度跟踪依赖。
- 公开 `effect(fn)`、`batch(fn)`、`untracked(fn)`、`action(fn)` 以及 `ReadonlySignal<T>` / `EffectStop` 类型；action 内的多次写入自动合并为一次通知。
- 所有运行时 API 与类型从单一入口 `xinhao` 导出：`defineStore`、`defineConfig`、`selectState`、`signal`、`computed`、`effect`、`batch`、`untracked`、`action`、`snapshot`、`bindData`、`persistStore`。
- `snapshot(value)` 把响应式值转换为可传给 `setData` 的普通 JSON 结构；`bindData(target, sources)` 提供手动绑定，返回的 handle 只有 `dispose()`。

### 页面与组件接入

- `defineConfig({ patchPage?, patchComponent?, devMode? })` 包装全局 `Page` / `Component`；没有 `selectState()` 的选项对象按同一引用透传，不增加额外行为。
- `selectState(reader)` 在 `data` 顶层声明字段，返回类型 `T`。注册时把 marker 替换为 `snapshot(reader())`，页面 `onLoad` / 组件 `attached` 后建立绑定，`onUnload` / `detached` 时释放。
- 页面在选项顶层直接引用 store action，组件把 action 放进 `methods`；`this.data` 与 action 签名由官方 `Page` / `Component` typings 自动推导。
- 每个声明字段独立订阅：未声明的 store 字段变化不产生 effect、快照或 `setData`。`data` 是只读快照，状态修改统一走 action。
- 注册期校验嵌套 `selectState`、非法 data 键、store action 放入 `data`、action 与 `data` / `properties` 冲突、框架保留名以及 Component 顶层的 store action。
- `selectState()` marker 未被 patched 构造器消费时（`defineConfig()` 缺失或关闭了对应补丁），在微任务中通过 `console.error` 报告，不会把空对象写进 `data`。
- 支持 Page `onLoad` / `onUnload` 与 Component `lifetimes` / 顶层 `attached` / `detached` 的平台写法，并保留用户已有钩子的调用顺序。

### 绑定

- 同一 tick 内的多次写入合并为一次 `setData`；对象/数组按路径 diff，只发送变化的字段（如 `user.profile.city`、`list[2].done`）。
- 数组变更采用阈值策略，小范围变化按索引发送，长度变化或大部分元素变化时整体替换；`setData` 失败后保留失败值，并在下一次 flush 自动全量重发。
- 组件 `properties` 场景可直接使用 `bindData()`；属性本身不是响应式来源。
- 自动绑定的 handle 保存在内部 `WeakMap`，由页面/组件生命周期释放；手动 `bindData()` 的 handle 由调用方管理。

### 持久化

- `persistStore(store, options)` 返回 `Promise<PersistHandle>`；支持整体保存 state、按 `paths` 保存，或 `selector` + `apply` 自定义读写。恢复是异步的，页面可以先用默认值渲染。`selector` 拿到只读视图，`apply` 拿到内部可写状态，是 action 之外唯一的写入口。
- 默认 storage 优先使用 `wx.getStorage` / `wx.setStorage` / `wx.removeStorage`，回退到 `wx.*StorageSync`、`localStorage`，最后是内存；自定义 `PersistStorage` 的 `get` / `set` / `remove` 可以同步或异步返回。
- 写入采用单队列 + latest-wins + `debounce`；`stop()` / `flush()` / `clear()` 都返回 `Promise<void>`，错误交给 `onError`。
- 存储值使用固定结构 `{ __xinhao__: 1, v, d }`，结构不符的值按读取失败处理。`migrate` / `apply` 可以返回 Promise，`selector` 必须同步。
- 编码支持 `undefined`、`NaN`、`±Infinity`、`-0` 与 `Date`（含 `Invalid Date`）的往返；拒绝 `Map` / `Set` / 类实例 / 函数 / symbol / BigInt 等无法通过 `setData` 传输的值。
- 恢复失败（读取异常、非法 JSON、路径无法写回、`migrate` / `apply` 抛错）会关闭自动写入并以默认状态继续，避免默认值覆盖可能仍可恢复的数据；`clear()` 成功后可重新开启写入。

### 健壮性

- 冻结的普通对象/数组按 raw 值读取，`snapshot()` / `bindData` / `persistStore` 正常工作；数组继承成员不会被包装成响应式代理。
- 数组 mutator 返回值保持响应式；`delete list[i]`、`Object.defineProperty(list, i, ...)` 与 symbol 键都能正确跟踪。
- 访问器 setter 通过代理调用，等值短路不会跳过 setter；getter 缓存会立即失效。
- 宿主全局对象按 `globalThis` → `global` → `self` → `window` 回退，兼容未暴露 `globalThis` 的旧基础库。
- 重复打包的 xinhao 副本共享 alien-signals 运行时与识别标记，跨副本创建的 store、`selectState()` 与 `bindData()` 可以互相识别。
- `setData` 返回 rejected Promise 时按同步失败处理；多个在途请求乱序失败时保留最新值，`dispose()` 后忽略迟到的 rejection。
- store 的属性描述符只对真实成员生效，未知键的 `hasOwnProperty` 为 `false`，`$state` 为非枚举属性。
- persist 的路径恢复在 `batch()` 中执行；根键或中间段无法写回时按恢复失败处理，不使用 `undefined` 覆盖存储。

### 工程

- 单一入口输出 ESM + CJS + 完整 d.ts；两个格式都内联 alien-signals，微信「构建 npm」无需解析外部运行时依赖。
- Vitest 测试与覆盖率门槛、ESM gzip 18 KiB 体积门禁、CI 和原生小程序示例。
- `test/types/weapp.ts` 使用官方 `miniprogram-api-typings` 5.3.1 验证 `this.data` 与 action 签名推导。
