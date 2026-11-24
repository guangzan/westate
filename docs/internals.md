# 设计原理

本文说明 `westate` 的内部结构、关键取舍与性能边界。

## 1. 分层

```
┌──────────────────────────────────────────────┐
│ defineConfig（主入口）                       │  包装 Page/Component、生命周期、全局配置
├──────────────────────────────────────────────┤
│ 内部连接器（不公开）                         │  初始数据、动作注入、绑定建立
├──────────────────────────────────────────────┤
│ bindData（advanced）                         │  effect → 快照 → diff → setData
├──────────────────────────────────────────────┤
│ defineStore                                  │  state / getters / actions / 订阅
├──────────────────────────────────────────────┤
│ reactive（advanced）                         │  代理图 + 属性级 signal
├──────────────────────────────────────────────┤
│ alien-signals                                │  push-pull 响应式内核
└──────────────────────────────────────────────┘
```

alien-signals 只提供 `signal` / `computed` / `effect` / 批处理。小程序需要的「代理对象、setData 最小化、生命周期管理」由本库实现。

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
  accessors?: Set<PropertyKey>                // getter/setter 属性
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

### 数组

数组不为每个索引建信号，而是使用整个数组的 `version`：

- 任意读写索引、`length`、迭代都会追踪版本；
- `push/splice/sort/...` 包裹为一次批量「修改 + 版本 +1」；
- 元素为对象时，返回元素代理并追踪元素版本，因此修改 `list[1].title` 只唤醒读取该元素的 effect；
- `map/filter/...` 在代理上执行，回调收到代理元素；
- 自定义 `Symbol.iterator` 保证 `for...of` 也返回代理。

数组整体版本化避免了 `splice` 后索引信号搬移/失效的复杂性与错误。

### 写入批处理

一次属性写入可能同时更新 `keySignal` 与 `versionSignal`。如果不加批量，第一个信号会立即刷新 effect，随后第二个信号再次刷新，导致一次写入触发两次执行。所有写陷阱都包在 `batch()` 中，保证一次逻辑写入只刷新一次。

## 3. store

`defineStore` 内部分为三层：

- `state = reactive(factory())`；
- getter → `computed(() => fn.call(store, state))`，惰性创建并缓存；
- action → 绑定 `this` 的函数，并包裹 `batch`。

store 本身是一个 Proxy：

- 读：内置成员 → getter → action → state；
- 写：只允许写到 state；写 getter/action/`$` 成员会失败并告警；
- `ownKeys` 汇总 state / getter / action / 内置成员，使调试器与 `Object.keys` 得到完整视图。

动作批处理意味着：

```ts
action() {
  this.a = 1
  this.b = 2
}
```

只产生一次 effect 刷新、一次 `$subscribe` 回调和一次渲染调度。

## 4. 绑定与 setData

### 4.1 每个字段一个 effect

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
- 函数视图会先用 `computed` 包住视图函数：一次状态变化只重新执行一次视图，再按注册时冻结的 data 键分别快照与 diff。运行期视图抛错会被 `computed` 捕获并交给 `binding.onError`，避免打断触发状态写入的业务 action。

读取原始值时只有对应信号被订阅；读取对象时，对象的所有被遍历字段都被订阅。

### 4.2 微任务合并

同一 tick 内：

```
count++ → effect → pending.count = 1
count++ → effect → pending.count = 2
...
flush（microtask）→ diff(lastSent, pending) → 一次 setData({ count: 2 })
```

这同时省掉了「先发 1 再发 2」的中间渲染。

### 4.3 diff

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

缓存基线 `lastSent` 表示「页面当前应持有的数据」，与 store 快照相互独立。这样：

- 页面初始 `data` 与 store 一致时不产生任何 `setData`；
- 页面数据落后（例如 store 在 `onLoad` 中已变化）时，第一次 effect 会补齐；
- diff 的复杂度与绑定字段的数据量线性相关。

### 4.4 分片与失败恢复

小程序单次 `setData` 上限约 1 MB。默认按 512 KiB 估算（UTF-8 字节）分片；单个条目超限时告警但仍尝试发送。

同步异常（数据过大、实例失效）会：

1. 把本次涉及的键标记为「未知基线」；
2. 调用 `onError`；
3. 下一次 flush 对这些键发送完整值。

也可以主动调用 `binding.refresh()` 强制全量重发。

## 5. 生命周期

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
- 有 `store` 时交给内部连接器：实例形态全自动映射；函数形态按视图的 data / 函数项映射。冲突在注册阶段抛错，生命周期清理由连接器完成；该连接器不再对外导出。
- 补丁幂等，并通过 `Symbol.for('westate.installed')` 标记，避免多份库重复包装。
- 每次调用都应用当前配置：省略字段回到默认值，`devMode` 以最后一次调用为准；`patchPage` / `patchComponent` 为 `false` 时只跳过新补丁，不撤销已有补丁。
- 补丁前先校验所有启用的构造器，缺失或不是函数时抛错，且不修改任何全局构造器；两个补丁都关闭时只应用 `devMode`。
- `devMode` 默认 `false`，不再根据 `envVersion` / `NODE_ENV` 自动判断；它只控制 `warn()`，错误始终输出。
- 实例形态的自动映射来自 store 元数据（getter/action 名称）与连接时的 state 键集合；因此它不理解之后动态新增的顶层 state 键。函数视图的键集合在注册时冻结。
- 已移除的 `mapState` / `mapActions` 不参与解析，会作为普通未知字段透传给小程序构造器。

## 6. 复杂度与边界

- 读取：每次属性读取 = 1 次 Map 查找 + signal 读取；数组读取 = signal 读取。首次访问对象会扫描一次自有属性描述符，用于识别访问器。
- 写入：一次属性写入 = 1 次 raw 赋值 + 1~2 个 signal 写入，包在 batch 中。
- 绑定刷新：与绑定字段数 × 字段值大小线性相关。
- `snapshot` 是深拷贝，大对象整体绑定会产生 O(n) 拷贝。优先在函数视图中只暴露需要的字段，或返回小而稳定的派生值。
- 代理不做深度冻结；直接持有并修改原始对象会绕过响应式系统。
- 仅支持普通对象/数组深度代理；其他对象按引用处理。
- 状态必须可 JSON 序列化（`Date` 会作为 `Date` 实例发送，如需时间戳请在视图中转换）。

## 7. 为什么不是基于 Proxy 的整树 diff？

传统方案（如 westore）在每次 `setData` 前对整棵 data 做深比较，或让用户手动调用 `update`。本库把「依赖发现」交给信号图：只有被绑定字段读取过的数据才参与快照与 diff，未绑定字段完全不产生开销。同时，signal 图天然支持 computed、订阅、异步副作用与跨组件共享。函数视图复用同一套信号图，只是把「读哪些字段」交给用户显式表达。

## 8. 与 alien-signals 的关系

本库不 fork 内核，只使用其公开 API：

- `signal` 提供属性级存储；
- `computed` 提供 store getter 缓存；
- `effect` 驱动绑定与订阅；
- `startBatch` / `endBatch` 保证写入原子性。

alien-signals 作为运行时依赖被外部化，不会内联进每个入口；小程序「构建 npm」会把它一并放入 `miniprogram_npm`。三个入口因此共享同一个 alien-signals 实例。

本库**不 re-export** 这组原语。需要 `signal` / `computed` / `effect` 时，直接导入已安装的 `alien-signals`；主入口只表达 store 与页面接入，避免同时维护两套底层 API。

由于 `index` / `advanced` / `persist` 是分别构建的入口，响应式节点表、调度队列、devMode 等可变状态放在 `Symbol.for('westate.shared.v1')` 对应的全局单例中（见 `src/shared.ts`）。这样从不同入口导入的 `batch`、`flushTaskQueue`、`reactive`、`snapshot` 仍操作同一套运行时。

## 9. 入口分层

- 主入口 `westate`：`defineStore`、`defineConfig`。这是常规应用需要的全部运行时 API。
- `westate/advanced`：`reactive` 家族、`bindData`、`getBinding`、`batch`、`flushTaskQueue`。稳定、有类型与测试，但常规接入不需要。
- `westate/persist`：持久化。
