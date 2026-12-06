# westate

基于 [alien-signals](https://github.com/stackblitz/alien-signals) 的微信小程序状态管理库。

完整文档：https://guangzan.github.io/westate/

状态按属性建立依赖。页面或组件用 `selectState()` 显式声明需要订阅的字段，只有这些字段会建立 effect，值变化时才生成快照和 `setData`。对象按路径 diff，数组按索引或整体替换，同一 tick 的多次写入只发送一次。

## 特性

- **细粒度响应式**：对象为每个属性建立信号，数组按版本跟踪。修改 `user.name` 不会触发只读取 `count` 的字段。
- **最小 `setData`**：同一 tick 的写入合并为一次调用。对象按子路径发送，小范围数组变化按索引发送。
- **显式字段订阅**：`data` 中的 `selectState()` 就是订阅清单。未声明的 store 字段不产生绑定开销。
- **官方类型推导**：`selectState()` 返回 `T`，`this.data` 与 action 签名由 `miniprogram-api-typings` 自动推导，不需要 `store` 字段或 `declare namespace`。
- **action 批处理**：一个 action 内的多次写入只通知一次。
- **异步持久化**：支持整棵 state、路径选择或自定义选择器，带防抖、版本迁移和失败保护。
- **自包含产物**：无框架依赖，ESM 与 CJS 都内联 alien-signals，可 tree-shake。

## 安装

```bash
npm install westate
# 或
pnpm add westate
```

安装后在小程序开发者工具中执行「工具 → 构建 npm」。

运行环境需要原生 `Proxy`。编译目标为 ES2018。

## 快速开始

### 1. 配置一次

```ts
// app.ts
import { defineConfig } from 'westate'

defineConfig()
```

`defineConfig()` 包装全局 `Page` 和 `Component`，让它们消费 `selectState()` 创建的标记。请在任何页面或组件注册之前调用，通常放在 `app.ts` 顶层。

开发期需要告警时传入 `devMode: true`。默认关闭。

### 2. 定义 store

```ts
// stores/counter.ts
import { computed, defineStore, signal } from 'westate'

export const counter = defineStore(() => {
  const count = signal(0)
  const history = signal<number[]>([])
  const user = signal({ name: 'Ada' })

  const double = computed(() => count.value * 2)
  const greeting = computed(() => `Hello ${user.value.name}`)
  const canUndo = computed(() => history.value.length > 0)

  function increment(step = 1) {
    count.value = count.value + step
    history.value.push(count.value)
  }

  function rename(name: string) {
    user.value.name = name
  }

  function undo() {
    history.value.pop()
    count.value = history.value[history.value.length - 1] ?? 0
  }

  return {
    count,
    history,
    user,
    double,
    greeting,
    canUndo,
    increment,
    rename,
    undo,
  }
})
```

传给 `defineStore()` 的回调同步执行一次。它返回的对象中，`signal()` 成为 state，`computed()` 成为只读 getter，普通函数成为 action。action 通过闭包访问状态，不绑定 `this`。

store 对外暴露的 state 是深层只读视图。页面、组件和其他 store 只能读取，修改一律通过 action。

### 3. 绑定页面

```ts
// pages/counter/index.ts
import { selectState } from 'westate'
import { counter } from '../../stores/counter'

Page({
  data: {
    title: 'Counter',
    count: selectState(() => counter.count),
    double: selectState(() => counter.double),
  },
  increment: counter.increment,
  onLoad() {
    this.increment(2)
  },
  onIncrement() {
    this.increment(1)
  },
})
```

```xml
<view>{{title}}：{{count}}（double = {{double}}）</view>
<button bindtap="onIncrement">+1</button>
```

页面注册时，每个 `selectState()` 标记被替换为当前值的快照。页面 `onLoad` 之后建立绑定，`onUnload` 时释放。

### 4. 绑定组件

```ts
// components/user-card/index.ts
import { selectState } from 'westate'
import { counter } from '../../stores/counter'

Component({
  properties: {
    compact: { type: Boolean, value: false },
  },
  data: {
    count: selectState(() => counter.count),
  },
  methods: {
    increment: counter.increment,
    onFollow() {
      this.increment()
    },
  },
})
```

页面把 action 放在 options 顶层。组件把 action 放在 `methods`，放在顶层会在注册时抛错。

### 接入规则

- `selectState()` 只能放在 `data` 的顶层。嵌套在对象或数组里会在注册阶段抛 `TypeError`。
- 字段名由你决定，可以和 store 的键不同名。派生表达式直接写进回调。
- `data` 中的值是只读快照。修改状态请调用 action，写 `this.data.count` 只会改页面数据，下一次更新会覆盖它。
- 每个 action 显式列出。WXML 事件会把 `event` 作为第一个参数，需要具体参数时用页面方法包一层。
- 只订阅声明过的字段。未声明的 store 字段变化不会触发 `setData`。
- 绑定在 `onHide` 期间保持，在 `onUnload` 或 `detached` 时自动释放。
- 组件的 `data` 字段不能与同名 `properties` 冲突。
- store action 不能放进 `data`，不能使用框架保留名，例如生命周期钩子、`data`、`methods`、`properties`、`setData`。
- `defineConfig()` 缺失或补丁被关闭时，未消费的 `selectState()` 标记会在微任务中通过 `console.error` 报告。

## API 参考

运行时 API 与类型都从 `westate` 导入。

| 运行时 API | 用途 |
| --- | --- |
| `defineConfig(options?)` | 包装全局 `Page` / `Component`，应用全局配置 |
| `defineStore(create)` | 创建 store |
| `selectState(read)` | 在 `data` 顶层声明一个响应式字段 |
| `signal(initial?)` | 创建可写信号 |
| `computed(getter)` | 创建只读派生值 |
| `effect(fn)` | 运行副作用并订阅依赖 |
| `batch(fn)` | 合并多次写入 |
| `untracked(fn)` | 运行时不建立依赖 |
| `action(fn)` | 包装函数为 batched 且 untracked |
| `snapshot(value)` | 深拷贝为普通结构 |
| `bindData(instance, sources)` | 手动绑定任意读取函数 |
| `persistStore(store, options)` | 持久化 store |

### `defineConfig(options?)`

```ts
interface DefineConfigOptions {
  patchPage?: boolean
  patchComponent?: boolean
  devMode?: boolean
}

function defineConfig(options?: DefineConfigOptions): void
```

| 选项 | 默认值 | 说明 |
| --- | --- | --- |
| `patchPage` | `true` | 包装全局 `Page` |
| `patchComponent` | `true` | 包装全局 `Component` |
| `devMode` | `false` | 输出开发期告警 |

行为：

- 只处理含 `selectState()` 标记的 `data`。没有标记的 options 对象按同一引用透传。
- 含标记的 options 会包装页面 `onLoad` / `onUnload`，以及组件 `attached` / `detached`。
- 每次调用都应用当前配置。省略的字段回到默认值，`devMode` 以最后一次调用为准。
- 构造器补丁幂等。把 `patchPage` 或 `patchComponent` 设为 `false` 只跳过新补丁，不会撤销已有补丁。
- 补丁前先校验所有启用目标。全局构造器缺失或不是函数时抛错，且不产生部分补丁。
- 两个补丁都关闭时只应用 `devMode`，不要求全局构造器存在。
- 未知选项、非布尔值直接抛错。
- 如果 patched 构造器没有消费本轮的 `selectState()` 标记，微任务检查会报告错误。

### `selectState(read)`

```ts
function selectState<T>(read: () => T): T
```

在 `data` 顶层声明一个响应式字段：

```ts
Page({
  data: {
    title: 'Counter',
    count: selectState(() => counter.count),
    double: selectState(() => counter.double),
    label: selectState(() => `${counter.user.name}`),
  },
  increment: counter.increment,
  rename: counter.rename,
})
```

行为：

- 注册时读取一次 `read()`，用 `snapshot()` 生成初始 `data`。
- 绑定建立后，每个字段一个 effect。effect 重新读取 `read()`，对值做快照，再与页面已收到的值比较。
- 只有值变化才进入待发送队列。同一 tick 的多次变化在微任务中合并。
- `data` 字段是只读快照。写 `this.data.count` 不会写回 store。
- 读取函数在注册时求值，拿不到页面或组件实例。需要实例属性参与选择时使用 `bindData()`。
- 函数、`Map`、`Set`、类实例和循环引用无法 `snapshot()`。初始快照失败时字段为 `undefined` 并报告错误；绑定期间持续失败只报告一次。
- `selectState()` 只能用于 `data` 顶层。嵌套标记会在注册阶段抛 `TypeError`。
- 字段名不能为空字符串，不能是 `__proto__`、`constructor`、`prototype`，不能包含 `.`、`[`、`]`。
- 组件中，`selectState()` 的字段名不能与 `properties` 重名。

### `defineStore(create)`

```ts
function defineStore<T extends object>(create: () => T): Store<T>
```

在模块顶层调用一次，得到单例 store。传入的回调同步执行一次，返回值必须是普通对象。

| 回调返回值 | 成为 | 规则 |
| --- | --- | --- |
| `signal(...)` | state | 读取和写入自动解包；普通对象和数组转为响应式代理 |
| `computed(...)` | getter | 只读，惰性缓存 |
| 普通函数 | action | 保留原签名，调用时自动批处理 |
| 其他值 | 定义期错误 | 抛 `TypeError`，类型层也会报错 |

顶层键限制：

- 不能以 `$` 开头。
- 不能是 `__proto__`、`constructor`、`prototype`。
- 不能为空字符串，不能包含 `.`、`[`、`]`。
- 不能使用 symbol 键。

state 键集合在定义期冻结。写入未知键、`delete` 或 `Object.defineProperty` 都会抛 `TypeError`。

### Store 成员

| 成员 | 类型 | 说明 |
| --- | --- | --- |
| `store.<stateKey>` | 解包值，深层只读 | 读取对应信号；对象和数组返回只读视图 |
| `store.<getter>` | 解包值，深层只读 | 赋值抛 `TypeError` |
| `store.<action>` | 原函数类型 | 自动批处理，不绑定 `this` |
| `store.$state` | 仅含 state 键的对象 | 深层只读视图 |

`$state` 的行为：

```ts
const plain = snapshot(store.$state)  // 读取状态快照
store.$state.count = 4                // TypeError
```

- `$state` 是深层只读视图，只包含 state 键。读取仍然是响应式的，变化会通知 effect。
- 修改 state 只能通过 action。写 store 字段、写 `$state`、写嵌套属性、调用数组的 `push` / `splice` / `sort`，都会抛 `TypeError`。类型层同步标记为 `readonly`。
- `$state` 在 store 上是不可枚举属性，`Object.keys(store)` 不会包含它。
- `Object.keys(store)` 枚举 state、getter 和 action。`Reflect.ownKeys(store)` 还能看到 `$state`。

只读约束覆盖被代理的状态图，也就是普通对象和数组。store state 应当保持 JSON-like 数据。

- `Date` 作为值参与快照和持久化，但按引用返回。`setTime()` 这类原地修改不会被追踪，也不会触发页面更新；需要变化时在 action 中写入一个新实例。
- `Map`、`Set` 和类实例不参与响应式，也不能 `snapshot()` 或持久化。
- `Object.freeze()` 拦不住 `Date`、`Map` 和类实例的内部状态，所以库不通过冻结来兜底，而是用数据形状约束。
- 持久化恢复使用内部可写状态，不走外部只读视图。

action 包装：

```ts
const storeAction = action((...args) => definition.apply(undefined, args))
```

- 调用期间自动 `batch()` 和 `untracked()`。
- 不绑定 `this`。状态通过回调闭包访问。
- 包装函数按名称缓存，所以 `store.increment === store.increment`。
- 页面和组件的注册逻辑依赖这个缓存来识别 store action。

#### 重置状态

在回调内缓存初始值，并返回自定义 action：

```ts
import { defineStore, signal, snapshot } from 'westate'

const initial = {
  name: 'Ada',
  address: { city: 'London' },
}

export const user = defineStore(() => {
  const profile = signal(snapshot(initial))

  function reset() {
    profile.value = snapshot(initial)
  }

  return { profile, reset }
})
```

浅层对象可以直接展开。存在嵌套对象或数组时使用 `snapshot(initial)`，避免复用已经被代理的同一份对象。

#### 监听状态

用 `effect()` 读取具体字段或 `$state`：

```ts
import { effect, snapshot } from 'westate'

const stop = effect(() => {
  const items = snapshot(cart.items)
  updateBadge(items.length)
})

stop()
```

- `effect` 立即执行一次，之后依赖变化时重跑。
- 只读取需要的字段比快照整个 `$state` 更省。
- effect 内的异常会被捕获并交给 `console.error`，不会抛给触发写入的调用方。
- 不要在 effect 内写同一个 store 的状态。状态归一化逻辑应放进 action，或由调用方异步调度。

### `signal(initial?)`

```ts
interface ReadonlySignal<T> {
  readonly value: T
  peek(): T
  subscribe(fn: (value: T) => void): () => void
  valueOf(): T
  toString(): string
  toJSON(): T
  readonly brand: string
}

interface Signal<T> extends ReadonlySignal<T> {
  value: T
}

function signal<T>(): Signal<T | undefined>
function signal<T>(initialValue: T): Signal<T>
```

```ts
const count = signal(0)
count.value            // 读
count.value = 2        // 写
count.peek()           // 读，不建立依赖

const user = signal({ name: 'Ada' })
user.value.name = 'Grace'
```

- 普通对象和数组在创建和每次写入时转为响应式代理。
- `Date`、`Map`、`Set`、类实例原样保存。它们可以放进信号，但不能通过 `snapshot()`、`setData` 或 `persistStore()` 传输。
- 冻结的普通对象和数组按 raw 值读取，不做深层追踪。需要深层响应式时保持对象可变。
- 写入与当前值 `Object.is` 相等时跳过，不触发 effect。
- `-0` 和 `0` 会被区分。
- `subscribe(fn)` 立即用当前值调用一次，之后每次变化再调用。返回停止函数。订阅回调的异常会被报告，不影响其他订阅者。

`ReadonlySignal<T>` 的公共成员：

| 成员 | 说明 |
| --- | --- |
| `.value` | 当前值；在 effect 内读取会建立依赖 |
| `.peek()` | 当前值，不建立依赖 |
| `.subscribe(fn)` | 立即调用并订阅变化，返回停止函数 |
| `.valueOf()` / `.toString()` / `.toJSON()` | 解包为当前值 |
| `.brand` | `'Signal'` 或 `'Computed'` |

### `computed(getter)`

```ts
function computed<T>(
  getter: (previousValue?: T) => T,
): Computed<T>
```

- 惰性、缓存、只读。赋值 `.value` 在类型层被拒绝。
- getter 可选接收上一次的计算结果。
- `Computed<T>` 也实现 `ReadonlySignal<T>`，可以调用 `.peek()` 和 `.subscribe()`。
- 不要把 `computed()` 的返回值包进普通函数再返回。品牌会丢失，`defineStore` 会把它当成 action。

### `effect(fn)`

```ts
type EffectStop = () => void

function effect(fn: () => void | (() => void)): EffectStop
```

```ts
const stop = effect(() => {
  console.log(count.value)
  return () => {
    // 下一次运行前或停止时执行
  }
})

stop()
```

- 立即执行一次，之后 `fn` 读取过的信号变化时重跑。
- `fn` 可以返回清理函数。清理函数在下一次运行前和停止时调用。
- `fn` 抛出的异常交给 `console.error`，不会打断其他 effect。
- `stop()` 可以重复调用。

### `batch(fn)`

```ts
function batch<T>(fn: () => T): T
```

合并 `fn` 内的多次写入。effect 在最外层 batch 结束时刷新一次。返回 `fn` 的返回值。

### `untracked(fn)`

```ts
function untracked<T>(fn: () => T): T
```

运行 `fn`，但不把其中的信号读取计入当前 effect。

### `action(fn)`

```ts
function action<F extends (...args: any[]) => any>(fn: F): F
```

返回包装后的函数：

- 调用时自动 `batch()` 和 `untracked()`。
- 参数与 `this` 原样透传。
- `defineStore` 返回的 action 已经自动包装，不需要再调用 `action()`。store action 的 `this` 固定为 `undefined`。

```ts
const increment = action((step: number) => {
  count.value += step
  count.value += step
})
```

### `snapshot(value)`

```ts
function snapshot<T>(value: T): T
```

深度复制状态，返回可以交给 `setData` 或 `JSON.stringify` 的普通结构。

- 普通对象和数组递归复制。
- `Date` 复制为新的 `Date` 实例。
- 读取响应式代理时建立依赖，所以在 effect 内使用会自动订阅访问到的字段。
- 函数、symbol、BigInt、循环引用、`Map`、`Set`、类实例会抛 `TypeError`。
- `undefined`、`NaN`、`±Infinity`、`-0` 可以正常复制。

`snapshot` 也适合重置状态。把普通初始值深拷贝后写回，避免复用已经被代理的对象。

### `bindData(instance, sources)`

```ts
interface SetDataInstance {
  data?: Record<string, any>
  setData(
    payload: Record<string, any>,
    callback?: () => void,
  ): void | PromiseLike<unknown>
}

type SourceMap = Record<string, () => unknown>

interface DataBinding {
  dispose(): void
}

function bindData(instance: SetDataInstance, sources: SourceMap): DataBinding
```

手动绑定任意读取函数，面向自定义宿主、测试和需要实例属性参与选择的场景。

```ts
const binding = bindData(this, {
  count: () => counter.count,
  now: () => Date.now(),
})

binding.dispose()
```

行为：

- 每个字段一个 effect。effect 立即读取一次 source，之后依赖变化时重新读取。非响应式 source 只在初始时读取一次。
- 同一 tick 的变化在微任务中合并为一次 `setData`。
- 发送前与「页面已收到的值」比较，只发送变化的路径。
- `instance.data` 中已有的字段作为初始基线。缺失的键会在第一次 flush 时整体写入。
- `setData` 同步抛错或返回 rejected Promise 时，记录错误并把涉及的键标记为未知基线。下一次 flush 会发送这些键的完整值。
- `setData` 返回实例本身时会忽略，避免把链式返回值当作 Promise。
- 同一个实例只能有一个绑定。重复 `bindData()` 会抛错。
- `dispose()` 停止 effect 并清理待发送值。返回的 handle 只公开 `dispose()`。
- `sources` 的键必须是合法的 data 键。规则与 `selectState()` 的字段名相同。

`bindData()` 是动态字段的出口。组件 `properties` 本身不是响应式来源，属性变化后需要先 `dispose()` 当前绑定，再按新值重新绑定。

#### `setData` 补丁策略

| 变化 | 发送内容 |
| --- | --- |
| 基本类型 | 该路径的新值 |
| 两个 `Date`，时间相同 | 跳过 |
| 普通对象，键集合相同 | 递归比较子路径 |
| 普通对象，键被删除或出现非法键字符 | 整体替换 |
| 数组，长度变化 | 整体替换 |
| 数组，长度相同，变化数不超过 `max(4, 30%)` | 逐个索引发送 |
| 数组，变化数超过阈值 | 整体替换 |
| 基线未知或为 `undefined` | 整体发送该字段 |

库不预估或拆分 `setData` 体积。体积上限由小程序运行时执行。

### `persistStore(store, options)`

```ts
interface PersistStorage {
  get(key: string): MaybePromise<string | null | undefined>
  set(key: string, value: string): MaybePromise<void>
  remove?(key: string): MaybePromise<void>
}

type PersistState<S> = S extends { $state: infer State } ? State : S

interface PersistOptions<S extends object> {
  key: string
  storage?: PersistStorage
  paths?: readonly string[]
  selector?: (state: DeepReadonly<PersistState<S>>) => unknown
  apply?: (
    state: DeepWritable<PersistState<S>>,
    saved: unknown,
  ) => MaybePromise<void>
  debounce?: number
  version?: number
  migrate?: (
    saved: unknown,
    version: number | undefined,
  ) => MaybePromise<unknown>
  onError?: (error: unknown) => void
}

interface PersistHandle {
  readonly restored: boolean
  stop(): Promise<void>
  flush(): Promise<void>
  clear(): Promise<void>
}

function persistStore<S extends object>(
  store: S,
  options: PersistOptions<S>,
): Promise<PersistHandle>
```

```ts
import { persistStore } from 'westate'
import { cart } from './stores/cart'

const handle = await persistStore(cart, {
  key: 'shop/cart',
  paths: ['items', 'coupon'],
  debounce: 200,
  version: 2,
  migrate(saved, fromVersion) {
    if (fromVersion === 1) {
      return { ...(saved as object), coupon: null }
    }
    return saved
  },
})
```

| 选项 | 默认值 | 说明 |
| --- | --- | --- |
| `key` | 必填 | 存储键，建议加命名空间 |
| `storage` | 见下文 | 自定义存储适配器 |
| `paths` | 无 | 只保存这些路径的值 |
| `selector` | 无 | 自定义读取函数，必须同步，且必须同时提供 `apply` |
| `apply` | 无 | 自定义恢复函数 |
| `debounce` | `100` | 写入防抖，单位毫秒 |
| `version` | `1` | 写入存储的版本号 |
| `migrate` | 无 | 恢复前转换旧结构 |
| `onError` | `console.error` | 接收持久化错误 |

`PersistHandle`：

| 成员 | 说明 |
| --- | --- |
| `restored` | 是否成功读取并恢复，或没有已保存数据 |
| `flush()` | 立即写入最新快照 |
| `stop()` | 停止订阅并写入最后一次 |
| `clear()` | 删除已保存值，并在恢复失败后重新允许写入 |

恢复与写入规则：

- `persistStore()` 是异步函数。恢复完成前页面可以先用默认值渲染，恢复完成后通过响应式更新。必须在首屏使用恢复值时，在进入页面前 `await`。
- 恢复发生在建立订阅之前，恢复后的状态是写入基线。
- 默认存储优先使用 `wx.getStorage` / `wx.setStorage`，可用时也使用 `wx.removeStorage`；否则回退到 `wx.*StorageSync`、`localStorage`，最后是内存。
- `PersistStorage` 的 `get`、`set`、`remove` 可以同步返回，也可以返回 Promise。
- 未设置 `paths` 和 `selector` 时保存整棵 `$state`。
- `paths` 保存为 `{ [path]: value }`。路径使用 `user.name`、`todos[0].title` 这类写法。
- `paths` 的根键必须在当前 state 中存在。恢复时中间段必须已经存在，缺失叶子字段可以写回。路径无法写回时整次恢复失败，已写入的路径会回滚。
- `selector` 的优先级高于 `paths`。它必须同步返回，返回 Promise 会报告错误并跳过本次写入。使用 `selector` 时必须提供 `apply`，否则 `persistStore()` 直接抛 `TypeError`。
- `selector` 和 `apply` 只接收 state，不包含 action。`selector` 拿到深层只读视图。
- 提供 `apply` 时由它接管恢复，`paths` 的自动恢复不执行。`apply` 是 action 之外唯一允许写 state 的入口，参数是可写状态，只用于写回已保存的数据。
- 默认恢复只写回当前 state 中已有的键。已保存数据里多余的键会被忽略，开发模式会提示。需要改变结构时用 `migrate` 映射到当前键。
- 写入使用单队列 + latest-wins。同一时间只有一个 `set` 在途，期间只保留最新快照。写入失败会保留待写值，下一次 `flush()` 或状态变化时重试。
- `stop()` 先停止订阅，再写入最新值。`clear()` 取消未开始的写入，等待在途写入完成，再删除已保存值。
- 三个 handle 方法都返回 `Promise<void>`，错误走 `onError`，不会 reject。
- 恢复失败会关闭自动写入，避免默认值覆盖已保存数据。`restored` 返回 `false`。`clear()` 成功后重新允许写入。如果失败原因是 `paths` 配置本身无效，`clear()` 会重新校验并继续保持关闭。

存储格式：

- 存储值是固定结构 `{ __westate__: 1, v, d }`：`v` 是版本号，`d` 是数据。读取到的值不符合这个结构时按读取失败处理。
- 普通 JSON 值原样保存。
- `undefined`、`NaN`、`±Infinity`、`-0` 和 `Date` 使用标记对象保留，`Invalid Date` 也能往返。
- `Map`、`Set`、类实例、函数、symbol、BigInt 会被拒绝并报告。

建议在小程序切后台时主动 flush：

```ts
wx.onAppHide(() => {
  void handle.flush()
})
```

### 类型

```ts
import type {
  Computed,
  DataBinding,
  DeepReadonly,
  DeepWritable,
  DefineConfigOptions,
  EffectStop,
  MaybePromise,
  PersistHandle,
  PersistOptions,
  PersistStorage,
  ReadonlySignal,
  SetDataInstance,
  Signal,
  SourceMap,
  Store,
  StoreState,
} from 'westate'
```

`Store<T>` 接收回调返回对象的类型，并按成员类型解包：

- `Signal<V>` 解包为 `V`。
- `Computed<V>` 解包为 `V`，并保持只读。
- `ReadonlySignal<V>` 是 `Signal` 和 `Computed` 的公共父接口，用于只读位置。
- 普通函数保留原签名。
- 其他类型在 `defineStore()` 调用处报错。

state 和 getter 的值都经过 `DeepReadonly`：普通对象属性变为 `readonly`，数组变为 `readonly` 数组。`StoreState<T>` 是只含 state 键的深层只读对象类型。`DeepWritable` 是它的反向映射，只用于持久化 `apply` 的参数。

## 常见用法

> 以下页面示例默认 `app.ts` 已调用 `defineConfig()`。

### 异步 action

action 的自动批处理只覆盖第一个 `await` 之前的同步部分。

```ts
const article = defineStore(() => {
  const loading = signal(false)
  const data = signal<null | { id: number; title: string }>(null)

  async function fetchArticle(id: number) {
    loading.value = true
    try {
      const result = await request(id)
      data.value = result
    } finally {
      loading.value = false
    }
  }

  return { loading, data, fetchArticle }
})
```

`await` 之后的多次写入仍会在同一 tick 内合并成一次 `setData`，但同步 effect 会分别收到通知。需要让监听只收到一次时，把 `await` 后的写入放进另一个同步 action：

```ts
async function load() {
  loading.value = true
  const result = await request()
  applyResult(result)
}

function applyResult(result: Article) {
  data.value = result
  loading.value = false
}
```

`applyResult` 需要作为回调返回值的一员，才会按 action 自动批处理。

### 列表与筛选

```ts
const todo = defineStore(() => {
  const filter = signal<'all' | 'active' | 'done'>('all')
  const todos = signal<
    Array<{ id: string; title: string; done: boolean }>
  >([])

  const visible = computed(() => {
    if (filter.value === 'active') {
      return todos.value.filter((item) => !item.done)
    }
    if (filter.value === 'done') {
      return todos.value.filter((item) => item.done)
    }
    return todos.value
  })

  const remaining = computed(
    () => todos.value.filter((item) => !item.done).length,
  )

  function setFilter(value: 'all' | 'active' | 'done') {
    filter.value = value
  }

  function toggle(id: string) {
    const target = todos.value.find((item) => item.id === id)
    if (target) target.done = !target.done
  }

  return { filter, todos, visible, remaining, setFilter, toggle }
})

Page({
  data: {
    todos: selectState(() => todo.visible),
    remaining: selectState(() => todo.remaining),
    filter: selectState(() => todo.filter),
  },
  setFilter: todo.setFilter,
  toggle: todo.toggle,
})
```

`visible` 返回数组代理时，绑定会对整个数组做快照。列表很大时，在 `selectState()` 回调里返回只含必要字段的新数组，或把行拆成组件。

### 大列表与动态行

绑定层是字段级，不是行级。只渲染部分字段时，可以在读取函数里收窄数据：

```ts
data: {
  rows: selectState(() =>
    rowsStore.rows.map((row) => ({
      id: row.id,
      title: row.title,
    })),
  ),
}
```

这会让快照更小，但每次变化都会重建数组。另一种做法是把行拆成组件，每个组件只绑定自己的行。

`selectState()` 的读取函数在注册时求值，拿不到组件实例。需要按实例属性选择数据时使用 `bindData()`：

```ts
import { bindData } from 'westate'
import { rowsStore } from '../../stores/rows'

Component({
  properties: { id: String },
  lifetimes: {
    attached() {
      this.rowBinding = bindData(this, {
        row: () => rowsStore.byId[this.properties.id],
      })
    },
    detached() {
      this.rowBinding.dispose()
    },
  },
})
```

### 组合多个 store

一个页面可以引用任意多个 store。每个字段独立订阅：

```ts
Page({
  data: {
    items: selectState(() => cart.items),
    total: selectState(() => cart.total),
    owner: selectState(() => user.displayName),
    summary: selectState(() => `${user.displayName}: ${cart.total}`),
  },
  add: cart.add,
  remove: cart.remove,
  rename: user.rename,
})
```

也可以创建一个根 store，把组合逻辑放进 computed：

```ts
const root = defineStore(() => {
  const cartState = signal(cart.$state)
  const userState = signal(user.$state)
  const summary = computed(
    () => `${userState.value.name}: ${cartState.value.items.length}`,
  )
  return { cartState, userState, summary }
})
```

`signal(other.$state)` 会共享对方的实时只读视图。读取会追踪原 store 的字段，但写入会抛 `TypeError`，修改必须回到拥有该 state 的 store 的 action。两个 store 都需要独立修改同一份数据时，优先在页面中分别订阅，或把共享状态拆到第三个 store。

### 持久化与版本迁移

```ts
import { persistStore } from 'westate'
import { settings } from './stores/settings'

const handle = await persistStore(settings, {
  key: 'settings',
  paths: ['theme', 'fontSize'],
  version: 3,
  migrate(saved, fromVersion) {
    if (fromVersion !== undefined && fromVersion < 3) {
      return {
        ...(saved as object),
        fontSize: (saved as { fontSize?: number }).fontSize ?? 14,
      }
    }
    return saved
  },
})
```

在 `app.ts` 的异步启动流程中调用。需要在首屏使用恢复值时，在进入页面前 `await`。

`migrate` 返回当前 state 结构。默认恢复只写回当前 state 中已有的键，因此已重命名的键必须通过 `migrate` 映射。

### 测试绑定

`bindData()` 与 `Page` / `Component` 无关，可以传入任何带 `setData` 的对象：

```ts
import { bindData, signal } from 'westate'

const count = signal(0)
const instance = {
  data: { count: 0 },
  calls: [] as unknown[],
  setData(payload: unknown) {
    this.calls.push(payload)
  },
}

const binding = bindData(instance, { count: () => count.value })
count.value = 1
await Promise.resolve()
expect(instance.calls).toEqual([{ count: 1 }])
binding.dispose()
```

绑定在微任务中 flush，测试里等待一次 `Promise.resolve()` 再断言。

### TypeScript 页面实例

不需要 `declare namespace`，也不需要手写 `data` 键类型：

```ts
Page({
  data: {
    title: 'Counter',
    count: selectState(() => counter.count),
  },
  increment: counter.increment,
  onLoad() {
    const count: number = this.data.count
    this.increment(2)
  },
})
```

官方 `Page.Options<TData, TCustom>` 会推导 `this.data` 和 action 签名。组件使用 `Component.Options`，把 action 放进 `methods` 后同样能推导。

唯一限制是 `this.data.count = 99` 仍能通过类型检查，因为 `selectState()` 返回的是值类型 `T`，不是属性描述符。它在运行时只修改页面数据，下一次 flush 会覆盖。

## 设计

本节说明内部结构和性能边界，面向仓库贡献者。`reactive()`、`toRaw()`、`isReactive()`、`markRaw()` 等是内部实现，不属于公开 API。

### 分层

```
defineConfig        包装 Page/Component，解析 data 中的 selectState 标记
selectState         创建标记并记录读取函数；注册时生成初始快照
bindData            effect -> snapshot -> diff -> setData
defineStore         回调 -> signal / computed / action / $state
signals             公开的 signal / computed 包装
reactive            代理图，按属性建立信号
reactivity          批处理、untracked、-0 归一化
alien-core          ReactiveCore 适配层，唯一直接导入 alien-signals 的文件
```

`ReactiveCore` 只要求 `signal`、`computed`、`effect`、`startBatch`、`endBatch`、`setActiveSub`。批处理、untracked 和等值归一化留在 westate 内。替换响应式内核只需重写 `src/alien-core.ts`。

### 代理图

每个被代理的普通对象对应一个 `ReactiveNode`：

```ts
interface ReactiveNode {
  raw: object | unknown[]
  proxy: object
  version: number
  versionSignal: RawSignal<number>
  keyVersion: number
  keySignal: RawSignal<number>
  values?: Map<PropertyKey, RawSignal<unknown>>
  accessors?: Set<PropertyKey>
  accessorValues?: Map<PropertyKey, () => unknown>
  lockedKeys?: Set<PropertyKey>
}
```

读取 `state.user.name` 会经过三层：

1. 根节点读取 `user` 的属性信号。
2. 读取 `user` 节点的 `versionSignal`。
3. 子节点读取 `name` 的属性信号。

因此：

- `state.user.name` 依赖 `name` 信号和 `user` 节点版本。
- `state.user` 依赖父属性信号和 `user` 节点版本，任意子字段变化都会使它失效。
- `state.count` 只依赖 `count` 信号，`user` 的修改不会触发它。

额外追踪节点版本是为了让「把整个子对象作为选择结果」的绑定保持正确。读取兄弟字段的 effect 可能因此重跑，但绑定层会对快照做 `deepEqual`，值没变就不发送。

访问器属性被包装成惰性 computed，以代理为 `this` 调用。setter 通过 `Reflect.set(raw, key, value, proxy)` 调用，setter 内部的写入仍会经过代理陷阱。

数组不为每个索引建立信号，而是使用整个数组的 `version`：

- 读写索引、`length`、迭代都会追踪版本。
- `push`、`splice`、`sort` 等 mutator 被包裹为一次批量修改，并提升版本。
- `delete list[i]` 和 `Object.defineProperty(list, i, ...)` 也会更新版本和键集合。
- 元素是对象时返回元素代理，修改 `list[1].title` 只触发读取该元素的 effect。
- `includes`、`indexOf`、`lastIndexOf` 会先在代理上查找，再按 raw 值回查。
- 冻结数组的元素按 raw 值返回。

所有写陷阱都包在 `batch()` 中，一次属性写入最多刷新一次 effect。

`$state` 的顶层键带 `lockedKeys`，写入或删除集合外的键仍会被拦截。对外暴露的 store 成员和 `$state` 再包一层只读代理，所有写、删除、重定义和数组 mutator 都抛 `TypeError`。内部可写的 `$state` 代理保存在共享的 `storeStates` 映射中，只供持久化恢复使用。

### 绑定与 setData

绑定层把状态变化转换成最小 `setData`：

1. 每个 `selectState()` 字段对应一个 effect。
2. effect 重新读取注册时保存的 reader，自动收集依赖。
3. 对字段值做 `snapshot()`，与 `lastSent` 比较。
4. 只有变化才进入待发送队列。同一 tick 的多次变化在微任务中合并。
5. 发送前递归 diff。对象按子路径发送，数组少量变化按索引发送，长度变化或大部分元素变化时整体替换。
6. `setData` 抛错或返回 rejected Promise 时，把涉及的键标记为未知基线，下一次 flush 发送完整值。

`lastSent` 表示「页面当前应持有的数据」，与 store 快照相互独立。`snapshot` 在 effect 内遍历响应式代理，因此会订阅访问到的所有字段。

只把渲染用到的字段写进 `selectState()`。未声明的字段不产生 effect、快照或 `setData`。

### 生命周期

页面由 `defineConfig()` 包装生命周期。`onLoad` 顺序：

1. 用户 `onLoad`。
2. 建立绑定。

即使用户 `onLoad` 抛错，`finally` 也会建立绑定，确保 `onUnload` 能释放 effect。`onUnload` 先释放绑定，再调用用户 `onUnload`。

组件绑定建立在 `attached`，释放于 `detached`。支持 `lifetimes` 和顶层钩子两种写法：

- `lifetimes.attached` / `lifetimes.detached` 存在时优先包装它们。
- 只有顶层 `attached` / `detached` 时包装顶层钩子。
- 两者都没有时自动补充 `lifetimes`。
- 两种写法同时存在时，`lifetimes` 优先，顶层钩子保留在原地。
- 同一个实例重复 `attached` 不会重复绑定。

没有 `selectState()` 标记的 options 对象原样透传，不增加生命周期包装。

### 持久化队列

`persistStore()` 先恢复，再订阅。恢复顺序：

1. 读取存储。
2. 校验存储结构。
3. 解码数据。
4. 可选 `await migrate()`。
5. `await apply()` 或自动写回。
6. 建立订阅。

写入使用单队列和 latest-wins。同一时间只有一个 `set` 在途，期间只保留最新快照。`flush()` 等待队列排空。`stop()` 先停止订阅再 flush。`clear()` 取消未开始的待写值，等待在途写入后再删除。

自动恢复的 `paths` 在恢复前验证根键，在写回后回读比较。根键缺失、路径无法写回或回读不一致都按恢复失败处理，避免后续写入把旧数据覆盖成 `undefined`。

恢复失败会关闭自动写入。`clear()` 成功后重新允许写入，但 `paths` 配置本身无效时会重新校验并继续保持关闭。

### 多副本与 alien-signals

ESM 与 CJS 产物都内联 alien-signals，产物自包含。微信「构建 npm」在解析只有 `exports`、没有 `main` 的依赖时可能失败，内联避免了这个问题。

代理节点表、调度队列、devMode、绑定表和响应式内核都放在 `Symbol.for('westate.shared.v1')` 对应的宿主全局单例中。品牌使用 `Symbol.for('westate.signal')` 和 `Symbol.for('westate.computed')`。重复打包的 westate 副本因此可以共享同一个响应式依赖图。

宿主全局对象依次尝试 `globalThis`、`global`、`self`、`window`，最后使用 `Function('return this')`。宿主不可扩展时退化为模块内单例。

westate 不 fork alien-signals，只使用它的公开 API。`src/alien-core.ts` 是唯一适配点。

### 复杂度

- 属性读取是一次 Map 查找加一次信号读取。
- 数组读取是一次版本信号读取。
- 一次属性写入是一次 raw 赋值加一到两次信号写入，包在 batch 中。
- 绑定刷新与字段数和字段值大小线性相关。
- `snapshot()` 是深拷贝。大对象整体绑定会产生 O(n) 拷贝。
- 持久化对选中的状态做深比较。状态很大时使用 `paths`、`selector` 或 `debounce` 缩小范围。

## 限制

- 状态使用普通对象或数组。`Date` 原样保存但不代理。`Map`、`Set`、类实例不能通过 `snapshot()`、`setData` 或持久化传输。
- 通过代理读写状态。持有原始对象或解构得到的原始值不会触发更新。
- `const { count } = store` 得到普通值快照，不会响应式更新。
- getter 应保持纯函数，不要在 getter 中写状态。
- state 键集合在定义期冻结，运行期不能新增顶层键。
- `selectState()` 只能放在 `data` 顶层，字段集合在注册时冻结。
- 页面和组件的 `data` 字段是只读快照。修改状态走 action。
- 没有手动刷新 API。`setData` 失败后，下一次状态变化触发的 flush 会自动重发失败字段。
- `setData` 的体积上限由小程序运行时执行，库不做预检、拆分或分页。
- 组件 `properties` 不是响应式来源。需要按属性动态绑定时使用 `bindData()`。
- `defineConfig()` 会替换全局 `Page` / `Component`。项目里还有其他包装器时注意调用顺序。
- store 是模块单例，没有销毁方法。监听清理由 `effect()` 返回的 stop 负责，页面绑定由生命周期释放。

## 运行环境

- 微信基础库需要支持 `Proxy`。
- 产物为 ESM + CJS，入口是 `dist/index.mjs` 和 `dist/index.cjs`，目标 ES2018。
- 两种格式都内联 alien-signals，产物自包含。
- 提供完整 `.d.ts`。TypeScript 项目使用 `miniprogram-api-typings` 获得 `Page` / `Component` 的类型推导。

## 开发

```bash
pnpm install
pnpm typecheck
pnpm test
pnpm test:coverage
pnpm build
pnpm typecheck:dist
pnpm size
pnpm example:prepare
pnpm example:check
```

示例工程位于 `example/`。先运行 `pnpm example:prepare`，再用微信开发者工具打开 `example/` 目录。

## 致谢

响应式核心来自 [stackblitz/alien-signals](https://github.com/stackblitz/alien-signals)。

## License

[MIT](LICENSE)
