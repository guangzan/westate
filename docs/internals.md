# 设计原理

本文说明 `westate` 的内部结构、关键取舍与性能边界。

> 本文面向仓库贡献者，不随 npm 包发布。文中的 `toRaw()`、`isReactive()`、`Symbol.for(...)` 等都是内部实现，不构成公开 API。

## 1. 分层

```
┌──────────────────────────────────────────────┐
│ defineConfig（主入口）                       │  包装 Page/Component、生命周期、全局配置
├──────────────────────────────────────────────┤
│ 内部连接器（不公开）                         │  初始数据、动作注入、绑定建立
├──────────────────────────────────────────────┤
│ bindData（westate）                          │  effect → 快照 → diff → setData
├──────────────────────────────────────────────┤
│ defineStore（setup）                         │  signal / computed / action / 订阅
├──────────────────────────────────────────────┤
│ signal / computed（主入口包装）              │  品牌、自动 reactive、只读派生
├──────────────────────────────────────────────┤
│ reactive（内部）                             │  代理图 + 属性级 signal
├──────────────────────────────────────────────┤
│ alien-signals                                │  push-pull 响应式内核
└──────────────────────────────────────────────┘
```

alien-signals 只提供底层 `signal` / `computed` / `effect` / 批处理。小程序需要的「代理对象、setData 最小化、生命周期管理」由本库实现。

## 2. 代理图

每个被代理的普通对象对应一个 `ReactiveNode`：

```ts
interface ReactiveNode {
  raw: object | unknown[]
  proxy: object
  version: number          // 任意写入 +1
  versionSignal: Signal<number>
  keyVersion: number       // 键集合变化 +1
  keySignal: Signal<number>
  values?: Map<PropertyKey, Signal<unknown>>  // 普通对象：属性级信号
  accessorValues?: Map<PropertyKey, () => unknown> // 访问器：惰性 computed
  accessorVersion: number  // 访问器重定义/删除 +1
  accessorVersionSignal?: Signal<number>
  accessors?: Set<PropertyKey>                // getter/setter 属性
  lockedKeys?: Set<PropertyKey>               // $state 的冻结顶层键
}
```

### 对象读取

`state.user.name` 经历：

1. 根节点 `get('user')` → 读取 `user` 属性信号（依赖 1）；
2. 值是可代理对象 → 读取子节点 `versionSignal`（依赖 2），返回子代理；
3. 子节点 `get('name')` → 读取 `name` 属性信号（依赖 3）。

因此：

- `state.user.name` 依赖 `name` 信号，也依赖 `user` 节点版本；
- `state.user` 依赖父属性信号 + `user` 节点版本，任意子字段变化都会使它失效；
- `state.count` 只依赖 `count` 信号，`user` 的修改不会唤醒它。

额外追踪节点版本是有意的取舍：让「把整个子对象作为选择结果」的绑定保持正确。代价是读取兄弟字段的效果可能被唤醒；但绑定层会做快照 `deepEqual`，值未变就不会 `setData`。

不可配置且只读的数据属性（`Object.freeze()`、`writable: false` + `configurable: false`）直接返回 `descriptor.value`，不再包装子代理：Proxy 不变量禁止对这类属性返回不同值，而它们本身也无法重新赋值，跳过追踪不会丢失响应性。读取冻结对象内部的可变引用时按 raw 值处理，需要深层响应式时请保持对象可变，或只冻结不需要追踪的常量。

### 访问器

getter 被包成惰性 `computed`，以代理为 `this` 调用，因此只订阅 getter 实际读取的字段；`accessorVersionSignal` 负责在访问器被重定义或删除时使旧的 computed 失效。

setter 通过 `Reflect.set(raw, key, value, proxy)` 调用，`this` 是代理，setter 内部的 `this.x = ...` 会继续走写陷阱并更新属性信号，不会绕过响应式。

对象读取后如果返回值仍是可代理对象，`getAccessorValue()` 会在 computed 外再调用一次 `wrapValue()`，直接订阅子节点版本。这样即使 getter 每次返回同一个对象，嵌套修改也能唤醒 effect；这是 alien-signals 的 computed「返回值不变则不传播」语义下必须做的补偿。

### 数组

数组不为每个索引建信号，而是使用整个数组的 `version`：

- 任意读写索引、`length`、迭代都会追踪版本；
- `push/splice/sort/...` 包裹为一次批量「修改 + 版本 +1」；
- `delete list[i]`、`Object.defineProperty(list, i, ...)` 同样会更新版本和键集合；
- 元素为对象时，返回元素代理并追踪元素版本，因此修改 `list[1].title` 只唤醒读取该元素的 effect；
- `map/filter/...` 在代理上执行，回调收到代理元素；
- `includes/indexOf/lastIndexOf` 先在代理上查找，未命中时再按 `toRaw()` 在 raw 数组上回查，因此 `list.includes(rawObject)` 也能命中；
- 冻结数组（`Object.freeze([...])`）的元素同样按 raw 值返回，满足 Proxy 不变量；
- `pop/shift` 返回被移除元素的代理，`splice` 返回的元素也是代理，`sort/reverse/fill/copyWithin` 返回数组代理本身；
- 自定义 `Symbol.iterator` 保证 `for...of` 也返回代理。

数组整体版本化避免了 `splice` 后索引信号搬移/失效的复杂性与错误。

### 写入批处理

一次属性写入可能同时更新 `keySignal` 与 `versionSignal`。如果不加批量，第一个信号会立即刷新 effect，随后第二个信号再次刷新，导致一次写入触发两次执行。所有写陷阱都包在 `batch()` 中，保证一次逻辑写入只刷新一次。

每次实际写入还会递增共享的 `mutationEpoch`。`$subscribe({ flush: 'sync' })` 用它检测「回调内部又写了 state」：alien-signals 不会在 effect 执行期间重入自身，订阅因此会在微任务里补一次快照与通知；连续自写超过 100 次会停止补发并在开发模式告警。

### 锁定键

`$state` 的节点带 `lockedKeys`。写入或删除不在集合内的键、以及对 `$state` 的任意 `defineProperty`：

- 开发模式 `warn()`；
- 直接返回成功但不落盘，避免严格模式下 Proxy `set` 返回 `false` 触发 `TypeError`；
- 生产模式静默忽略。

这保证 state 键集合在定义期冻结，同时不影响嵌套对象的正常写入。

## 3. `signal` 与 `computed` 包装

主入口导出的 `signal` / `computed` 不是 alien-signals 的原始函数，而是薄包装：

- `signal(value)`：普通对象/数组在创建与每次写入时经过 `reactive()`；`Date` / `Map` / 类实例原样保存。
- `computed(getter)`：返回带 `COMPUTED_BRAND` 的函数。
- `signal` 返回带 `SIGNAL_BRAND` 的函数。

内部 `src/reactivity.ts` 仍直接使用 alien-signals 的原始 `signal` / `computed`。这一点很重要：`reactive()` 的属性信号、版本信号必须存原始值，不能走公开包装，否则会出现双层代理。

品牌使用 `Symbol.for('westate.signal')` / `Symbol.for('westate.computed')`，因此多份库副本之间仍能识别。`defineStore` 分类时先看 signal 品牌，再看 computed 品牌，最后才把普通函数当 action。

品牌也是类型层判别依据：

```ts
V extends Signal<infer T> ? T
  : V extends Computed<infer T> ? T
    : V extends AnyFunction ? V
      : never
```

没有品牌时，零参 action 和 `Computed<V>` 都是 `() => ...`，类型层无法区分。

## 4. setup store

`defineStore(setup)` 的流程：

1. 校验 `setup` 是函数；
2. 同步执行 setup 一次；
3. 遍历返回对象（`Reflect.ownKeys`）：
   - signal → `stateSignals: Map<string, Signal>`
   - computed → `getters: Map<string, Computed>`
   - 普通函数 → `actions: Map<string, Function>`
   - 其他 / symbol 键 / `$` 键 / 非法顶层键 → `TypeError`
4. 用 state 信号构造 `$state`：为每个键定义 accessor，getter 调 `signal()`，setter 调 `signal(value)`，再交给 `reactive()` 并锁定键集合；
5. 构造 store Proxy，写入元数据（getter/action 名称）。

store Proxy：

- 读：内置成员（`$state` / `$subscribe`）→ getter → action（缓存包装）→ state 信号；
- 写：只允许 state 键；getter/action/内置成员/未知键一律告警并忽略；
- `ownKeys` 汇总 state / getter / action / 内置成员；
- `Object.keys` 只枚举 state / getter / action（内置成员 descriptor 为非 enumerable），避免 `{...store}` 把函数带进页面 data。

action 包装：

```ts
const action = (...args) => batch(() => definition.apply(undefined, args))
```

不绑定 `this`；状态通过闭包访问。包装函数按名称缓存，保证 `store.action === store.action`。

`$state` 使用 accessor 而不是普通对象，是为了同时满足：

- `isReactive($state) === true`，可以直接传给 `reactive()` / `signal()` 而不二次包裹；
- `snapshot($state)` 能正常深拷贝；
- 内部 `toRaw($state)` 返回带 accessor 的 target，已有键的写入仍会落回信号；新增顶层键会绕过代理，属于内部逃生口，不对外暴露；
- 未知顶层键可被 `lockedKeys` 拦截。

没有 `$id` / `$patch` / `$dispose` / `$disposed` / `$reset`：store 是模块单例，订阅清理由 `$subscribe()` 返回的 stop 负责，重置由 setup 内的自定义 action 表达。

## 5. 绑定与 setData

### 5.1 每个字段一个 effect

```ts
for (const key of keys) {
  effect(() => {
    const next = snapshot(source())
    pending[key] = next
    schedule()
  })
}
```

`snapshot` 不只是复制，它在 effect 内遍历响应式代理，因此会订阅所访问的整棵子树。

- 实例形态的 source 是 `() => store[key]`，每个字段对应一个 effect。
- 函数视图会先用 `computed` 包住视图函数：一次状态变化只重新执行一次视图，再按注册时冻结的 data 键分别快照与 diff。
- 读取原始值时只有对应信号被订阅；读取对象时，对象的所有被遍历字段都被订阅。

### 5.2 微任务合并

同一 tick 内：

```
count++ → effect → pending.count = 1
count++ → effect → pending.count = 2
...
flush（microtask）→ diff(lastSent, pending) → 一次 setData({ count: 2 })
```

这同时省掉了「先发 1 再发 2」的中间渲染。

### 5.3 diff

`diffInto(payload, path, previous, next)`：

| 情况 | 策略 |
| --- | --- |
| 基本类型 | `payload[path] = next` |
| 普通对象，键集合相同 | 递归子路径 |
| 普通对象，键被删除 / 非法键字符 | 整体替换 |
| 数组，长度变化 | 整体替换 |
| 数组，相同长度，变化数 ≤ max(4, 30%) | 逐索引路径 |
| 数组，变化数超过阈值 | 整体替换 |
| `Date` / 类实例 / 其他 | 整体替换 |

缓存基线 `lastSent` 表示「页面当前应持有的数据」，与 store 快照相互独立。

### 5.4 失败恢复

`setData` 的体积上限（约 1 MB）由小程序运行时执行，库不做预检、估算或分片。

同步异常（数据过大、实例失效）会：

1. 把本次涉及的键标记为「未知基线」；
2. 通过 `reportError` 打印错误（始终 `console.error`）；
3. 下一次 flush 对这些键发送完整值。

失败后的全量重发由下一次 flush 自动完成，不提供手动刷新 API。

## 6. 生命周期

### Page（由 `defineConfig()` 包装）

动作在注册阶段就注入选项对象，因此用户 `onLoad` 内可直接调用。`onLoad` 顺序：

1. 设置 `this.$store`（仅实例形态）；
2. 用户 `onLoad`；
3. 建立绑定（从实例当前 `data` 取基线）。

即使用户 `onLoad` 抛错，`finally` 也会建立绑定，确保 `onUnload` 能释放 effect。

`onUnload` 顺序：释放绑定 → 用户 `onUnload`。

### Component

actions 在注册阶段写入 `methods`。绑定建立在 `attached`，释放于 `detached`；实例形态在 `attached` 设置 `$store`。同一实例通过 symbol 标记防止重复绑定。兼容 `lifetimes` 与旧的顶层生命周期，并避免用户已有钩子被覆盖。

### 自动接入

`defineConfig()` 把全局 `Page` / `Component` 替换为一个很薄的转发函数：

```
Page(options) -> options.store ? 内部连接器(options) : options -> 原 Page
```

- 没有 `store` 字段的选项对象原样透传，零额外行为。
- 有 `store` 时交给内部连接器：实例形态全自动映射；函数形态按视图的 data / 函数项映射。冲突在注册阶段抛错。
- 补丁幂等，并通过 `Symbol.for('westate.installed')` 标记，避免多份库重复包装。
- 每次调用都应用当前配置：省略字段回到默认值，`devMode` 以最后一次调用为准。
- 补丁前先校验所有启用的构造器，缺失或不是函数时抛错，且不修改任何全局构造器。
- 实例形态的自动映射来自 store 元数据（getter/action 名称）与连接时的 state 键集合；函数视图的键集合在注册时冻结。

## 7. 复杂度与边界

- 读取：每次属性读取 = 1 次 Map 查找 + signal 读取；数组读取 = signal 读取。首次访问对象会扫描一次自有属性描述符，用于识别访问器。
- 写入：一次属性写入 = 1 次 raw 赋值 + 1~2 个 signal 写入，包在 batch 中。
- 绑定刷新：与绑定字段数 × 字段值大小线性相关。
- `snapshot` 是深拷贝，大对象整体绑定会产生 O(n) 拷贝。优先在函数视图中只暴露需要的字段，或返回小而稳定的派生值。
- 代理不做深度冻结；直接持有并修改原始对象会绕过响应式系统。
- 仅支持普通对象/数组深度代理；其他对象按引用处理。
- 状态必须可 JSON 序列化（`Date` 会作为 `Date` 实例发送，如需时间戳请在视图中转换）。

## 8. 为什么不是基于 Proxy 的整树 diff？

传统方案在每次 `setData` 前对整棵 data 做深比较，或让用户手动调用 `update`。本库把「依赖发现」交给信号图：只有被绑定字段读取过的数据才参与快照与 diff，未绑定字段完全不产生开销。函数视图复用同一套信号图，只是把「读哪些字段」交给用户显式表达。

## 9. 与 alien-signals 的关系

本库不 fork 内核，只使用其公开 API：

- `signal` 提供状态与属性级存储；
- `computed` 提供 getter 缓存；
- `effect` 驱动绑定与订阅；
- `startBatch` / `endBatch` 保证写入原子性。

ESM 产物把 alien-signals 保持为外部依赖，CJS 产物则内联 alien-signals，避免微信「构建 npm」在解析只有 `exports`、没有 `main` 的依赖时失败。无论哪条入口，首个加载的 westate 副本会把 alien-signals 的 `signal` / `computed` / `effect` 与批处理函数登记到宿主单例，重复副本直接复用；否则两份 alien-signals 依赖图互不可见，跨副本的 store 与绑定不会互相触发。两条入口实现同一套公开 API。

本库不再要求用户直接导入 alien-signals 来获得 `signal` / `computed`；主入口提供带品牌、自动 `reactive()` 的版本。Node/ESM 消费者仍可直接使用 alien-signals；小程序 CJS 用户无需额外安装或解析它。

响应式节点表、调度队列、devMode、页面/组件绑定等可变状态放在 `Symbol.for('westate.shared.v1')` 对应的宿主全局单例中（见 `src/shared.ts`）。host 按 `globalThis` → `global` → `self` → `window` 回退，最后才使用 `Function('return this')`，兼容未暴露 `globalThis` 的旧基础库；host 不可扩展时退化为模块内单例。品牌也使用 `Symbol.for`，确保重复副本可识别。自动绑定 handle 不再挂到页面实例的公开 symbol 上，而是存进共享 `WeakMap`，只供生命周期内部查找和释放；手动 `bindData()` 的返回值仍由调用方管理。

## 10. 异步持久化

`persistStore()` 是异步函数，返回 `Promise<PersistHandle>`。恢复顺序是：`await storage.get()` → 解析信封 → 解码数据 → `await migrate()`（可选）→ `await apply()` 或自动写回 → 建立订阅。恢复失败会交给 `onError`，然后以默认状态继续订阅，但自动写入保持关闭（`handle.restored === false`），避免默认值覆盖可能仍可恢复的旧数据；`clear()` 成功后重新允许写入，但 `paths` 配置本身无效时会复校验并继续保持关闭。

`PersistStorage` 的 `get` / `set` / `remove` 允许同步或异步返回，内部统一 `await`。默认适配器优先使用微信异步 API，其次 `wx.*StorageSync`、`localStorage`、内存。

写入使用单队列 + latest-wins：同一时间只有一个 `set` 在途，期间只保留最新快照；`flush()` 等待队列排空。`stop()` 先停止订阅再 flush；`clear()` 取消尚未开始的待写值，等待在途写入后再 `remove`。三个 handle 方法都返回 Promise，错误走 `onError`。

`selector` 必须同步，因为它在 effect 内执行；返回 thenable 会被拒绝并报告。使用 `selector` 时必须提供 `apply`，否则无法自动恢复。`migrate` / `apply` 位于恢复阶段，可以返回 Promise。

`paths` 在写入前会验证根键存在，并在 `setByPath()` 后回读比较；根键缺失、路径无法写回（中间段缺失或不是对象）或回读不一致时按恢复失败处理，避免后续 latest-wins 写入把旧数据覆盖成 `undefined`。

写入前会对快照做 JSON 安全编码：`undefined`、`NaN`、`±Infinity`、`-0` 和 `Date` 通过标记对象保留，普通原始值原样写入，`Map` / `Set` / 类实例 / 函数等不可编码值直接报错。若用户对象的键恰好是标记键 `__westate_type__`，整个对象会被包一层 `{ __westate_type__: 'object', value: entries }`，避免误判。

## 11. 入口

`westate` 是唯一公开入口，导出 `defineStore`、`defineConfig`、`signal`、`computed`、`snapshot`、`bindData` 和 `persistStore`。`batch`、`markRaw`、`getBinding`、`reactive`、`toRaw`、`isReactive`、`flushTaskQueue` 只作为内部实现存在；代理图与调度队列的细节见本文与 `src/`。
