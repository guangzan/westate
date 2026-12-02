# westate

基于 [alien-signals](https://github.com/stackblitz/alien-signals) 的微信小程序状态管理库。

它把信号级细粒度响应式带到小程序：状态变化只在真正使用它的页面/组件上触发，并通过路径级 diff 生成最小的 `setData` 补丁。

## 目录

- [特性](#特性)
- [安装](#安装)
- [快速开始](#快速开始)
- [API 参考](#api-参考)
  - [接入](#接入)
  - [Store](#store)
  - [Store 表面](#store-表面)
  - [状态原语](#状态原语)
  - [低层 API](#低层-api)
  - [持久化](#持久化)
  - [类型](#类型)
- [常见用法](#常见用法)
- [设计原理](#设计原理)
- [约定与限制](#约定与限制)
- [兼容性](#兼容性)
- [开发](#开发)

## 特性

- **setup store**：`defineStore(setup)` 用 `signal` / `computed` / 普通函数组成 store，没有 `this`、options 对象或迁移层。
- **细粒度响应式**：每个对象属性、每个数组变更都有独立的依赖关系；无关字段变化不会唤醒页面。
- **最小 `setData`**：同一 tick 内的多次写入合并为一次调用；对象/数组按路径 diff，只发送变化的 `user.profile.city`、`list[2].done`。
- **零样板接入**：`defineConfig()` 后页面/组件只加一个 `store` 字段；state 与 getters 自动映射进 data，actions 自动注入。
- **按需视图**：需要拍平、改名或只暴露部分字段时，把 `store` 写成返回视图的函数。
- **类型完整**：state / getters / actions 全量推导；getter 只读，action 保留原签名。
- **动作级批处理**：一个 action 内多次写状态只触发一次订阅与一次渲染调度。
- **持久化插件**：按路径或选择器异步持久化到小程序 storage（优先 `wx.*Storage` 异步 API），支持版本迁移、防抖。
- **体积可控**：无框架依赖，支持 tree-shakeable。

## 安装

```bash
npm i westate
# 或 pnpm add westate / yarn add westate
```

在小程序开发者工具中执行「工具 → 构建 npm」。原生小程序、TypeScript 项目、Skyline / glass-easel 均可使用。

要求基础库支持 `Proxy`（微信基础库 2.x 起支持）；编译目标为 ES2018。

## 快速开始

### 1. 配置（一次）

```ts
// app.ts
import { defineConfig } from 'westate'

defineConfig({
  // 可选：打开开发期警告，默认关闭
  devMode: true,
})
```

`defineConfig()` 会包装全局 `Page` / `Component`，并应用全局配置。只需要手动绑定、不想接管构造器时，传 `patchPage: false, patchComponent: false`。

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
    user.value.name = name // signal 持有 reactive 代理，深层写入会触发更新
  }

  function undo() {
    history.value.pop()
    count.value = history.value.at(-1) ?? 0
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

约束：

- setup 同步执行一次，返回值决定 store 的成员。
- setup 返回平铺对象：`signal()` 成为 state，`computed()` 成为只读 getter，普通函数成为 action。
- 其他值、`$` 开头键、非法顶层键、symbol 键、setup 返回非普通对象都会在定义期抛 `TypeError`。
- action 不绑定 `this`；通过闭包访问状态。
- state 键集合在定义期冻结。运行期新增键会被忽略并在开发模式告警。

### 3. 页面绑定

默认自动映射所有顶层 state 字段和 getters，并注入全部 actions：

```ts
// pages/counter/index.ts
import { counter } from '../../stores/counter'

Page({
  store: counter,
  data: { title: 'Counter' },
  onLoad() {
    this.increment(2)
  },
})
```

WXML 中直接使用字段：

```xml
<view>{{title}}：{{count}}（double = {{double}}）</view>
<button bindtap="increment">+1</button>
```

需要拍平字段、改名、只绑定部分数据或只暴露部分动作时，把 `store` 改成**函数视图**：

```ts
Page({
  store: () => ({
    total: counter.count,
    label: `${counter.user.name}: ${counter.double}`,
    add: counter.increment,
    rename: counter.rename,
  }),
  data: { title: 'Counter' },
})
```

- 函数在注册时执行一次生成初始 `data`，之后在响应式 effect 中重新执行。
- 普通值进入 `data`，函数值注入为页面/组件方法；返回 `{}` 即不绑定任何内容。
- 视图不设置 `this.$store`；需要完整 store 时，把需要的字段或动作显式放进视图。
- 视图的 data 键和动作名在注册时冻结；之后新增/删除 `data` 键只会告警并忽略。
- 数据键与页面 `data`、组件 `properties` 同名，动作与已有方法或框架保留成员同名时，注册阶段直接抛错。
- `onUnload` / `detached` 自动停止监听；绑定值的初始快照首屏即可用。
- `onHide` 期间绑定继续工作，状态变化仍会写入 data；重新显示不需要手动刷新。

### 4. 组件绑定

```ts
// components/user-card/index.ts
import { counter } from '../../stores/counter'

Component({
  store: counter,
  methods: {
    onFollow() {
      this.increment()
    },
  },
})
```

## API 参考

所有 API 从 `westate` 导入：

| 入口 | 内容 |
| --- | --- |
| `westate` | setup store、状态原语、接入、绑定、持久化 |

| API | 说明 |
| --- | --- |
| `defineConfig({ patchPage?, patchComponent?, devMode? })` | 包装全局 `Page` / `Component` 并应用全局配置 |
| `defineStore(setup)` | 创建单例 setup store |
| `signal(initial?)` / `computed(getter)` | 状态与派生值原语，`.value` 读写 |
| `effect(fn)` / `batch(fn)` / `untracked(fn)` / `action(fn)` | 副作用与写入控制原语 |
| `snapshot(value)` | 深拷贝为普通结构 |
| `bindData(instance, sources)` | 手动绑定任意读取函数，面向自定义宿主/测试 |
| `persistStore(store, options)` | 异步持久化插件，返回 `Promise<PersistHandle>` |

### 接入

#### `defineConfig(options?)`

包装全局 `Page` / `Component`，应用全局配置，使页面/组件只加一个 `store` 字段即可接入：

```ts
// app.ts（必须在页面注册前调用）
import { defineConfig } from 'westate'

defineConfig({
  patchPage: true,      // 默认 true
  patchComponent: true, // 默认 true
  devMode: false,       // 默认 false
})
```

```ts
Page({
  store: counter,
  onLoad() {
    this.increment()
  },
})
```

行为：

- 仅当选项包含 `store` 时包装；没有 `store` 的页面/组件原样透传。
- 自动在 `onLoad` / `onUnload`（组件为 `attached` / `detached`）建立与释放绑定。
- 每次调用都应用当前配置：省略字段回到默认值，`devMode` 以最后一次调用为准。
- 补丁幂等；`patchPage` / `patchComponent` 设为 `false` 只跳过新补丁，不会撤销已经存在的补丁。
- 补丁前先校验所有启用目标：全局构造器缺失或不是函数时直接抛错，且不产生部分补丁。
- 两个补丁都关闭时只应用 `devMode`，不要求全局构造器存在；自定义宿主或测试场景使用 `bindData()`。
- 未知字段、非布尔值直接抛错。
- 旧版本字段 `mapState` / `mapActions` 不再是本库 API，也不会被识别；它们会和其他未知字段一样原样透传给 `Page` / `Component`。

#### `store` 字段

`store` 只有两种形态：

```ts
// 1. 实例形态：全自动
Page({ store: counter })

// 2. 函数视图：显式选择字段与动作，store 由闭包捕获
Page({
  store: () => ({
    count: counter.count,
    label: `${counter.user.name}: ${counter.double}`,
    add: counter.increment,
  }),
})
```

**实例形态**

- `store` 必须是 store 实例（普通对象）或视图函数；字符串、数字、数组等其他值在注册阶段抛 `TypeError`，不会退化成把字符/索引当作 data 键。
- 顶层 state 键与 getters 进入初始 `data` 并持续同步。
- 全部 actions 注入为页面方法（组件注入 `methods`）。
- 设置 `this.$store`。
- 自动映射/注入发生任何冲突都直接抛错，不跳过、不覆盖。
- 动作名命中框架保留成员（生命周期、`data`、`methods`、`properties` 等）时直接抛错，即使页面本次没有显式定义该成员。

**函数视图**

- 注册时执行一次，普通值成为 data，函数值成为页面/组件方法。
- 之后在响应式 effect 中重新执行，只更新注册时已存在的 data 键；保持路径级 `setData`。
- 返回 `{}` 表示不绑定任何 data，也不注入任何方法。
- **不设置 `this.$store`**；需要完整 store 时，把需要的字段或动作显式放进视图。
- data 键与页面 `data`、组件 `data` / `properties` 同名，或方法名与已有方法 / 框架保留成员同名时，注册阶段直接抛错。
- data 键和动作集合在注册时冻结。运行期新增键会被忽略；已有 data 键缺失时保留上一次有效值；两者仅在开发模式告警。
- 注册时视图抛错或返回非普通对象会终止注册；运行期抛错会打印错误并保留上一次有效 data。抛错前已读取的状态仍会在下次变化时重新执行视图；若抛错发生在读取任何响应式状态之前，这次运行没有建立依赖，后续状态变化不会再触发该视图（需要修复视图本身）。
- 需要组件实例属性（如 `properties.id`）参与选择时，使用 `bindData`。

#### 页面字段

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `store` | `Store<any> \| (() => Record<string, unknown>)` | store 实例（自动模式）或视图工厂（显式模式） |

WXML 事件会把 `event` 作为第一个参数传入；动作需要具体参数时，用页面方法包一层。

绑定在 `onHide` 期间保持；`setData` 失败后下一次 flush 会自动全量重发。没有手动刷新 API。

#### 组件

`Component` 使用相同的 `store` 字段：

- actions 注入到 `methods`。
- 绑定在 `attached` 建立、`detached` 释放。
- 若存在 `lifetimes`，优先包装 `lifetimes.attached/detached`；缺少时包装旧式顶层钩子；都没有时自动补充。
- `properties` 由框架合并进 `instance.data`，绑定以实例实际值为基线。
- 自动映射/视图产生的 data 键与 `properties` 同名时直接抛错；实例形态下组件已有 `$store` 也直接抛错。

### Store

#### `defineStore(setup)`

```ts
function defineStore<T extends object>(
  setup: () => T, // 成员只能是 signal() / computed() / 普通函数
): Store<T>
```

在一个模块顶层调用一次，得到单例 store。setup 同步执行一次；返回值决定 store 的成员。没有工厂、没有缓存层。setup 返回其他类型的成员会在定义处产生类型错误。

setup 返回值分类：

| 返回值 | 成为 | 规则 |
| --- | --- | --- |
| `signal(...)` | state | 读取/写入解包为值；普通对象/数组自动转为响应式代理 |
| `computed(...)` | getter | 只读；读取时执行 |
| 普通函数 | action | 原签名；调用时自动合并写入；不绑定 `this` |
| 其他值 / symbol / `$` 键 / 非法键 | 定义期 `TypeError` | 立即失败 |

setup 返回数组、`null` 或其他非普通对象也会抛 `TypeError`。

完整示例见[快速开始](#快速开始)。

### Store 表面

| 成员 | 类型 | 说明 |
| --- | --- | --- |
| `store.<stateKey>` | 解包值 | 读写对应信号；对象/数组返回响应式代理 |
| `store.<getter>` | 解包值（readonly） | 只读；赋值告警并忽略 |
| `store.<action>` | 原函数类型 | 自动批处理；不绑定 `this` |
| `store.$state` | 仅 state 键的对象 | 覆盖全部 state 键的实时读写代理 |
| `store.$subscribe(cb, options?)` | `() => void` | 订阅状态快照 |

state 键集合在定义期冻结：

```ts
store.foo = 1            // 开发告警，忽略
store.$state.foo = 1     // 开发告警，忽略
```

生产模式静默忽略。`delete store.count`、`Object.defineProperty(store, ...)` 同样被忽略。

`Object.keys(store)` 只枚举 state / getter / action；`$state`、`$subscribe` 在 `Reflect.ownKeys(store)` 中可见但不可枚举，避免被对象展开带进页面 data。

#### 已移除的 store 表面

`$id`、`$patch`、`$dispose`、`$disposed`、`$reset` 都不存在：

- store 是模块单例，没有 id 注册表或释放生命周期；
- 批量写入直接写在 action 里；
- 清理订阅用 `$subscribe()` 返回的 stop；
- 重置状态在 setup 内缓存初始值并返回自定义 action。

```ts
const initial = { name: 'Ada', tags: [] as string[] }

const userStore = defineStore(() => {
  const user = signal(snapshot(initial))
  function reset() {
    user.value = snapshot(initial) // 深对象需要重新克隆，避免复用已被代理的初始值
  }
  return { user, reset }
})
```

#### `store.$subscribe(callback, options)`

```ts
interface SubscribeOptions<T = any> {
  paths?: readonly string[]       // 订阅指定路径
  selector?: (state: T) => any    // 自定义选择器，优先于 paths；只接收 state
  immediate?: boolean             // 立即回调一次初始值
  flush?: 'sync' | 'post'         // 默认 sync；post 合并到微任务
  onError?: (error: unknown) => void
}
```

```ts
const stop = store.$subscribe(
  (value, previous) => {
    // 默认订阅整个 state：value 是快照
    // paths: value 形如 { count: 1, 'user.name': 'Ada' }
    // selector: value 是选择器返回值
  },
  { paths: ['count', 'user.name'] },
)

stop()
```

`selector` 的入参是解包后的 state，不包含 action / getter：

```ts
store.$subscribe(
  (count) => console.log(count),
  { selector: (state) => state.count },
)
```

订阅为只读快照，修改快照不会影响 store。`selector` 的返回值必须能被 `snapshot()` 处理：返回 `state` 的某个字段或只含普通值的对象。回调异常、`selector`/`paths` 求值异常以及 `snapshot()` 拒绝的值都会被捕获并交给 `onError`；失败的一次运行不计入初始基线，恢复后仍会投递最新值。

`flush: 'sync'` 在状态写入的同一调用栈内回调。若回调内部继续写 state，底层 effect 无法在执行中重入，订阅会在微任务里补一次快照并投递后续值（连续自写 100 次后停止补发，开发模式告警）；需要同步看到每一步时请改用 `flush: 'post'` 或在回调外写入。

异步 action、请求重试、写入缓存等副作用都适合放在 `$subscribe` 中。

### 状态原语

状态原语的 API 形状与 [Preact Signals](https://preactjs.com/guide/v10/signals/#api) 一致：值通过 `.value` 读写。

```ts
import { batch, computed, effect, signal, untracked } from 'westate'

const count = signal(0)
count.value    // 0
count.peek()   // 0，不建立依赖
count.value = 2

const double = computed(() => count.value * 2)
double.value   // 4，只读

const stop = effect(() => {
  console.log(count.value) // 立即执行，依赖变化时重跑
})
stop()
```

#### `signal(initial?)`

```ts
function signal<T>(): Signal<T | undefined>
function signal<T>(initialValue: T): Signal<T>

interface Signal<T> extends ReadonlySignal<T> {
  value: T
}
```

```ts
const count = signal(0)
count.value      // 读
count.value = 2  // 写

const user = signal({ name: 'Ada' })
user.value.name = 'Grace'
```

- 普通对象和数组在创建、写入时自动转为响应式代理；读写保持响应式代理。
- `Date`、`Map`、`Set`、类实例原样保存。
- 冻结的普通对象/数组按 raw 值读取（`Object.freeze()` 的属性不可配置且只读，不能返回子代理）；这类值的修改本来就会被运行时拒绝，因此不做深层追踪。
- 写入与当前值相同的值（`Object.is` 比较）会被跳过，不触发 effect。
- `Signal<T>` 带内部品牌，`defineStore` 用它区分 state 与普通函数。

#### `computed(getter)`

```ts
function computed<T>(getter: (previousValue?: T) => T): Computed<T>
```

```ts
const double = computed(() => count.value * 2)
double.value // 2
```

- 惰性、缓存、只读。赋值给 `.value` 在类型层被拒绝。
- getter 可选接收上一次的计算结果：`computed<number>((previous) => ...)`。
- `Computed<T>` 带独立品牌，供 `defineStore` 与零参 action 区分；不要把它赋给普通函数类型或从 helper 返回 `() => T`，否则品牌丢失。

#### `ReadonlySignal<T>` 的公共成员

`Signal` 与 `Computed` 都实现：

| 成员 | 说明 |
| --- | --- |
| `.value` | 读取当前值；在 effect 内读取会建立依赖 |
| `.peek()` | 读取当前值但不建立依赖 |
| `.subscribe(fn)` | 立即用当前值调用一次 `fn`，之后每次变化再调用；返回停止函数 |
| `.valueOf()` / `.toString()` / `.toJSON()` | 解包为当前值；`JSON.stringify(signal)` 直接输出值 |

#### `effect(fn)`

```ts
function effect(fn: () => void | (() => void)): () => void
```

```ts
const stop = effect(() => {
  console.log(count.value)
})
stop()
```

立即执行一次；之后 `fn` 读取过的信号变化时重跑。`fn` 可以返回清理函数，会在下一次运行前或停止时调用。

#### `batch(fn)`

```ts
function batch<T>(fn: () => T): T
```

合并 `fn` 内的多次写入，effect 只在最外层 batch 结束时刷新一次；返回 `fn` 的返回值。

#### `untracked(fn)`

```ts
function untracked<T>(fn: () => T): T
```

运行 `fn`，但不把其中的信号读取计入当前 effect。

#### `action(fn)`

```ts
function action<F extends (...args: any[]) => any>(fn: F): F
```

返回包装后的函数：调用时自动 batched + untracked，`this` 与参数原样透传。`defineStore` 注入的 action 已经自动应用，无需手动包裹。

```ts
const increment = action((step: number) => {
  count.value += step
  count.value += step // 一次 flush
})
```

### 低层 API

以下 API 同样从 `westate` 导入，常规页面接入不需要。

```ts
import { bindData, signal, snapshot } from 'westate'
```

#### `snapshot(value)`

深度拷贝状态，返回可交给 `setData` / `JSON.stringify` 的值；`Date` 会复制，普通对象和数组递归拷贝。读取响应式代理时会建立依赖，因此在 effect 内使用会自动订阅所遍历的整棵子树。

```ts
const user = signal({ name: 'Ada', tags: [] as string[] })
const plain = snapshot(user.value) // 可安全 setData / JSON.stringify
```

遇到函数、Symbol、BigInt、循环引用，或 `Map`、`Set`、类实例等非普通对象会抛出 `TypeError`，帮助尽早发现不能经 `setData` 传输的状态。`reactive()` 仍会原样保留这些对象，只是阻止它们进入 `snapshot()`。它也可用于重置：把响应式状态深拷贝成普通结构，再写回新值。

#### `bindData(instance, sources)`

底层绑定 API，面向自定义宿主、测试和需要实例属性参与选择的情况。`sources` 是 `{ dataKey: () => value }`，可绑定任意读取函数，返回需要调用方管理并在卸载时 `dispose()` 的 `DataBinding`。`DataBinding` 只暴露 `dispose()`；调度、flush 和内部键集都不属于公开契约。

```ts
bindData(this, {
  count: () => count.value,
  now: () => Date.now(), // 非响应式来源只会在初始时读取一次
})
```

组件里让 `properties` 决定绑定内容时：

```ts
const members = signal({
  ada: { name: 'Ada Lovelace' },
  grace: { name: 'Grace Hopper' },
})

Component({
  properties: {
    memberId: { type: String, value: 'ada' },
  },
  lifetimes: {
    attached() {
      this.binding = bindData(this, {
        name: () => members.value[this.properties.memberId].name,
      })
    },
    detached() {
      this.binding.dispose()
    },
  },
})
```

`properties` 本身不是响应式来源：它只会在绑定 effect 因 store 变化重跑时重新读取。属性在 `attached` 之后变化时，在 `observers` 里先 `dispose()` 当前绑定，再按新值重新 `bindData()`；同一实例已有绑定时 `bindData()` 会抛错。

`instance` 只需实现 `{ data?: Record<string, any>; setData(payload) {} }`。`setData` 可以返回 Promise；rejection 与同步抛错一致，会标记未知基线并在下一次 flush 全量重发。

`defineConfig()` 建立的绑定由框架自动释放；不要依赖内部 handle。绑定在 `onHide` 期间仍然生效，`setData` 失败后下一次 flush 会自动全量重发，不需要手动刷新。

### 持久化

#### `persistStore(store, options)`

在 async 启动函数中调用：

```ts
import { persistStore } from 'westate'
import { cart } from './stores/cart'

async function bootstrap() {
  return persistStore(cart, {
    key: 'shop/cart',
    storage: undefined,        // 默认优先 wx 异步 storage
    paths: ['items', 'coupon'], // 或 selector
    selector: (state) => state.items,
    apply: (state, saved) => { state.items = saved as any },
    debounce: 200,
    version: 2,
    migrate(saved, fromVersion) {
      if (fromVersion === 1) return { ...(saved as object), coupon: null }
      return saved
    },
    onError: (error) => {},
  })
}

await handle.flush() // 立即写入
await handle.stop()  // 停止并写入最后一次
await handle.clear() // 等待在途写入后删除
```

```ts
type MaybePromise<T> = T | PromiseLike<T>

interface PersistStorage {
  get(key: string): MaybePromise<string | null | undefined>
  set(key: string, value: string): MaybePromise<void>
  remove?(key: string): MaybePromise<void>
}
```

行为：

- `persistStore()` 返回 `Promise<PersistHandle>`；恢复完成前页面可以先用默认值渲染，恢复完成后通过响应式更新。若必须首屏使用恢复后的状态，请在进入页面前 `await`。
- 默认 storage 优先使用 `wx.getStorage` / `wx.setStorage` / `wx.removeStorage`，回退到 `wx.*StorageSync`、`localStorage`，最后是内存。
- `PersistStorage` 的 `get` / `set` / `remove` 可以同步返回，也可以返回 Promise；内部统一 `await`。
- `selector` 必须同步，返回 Promise 会交给 `onError` 并跳过本次写入；`migrate` / `apply` 可以返回 Promise。
- `selector` 必须同时提供 `apply`，否则 `persistStore()` 直接抛 `TypeError`；自动恢复只支持整棵 state 或 `paths`。
- `selector` 和 `apply` 只接收 state，不包含 action；默认保存整个 `$state`；`paths` 保存 `{ [path]: value }`，恢复时按路径写回；`apply` 完全接管恢复逻辑。
- `paths` 必须是字符串数组，空字符串会被拒绝；每个路径的根键必须在当前 state 中存在。根键缺失、路径无法写回（中间段缺失或不是对象）或回读不一致会按恢复失败处理，自动写入保持关闭，避免用 `undefined` 覆盖旧数据。
- 恢复不会为缺失的中间段创建对象或数组：`user: null` 时保存的 `user.name`、空数组上保存的 `list[0].title` 无法写回，会按恢复失败处理并保留原存储值，state 结构始终由代码决定。已有对象上新增叶子字段仍然允许。
- 默认恢复只写回当前 state 键。旧存储中不在当前 state 键集合内的键会被忽略；需要迁移时用 `migrate` 返回当前结构。开发模式下会提示被忽略的键。
- 写入经过深比较去重与 `debounce`；同一时间只有一个写入在途，写入期间只保留最新待写值。`flush()` 会等待队列排空；写入失败会保留待写值，下一次 `flush()` 或状态变化时重试。
- `stop()` 先停止订阅，再 flush 最新值并等待写入完成；`clear()` 取消尚未开始的待写值，等待在途写入完成后再删除。三个 handle 方法都返回 `Promise<void>`，错误走 `onError`，不会 reject。
- 存储读取、非法 JSON、`selector`/`paths` 求值、`snapshot()`（不可序列化的值）以及 `migrate`/`apply` 的异常都会交给 `onError`，不会打断状态更新。单次快照失败后，下一次成功的快照仍会写入存储。
- 恢复阶段失败（读取异常、数据损坏、路径无法写回、`migrate`/`apply` 抛错）会关闭自动写入，避免用默认值覆盖旧数据；`handle.restored` 返回 `false`，调用 `handle.clear()` 后重新允许写入。若失败原因是 `paths` 配置本身无效，`clear()` 会复校验并继续保持写入关闭。
- 持久化写入普通 JSON 结构，并额外保留 `undefined`、`NaN`、`±Infinity`、`-0` 和 `Date`（含 `Invalid Date`）；`Map`、`Set`、类实例、函数、symbol、BigInt 等非 JSON 安全值会被拒绝并报告。普通数字、字符串、布尔和 `null` 原样写入。
- 存储信封格式为 `{ __westate__: 1, v, d }`；无信封的旧数据按版本 `0` 处理并交给 `migrate`。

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
  SubscribeOptions,
} from 'westate'
```

`Store<T>` 接收 setup 返回对象的类型，并用条件类型解包：

- `Signal<V>` → `V`
- `Computed<V>` → `V`，并保持 `readonly`
- `ReadonlySignal<V>` 可赋给 state/getter 类型（`Signal` / `Computed` 均为其子类型）
- 普通函数 → 原签名
- 其他类型在 `defineStore` 调用处报错

`StoreState<T>` 是仅含 state 键的可写对象类型。

## 常见用法

> 页面示例默认已在 `app.ts` 调用 `defineConfig()`。本库只有这一种自动接入方式；自定义宿主或测试场景使用 `bindData`。

### 渐进接入已有项目

全局安装后，已有页面/组件只需增加一个 `store` 字段：

```ts
// app.ts
import { defineConfig } from 'westate'
defineConfig({ devMode: true })

// pages/counter/index.ts
import { counter } from '../../stores/counter'

Page({
  store: counter,
  // 原有 data / methods / 生命周期保持不变
})
```

state 与 getters 自动进入 `data`，actions 自动成为页面方法。任何 data / 方法冲突都会在注册时抛错，不会静默跳过。

如果项目有自己的页面/组件包装层，不想接管全局构造器，可以只应用开发模式，再用 `bindData()` 手动绑定：

```ts
defineConfig({
  patchPage: false,
  patchComponent: false,
  devMode: true,
})
```

自动映射只绑定连接时已存在的顶层 state 键。需要拍平、改名、只暴露部分字段，或页面已有同名方法时，把 `store` 改成函数视图：

```ts
Page({
  store: () => ({
    count: counter.count,
    label: `${counter.user.name}: ${counter.double}`,
    add: counter.increment,
  }),
})
```

函数视图不设置 `$store`，动作也不会自动全量注入。

### 组合多个 store

一个页面只连接一个 store 最简单，但函数视图可以自由引用任意模块：

```ts
import { cart } from '../../stores/cart'
import { user } from '../../stores/user'

Page({
  store: () => ({
    items: cart.items,
    total: cart.total,
    owner: user.displayName,
    summary: `${user.displayName}: ${cart.total}`,
    add: cart.add,
    remove: cart.remove,
  }),
})
```

也可以创建一个根 store，把子模块的组合逻辑放在 computed 中：

```ts
import { computed, defineStore, signal } from 'westate'
import { cart } from './cart'
import { user } from './user'

const root = defineStore(() => {
  const cartState = signal(cart.$state)
  const userState = signal(user.$state)
  const summary = computed(
    () => `${userState.value.name}: ${cartState.value.items.length}`,
  )
  return { cartState, userState, summary }
})
```

`signal(other.$state)` 会共享对方的实时代理：读取会追踪原 store 的信号，写入也会落回原 store。它适合组合只读视图；如果两个 store 都需要独立修改同一份数据，优先使用上面的函数视图或把共享状态拆到第三个 store。

### 异步数据

```ts
import { computed, defineStore, signal } from 'westate'

const article = defineStore(() => {
  const loading = signal(false)
  const error = signal('')
  const data = signal<null | { id: number; title: string }>(null)
  const ready = computed(() => !loading.value && data.value !== null)

  async function fetch(id: number) {
    loading.value = true
    error.value = ''
    try {
      const res = await wx.request({ url: `/api/articles/${id}` })
      data.value = res.data as { id: number; title: string }
    } catch (cause) {
      error.value = String(cause)
    } finally {
      loading.value = false
    }
  }

  return { loading, error, data, ready, fetch }
})
```

action 的自动批处理只覆盖第一个 `await` 之前的同步部分。`await` 之后同一 tick 的多次写入仍会被绑定合并成一次 `setData`，但同步订阅会分别收到通知。需要让订阅只收到一次时，把 `await` 后的写入放进另一个同步 action：

```ts
async function load() {
  loading.value = true
  const result = await request()
  applyResult(result)
}

function applyResult(result: { id: number; title: string }) {
  data.value = result
  loading.value = false
}
```

`applyResult` 需要作为 setup 成员返回，才能按 action 自动批处理。

### 列表与筛选

```ts
import { computed, defineStore, signal } from 'westate'

const todo = defineStore(() => {
  const filter = signal<'all' | 'active' | 'done'>('all')
  const todos = signal<
    Array<{ id: string; title: string; done: boolean }>
  >([])

  const visible = computed(() => {
    if (filter.value === 'active') return todos.value.filter((todo) => !todo.done)
    if (filter.value === 'done') return todos.value.filter((todo) => todo.done)
    return todos.value
  })
  const remaining = computed(
    () => todos.value.filter((todo) => !todo.done).length,
  )

  function setFilter(value: 'all' | 'active' | 'done') {
    filter.value = value
  }
  function toggle(id: string) {
    const target = todos.value.find((todo) => todo.id === id)
    if (target) target.done = !target.done
  }
  function remove(id: string) {
    todos.value = todos.value.filter((todo) => todo.id !== id)
  }

  return { filter, todos, visible, remaining, setFilter, toggle, remove }
})

Page({
  store: () => ({
    todos: todo.visible,
    remaining: todo.remaining,
    filter: todo.filter,
    setFilter: todo.setFilter,
    toggle: todo.toggle,
    remove: todo.remove,
  }),
})
```

`visible` 返回 `todos.value` 本身时，绑定会收到数组代理并整棵快照；若列表很大，建议在视图里返回只含必要字段的新数组，或分页绑定。

### 大对象 / 大列表

绑定层是字段级的，不是行级的。若页面只渲染部分字段：

```ts
store: () => ({
  rows: rowsStore.rows.map((row) => ({
    id: row.id,
    title: row.title,
  })),
})
```

这会让快照更小，但每次变化都会重建新数组。另一种做法是把行拆成组件，每个组件只绑定自己的 `row.id`。函数视图拿不到组件实例，这种动态 id 场景使用 `bindData`：

```ts
// components/row/index.ts
import { bindData } from 'westate'
import { rowsStore } from '../../stores/rows'

Component({
  properties: { id: String },
  attached() {
    this.$binding = bindData(this, {
      row: () => rowsStore.byId[this.properties.id],
    })
  },
  detached() {
    this.$binding.dispose()
  },
})
```

### 页面显示时不需要刷新

绑定在 `onHide` 期间不会停止，后台状态变化仍会写入页面 data；`setData` 失败后下一次 flush 会自动全量重发。因此没有手动刷新 API，`onUnload` / `detached` 会自动清理绑定。

### 持久化 + 版本迁移

```ts
import { persistStore } from 'westate'
import { settings } from './stores/settings'

const persisted = persistStore(settings, {
  key: 'settings',
  paths: ['theme', 'fontSize'],
  version: 3,
  migrate(saved, from) {
    if (from < 3) {
      return {
        ...(saved as object),
        fontSize: (saved as { fontSize?: number }).fontSize ?? 14,
      }
    }
    return saved
  },
})
```

在 `app.js` / `app.ts` 的 async 启动流程中调用。若必须首屏使用恢复后的状态，在进入页面前 `await persisted`；不等待时页面会先渲染默认值，恢复完成后响应式更新。

state 键集合定义后冻结，因此旧存储里已删除或改名的键在恢复时会被忽略。需要保留数据就用 `migrate` 映射到当前键，而不是依赖自动合并。

### 重置状态（替代 `$reset`）

setup 内缓存初始值，并返回自定义 action：

```ts
import { defineStore, signal, snapshot } from 'westate'

const initial = {
  name: 'Ada',
  address: { city: 'London' },
}

const user = defineStore(() => {
  const profile = signal(snapshot(initial))

  function reset() {
    // 深对象必须重新克隆；直接写回 initial 会复用已被代理的同一份对象
    profile.value = snapshot(initial)
  }

  return { profile, reset }
})
```

浅层对象可以用 `{ ...initial }`；存在嵌套对象/数组时用 `snapshot(initial)`。

### 跨页面共享与清理

store 是模块单例，页面卸载不会销毁它。若需要在退出登录时重置，调用自定义 reset action（见上）。

若某个模块只在特定分包使用，且希望释放订阅，保存 `$subscribe()` 返回的 stop 并调用：

```ts
const stop = user.$subscribe(handleChange)
stop()
```

store 本身没有释放方法；页面绑定由 `defineConfig()` 在 `onUnload` / `detached` 自动释放，`persistStore` 返回的句柄由调用方单独维护。

### 与 `setData` 配合的注意事项

- 不要对已映射的 data key 手动 `setData`，否则会覆盖绑定基线。需要临时 UI 状态时，使用未映射的独立 data 字段。
- 绑定发送的是路径补丁，页面 `data` 需要能容纳这些路径。`defineConfig()` 已把映射字段放进初始 data；使用 `bindData` 时请确保 `instance.data` 存在对应顶层键，或首次变化会整体赋值。
- 单次 `setData` 的体积上限由小程序运行时执行；超大列表建议分页或组件化，库不做预检或拆分。

### 测试

`bindData` 与 Page/Component 无关，可以传入任何带 `setData` 的对象：

```ts
import { bindData, signal } from 'westate'

const count = signal(0)
const instance = {
  data: { count: 0 },
  calls: [] as any[],
  setData(payload: any) {
    this.calls.push(payload)
  },
}

const binding = bindData(instance, { count: () => count.value })
count.value = 1
await Promise.resolve()
expect(instance.calls).toEqual([{ count: 1 }])
binding.dispose()
```

测试中可 `await Promise.resolve()` 等待微任务后再断言 `setData`。页面/组件测试可以像仓库自身一样伪造 `Page` / `Component` 构造器，或直接用 `bindData()` 构造带 `setData` 的实例。

### TypeScript 页面实例增强

实例形态下 `defineConfig()` 会在 `onLoad` 中设置 `this.$store`，但微信官方类型不认识它。可在项目内声明：

```ts
// types/weapp.d.ts
declare namespace WechatMiniprogram.Page {
  interface InstanceProperties {
    $store?: typeof import('../stores/counter').counter
  }
}
```

组件同理，增强 `WechatMiniprogram.Component.InstanceProperties`。

`store` 是传给 `Page` / `Component` 的自定义字段。官方类型若拒绝，可为单个页面做交叉类型：

```ts
Page({
  store: counter,
  data: { title: '' },
} as WechatMiniprogram.Page.Options<{ title: string }, { store: typeof counter }>)
```

或在项目内统一封装一个带类型的 `Page` 别名。

## 设计原理

本节说明 `westate` 的内部结构、关键取舍与性能边界，面向仓库贡献者。文中的 `toRaw()`、`isReactive()`、`Symbol.for(...)` 等都是内部实现，不构成公开 API。

### 1. 分层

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
│ src/alien-core.ts → ReactiveCore             │  push-pull 响应式内核（唯一适配点）
└──────────────────────────────────────────────┘
```

响应式内核只提供底层 `signal` / `computed` / `effect` / 批处理（当前实现为 alien-signals）。小程序需要的「代理对象、setData 最小化、生命周期管理」由本库实现。

### 2. 代理图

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

#### 对象读取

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

#### 访问器

getter 被包成惰性 `computed`，以代理为 `this` 调用，因此只订阅 getter 实际读取的字段；`accessorVersionSignal` 负责在访问器被重定义或删除时使旧的 computed 失效。

setter 通过 `Reflect.set(raw, key, value, proxy)` 调用，`this` 是代理，setter 内部的 `this.x = ...` 会继续走写陷阱并更新属性信号，不会绕过响应式。

对象读取后如果返回值仍是可代理对象，`getAccessorValue()` 会在 computed 外再调用一次 `wrapValue()`，直接订阅子节点版本。这样即使 getter 每次返回同一个对象，嵌套修改也能唤醒 effect；这是 alien-signals 的 computed「返回值不变则不传播」语义下必须做的补偿。

#### 数组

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

#### 写入批处理

一次属性写入可能同时更新 `keySignal` 与 `versionSignal`。如果不加批量，第一个信号会立即刷新 effect，随后第二个信号再次刷新，导致一次写入触发两次执行。所有写陷阱都包在 `batch()` 中，保证一次逻辑写入只刷新一次。

每次实际写入还会递增共享的 `mutationEpoch`。`$subscribe({ flush: 'sync' })` 用它检测「回调内部又写了 state」：alien-signals 不会在 effect 执行期间重入自身，订阅因此会在微任务里补一次快照与通知；连续自写超过 100 次会停止补发并在开发模式告警。

#### 锁定键

`$state` 的节点带 `lockedKeys`。写入或删除不在集合内的键、以及对 `$state` 的任意 `defineProperty`：

- 开发模式 `warn()`；
- 直接返回成功但不落盘，避免严格模式下 Proxy `set` 返回 `false` 触发 `TypeError`；
- 生产模式静默忽略。

这保证 state 键集合在定义期冻结，同时不影响嵌套对象的正常写入。

### 3. `signal` 与 `computed` 包装

公开的 `signal` / `computed`（`src/signals.ts`）是与 Preact Signals 同形的对象包装；`src/core.ts` 定义后端契约 `ReactiveCore`，`src/alien-core.ts` 是唯一直接导入 alien-signals 的适配文件，`src/reactivity.ts` 则通过该接口保留函数式原语：

- 公开 `signal(value)`：返回带 `.value` getter/setter、`.peek()`、`.subscribe()` 的对象；普通对象/数组在创建与每次写入时经过 `reactive()`，`Date` / `Map` / 类实例原样保存；写入与当前值 `Object.is` 相等时跳过。
- 公开 `computed(getter)`：返回只读对象，带 `COMPUTED_BRAND`，getter 可选接收上一次的值。
- 内部 `RawSignal` / `RawComputed`（`src/core.ts`）：可直接调用的原始信号类型，由 `src/reactivity.ts` 包装后供代理图与绑定层在热路径上使用。

后端契约刻意保持最小：`signal` / `computed` / `effect` / `startBatch` / `endBatch` / `setActiveSub`。批处理、untracked、`-0` 归一化等 westate 语义留在 `src/reactivity.ts`，所以替换内核只需重写 `src/alien-core.ts`，不必改动代理图、绑定层或公开 API。

代理图的属性信号、版本信号必须存原始值，不能走公开包装，否则会出现双层代理与额外的对象分配。因此内部分层与公开 API 分层是分开的：`reactive()` 只依赖 `RawSignal`。

`signal` 的写入陷阱在值真正变化时递增共享 `mutationEpoch`，供 `$subscribe` 的同步重入检测使用；`-0` 通过单例盒子编码，绕开 `ReactiveCore` 约定的 `!==` 等值比较。

品牌使用 `Symbol.for('westate.signal')` / `Symbol.for('westate.computed')`，因此多份库副本之间仍能识别。`defineStore` 分类时先看 signal 品牌，再看 computed 品牌，最后才把普通函数当 action。

品牌也是类型层判别依据：

```ts
V extends Signal<infer T> ? T
  : V extends Computed<infer T> ? T
    : V extends AnyFunction ? V
      : never
```

品牌让 `signal()` / `computed()` 与普通 action 函数在类型层可区分；`ReadonlySignal<T>` 是两者的公共父接口。

### 4. setup store

`defineStore(setup)` 的流程：

1. 校验 `setup` 是函数；
2. 同步执行 setup 一次；
3. 遍历返回对象（`Reflect.ownKeys`）：
   - signal → `stateSignals: Map<string, Signal>`
   - computed → `getters: Map<string, Computed>`
   - 普通函数 → `actions: Map<string, Function>`
   - 其他 / symbol 键 / `$` 键 / 非法顶层键 → `TypeError`
4. 用 state 信号构造 `$state`：为每个键定义 accessor，getter 读 `stateSignal.value`，setter 写 `stateSignal.value`，再交给 `reactive()` 并锁定键集合；
5. 构造 store Proxy，写入元数据（getter/action 名称）。

store Proxy：

- 读：内置成员（`$state` / `$subscribe`）→ getter → action（缓存包装）→ state 信号；
- 写：只允许 state 键；getter/action/内置成员/未知键一律告警并忽略；
- `ownKeys` 汇总 state / getter / action / 内置成员；
- `Object.keys` 只枚举 state / getter / action（内置成员 descriptor 为非 enumerable），避免 `{...store}` 把函数带进页面 data。

action 包装：

```ts
const storeAction = action((...args) => definition.apply(undefined, args))
```

`action()` 内部是 `batch(() => untracked(() => fn.apply(this, args)))`：调用期间只刷新一次 effect，且不把 action 内的读取算进调用方的依赖。这里显式 `apply(undefined, ...)`，保持「action 不绑定 `this`」的契约；状态通过闭包访问。包装函数按名称缓存，保证 `store.action === store.action`。

`$state` 使用 accessor 而不是普通对象，是为了同时满足：

- `isReactive($state) === true`，可以直接传给 `reactive()` / `signal()` 而不二次包裹；
- `snapshot($state)` 能正常深拷贝；
- 内部 `toRaw($state)` 返回带 accessor 的 target，已有键的写入仍会落回信号；新增顶层键会绕过代理，属于内部逃生口，不对外暴露；
- 未知顶层键可被 `lockedKeys` 拦截。

没有 `$id` / `$patch` / `$dispose` / `$disposed` / `$reset`：store 是模块单例，订阅清理由 `$subscribe()` 返回的 stop 负责，重置由 setup 内的自定义 action 表达。

### 5. 绑定与 setData

绑定层的目标是把「状态变化」转换成最小 `setData`。整体流程：

1. 每个绑定字段对应一个 effect；实例形态读取 store 属性，函数视图重新执行视图函数，自动收集依赖。
2. 状态变化后，effect 对字段值做一次 `snapshot`，与「页面已收到的值」比较。
3. 只有真正变化才进入待发送队列；同一 tick 的多次变化在微任务中合并。
4. 发送前递归 diff：对象按子路径发送，数组少量变化按索引发送，长度变化或大部分元素变化时整体替换。
5. `setData` 抛错或返回 rejected Promise 时把本次涉及的键标为未知基线，下次 flush 全量重发；体积上限由小程序运行时执行。

推荐让大页面只暴露需要的字段：实例形态可以通过拆分 store 控制范围，函数视图则可以精确选择字段。

#### 5.1 每个字段一个 effect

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

#### 5.2 微任务合并

同一 tick 内：

```
count++ → effect → pending.count = 1
count++ → effect → pending.count = 2
...
flush（microtask）→ diff(lastSent, pending) → 一次 setData({ count: 2 })
```

这同时省掉了「先发 1 再发 2」的中间渲染。

#### 5.3 diff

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

#### 5.4 失败恢复

`setData` 的体积上限（约 1 MB）由小程序运行时执行，库不做预检、估算或分片。

同步异常（数据过大、实例失效）会：

1. 把本次涉及的键标记为「未知基线」；
2. 通过 `reportError` 打印错误（始终 `console.error`）；
3. 下一次 flush 对这些键发送完整值。

失败后的全量重发由下一次 flush 自动完成，不提供手动刷新 API。

### 6. 生命周期

#### Page（由 `defineConfig()` 包装）

动作在注册阶段就注入选项对象，因此用户 `onLoad` 内可直接调用。`onLoad` 顺序：

1. 设置 `this.$store`（仅实例形态）；
2. 用户 `onLoad`；
3. 建立绑定（从实例当前 `data` 取基线）。

即使用户 `onLoad` 抛错，`finally` 也会建立绑定，确保 `onUnload` 能释放 effect。

`onUnload` 顺序：释放绑定 → 用户 `onUnload`。

#### Component

actions 在注册阶段写入 `methods`。绑定建立在 `attached`，释放于 `detached`；实例形态在 `attached` 设置 `$store`。同一实例通过 symbol 标记防止重复绑定。兼容 `lifetimes` 与旧的顶层生命周期，并避免用户已有钩子被覆盖。

#### 自动接入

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

### 7. 复杂度与边界

- 读取：每次属性读取 = 1 次 Map 查找 + signal 读取；数组读取 = signal 读取。首次访问对象会扫描一次自有属性描述符，用于识别访问器。
- 写入：一次属性写入 = 1 次 raw 赋值 + 1~2 个 signal 写入，包在 batch 中。
- 绑定刷新：与绑定字段数 × 字段值大小线性相关。
- `snapshot` 是深拷贝，大对象整体绑定会产生 O(n) 拷贝。优先在函数视图中只暴露需要的字段，或返回小而稳定的派生值。
- 代理不做深度冻结；直接持有并修改原始对象会绕过响应式系统。
- 仅支持普通对象/数组深度代理；其他对象按引用处理。
- 状态必须可 JSON 序列化（`Date` 会作为 `Date` 实例发送，如需时间戳请在视图中转换）。

### 8. 为什么不是基于 Proxy 的整树 diff？

传统方案在每次 `setData` 前对整棵 data 做深比较，或让用户手动调用 `update`。本库把「依赖发现」交给信号图：只有被绑定字段读取过的数据才参与快照与 diff，未绑定字段完全不产生开销。函数视图复用同一套信号图，只是把「读哪些字段」交给用户显式表达。

### 9. 与 alien-signals 的关系

本库不 fork 内核，只使用其公开 API。后端被收窄到一个显式契约：

- `src/core.ts` 定义 `ReactiveCore`：`signal`、`computed`、`effect`、`startBatch` / `endBatch`、`setActiveSub`；
- `src/alien-core.ts` 是唯一直接导入 alien-signals 的模块，负责把其 API 适配成 `ReactiveCore`；
- `src/reactivity.ts` 只面向 `ReactiveCore`，在其上实现批处理、untracked、`-0` 归一化与对象包装；代理图、绑定层与公开 API 都不感知具体内核。

对应关系：`signal`（内部 `RawSignal`）提供状态与属性级存储；`computed` 提供 getter 缓存；`effect` 驱动绑定与订阅；`startBatch` / `endBatch` 保证写入原子性。

ESM 与 CJS 产物都内联 alien-signals，产物自包含，避免微信「构建 npm」在解析只有 `exports`、没有 `main` 的依赖时失败。代价是每条入口各携带一份内核代码；首个加载的 westate 副本会把它的 `ReactiveCore` 登记到宿主单例，重复副本直接复用同一份函数，否则两份 alien-signals 依赖图互不可见，跨副本的 store 与绑定不会互相触发。两条入口实现同一套公开 API。

本库不再要求用户直接导入 alien-signals 来获得 `signal` / `computed`；主入口提供带品牌、自动 `reactive()` 的版本。两条入口都已内联内核，用户无需安装或解析 `alien-signals`。由于内核随包内联，用户另行安装的 alien-signals 与 westate 使用不同的依赖图，不能混用；需要响应式原语时请使用 westate 导出的 `signal` / `computed` / `effect`。

响应式节点表、调度队列、devMode、页面/组件绑定等可变状态放在 `Symbol.for('westate.shared.v1')` 对应的宿主全局单例中（见 `src/shared.ts`）。host 按 `globalThis` → `global` → `self` → `window` 回退，最后才使用 `Function('return this')`，兼容未暴露 `globalThis` 的旧基础库；host 不可扩展时退化为模块内单例。品牌也使用 `Symbol.for`，确保重复副本可识别。自动绑定 handle 不再挂到页面实例的公开 symbol 上，而是存进共享 `WeakMap`，只供生命周期内部查找和释放；手动 `bindData()` 的返回值仍由调用方管理。

### 10. 异步持久化

`persistStore()` 是异步函数，返回 `Promise<PersistHandle>`。恢复顺序是：`await storage.get()` → 解析信封 → 解码数据 → `await migrate()`（可选）→ `await apply()` 或自动写回 → 建立订阅。恢复失败会交给 `onError`，然后以默认状态继续订阅，但自动写入保持关闭（`handle.restored === false`），避免默认值覆盖可能仍可恢复的旧数据；`clear()` 成功后重新允许写入，但 `paths` 配置本身无效时会复校验并继续保持关闭。

`PersistStorage` 的 `get` / `set` / `remove` 允许同步或异步返回，内部统一 `await`。默认适配器优先使用微信异步 API，其次 `wx.*StorageSync`、`localStorage`、内存。

写入使用单队列 + latest-wins：同一时间只有一个 `set` 在途，期间只保留最新快照；`flush()` 等待队列排空。`stop()` 先停止订阅再 flush；`clear()` 取消尚未开始的待写值，等待在途写入后再 `remove`。三个 handle 方法都返回 Promise，错误走 `onError`。

`selector` 必须同步，因为它在 effect 内执行；返回 thenable 会被拒绝并报告。使用 `selector` 时必须提供 `apply`，否则无法自动恢复。`migrate` / `apply` 位于恢复阶段，可以返回 Promise。

`paths` 在写入前会验证根键存在，并在 `setByPath()` 后回读比较；根键缺失、路径无法写回（中间段缺失或不是对象）或回读不一致时按恢复失败处理，避免后续 latest-wins 写入把旧数据覆盖成 `undefined`。

写入前会对快照做 JSON 安全编码：`undefined`、`NaN`、`±Infinity`、`-0` 和 `Date` 通过标记对象保留，普通原始值原样写入，`Map` / `Set` / 类实例 / 函数等不可编码值直接报错。若用户对象的键恰好是标记键 `__westate_type__`，整个对象会被包一层 `{ __westate_type__: 'object', value: entries }`，避免误判。

### 11. 入口

`westate` 是唯一公开入口，导出 `defineStore`、`defineConfig`、`signal`、`computed`、`effect`、`batch`、`untracked`、`action`、`snapshot`、`bindData` 和 `persistStore`。`markRaw`、`getBinding`、`reactive`、`toRaw`、`isReactive`、`flushTaskQueue`、`RawSignal` / `RawComputed` 只作为内部实现存在；代理图与调度队列的细节见本节与 `src/`。

## 约定与限制

- 状态是普通数据树。请勿在 state 中存放函数、DOM 节点；`Date`、`Map`、`Set`、类实例不会被代理。
- 通过代理读写状态；持有并使用原始对象（或解构得到的原始值）不会触发更新。
- `const { count } = store` 得到的是普通值快照，不会响应式更新；请使用 `store.count`，或在函数视图中读取 `counter.count`。
- 默认持久化整棵 state 时，每次变化都会快照并深比较；状态较大时用 `paths` 或 `selector` 缩小范围，或用 `debounce` 合并写入。
- getter 应保持纯函数；不要在 getter 中写状态。
- 一个页面/组件建议只连接一个根 store；多模块通过函数视图组合，见[常见用法](#常见用法)。
- 绑定数据键是 WXML 顶层字段，不能包含 `.`、`[`、`]`，也不能是 `__proto__` / `constructor` / `prototype`。
- 实例形态在连接时读取当前的顶层 state 键；之后新增的 state 键不会自动加入绑定。函数视图的键集合同样在注册时冻结。
- 动作名不能与页面/组件已有方法或框架保留成员（生命周期、`data`、`methods`、`properties` 等）冲突。
- `defineConfig()` 会替换全局 `Page` / `Component`，是本库唯一的自动接入方式；如项目里还有其他包装器，注意调用顺序。
- `devMode` 默认关闭，只影响开发期警告；错误始终输出。

## 兼容性

- 微信基础库：支持 `Proxy` 的版本（2.x 及以上）；宿主全局对象按 `globalThis` → `global` → `self` → `window` 回退，兼容未暴露 `globalThis` 的旧基础库。
- 渲染引擎：WebView、Skyline 均可；与 glass-easel 组件生命周期兼容。
- 构建：ESM + CJS；单入口 `dist/index.*`，目标 ES2018。两条入口都内联 `alien-signals`，产物自包含，避免微信 npm 构建解析 `exports`-only 依赖失败。
- TypeScript：提供完整 `.d.ts`。

## 开发

```bash
pnpm install
pnpm typecheck
pnpm test
pnpm test:coverage
pnpm build
pnpm typecheck:dist
pnpm size
pnpm example:prepare   # 构建并准备可导入微信开发者工具的示例
```

示例工程位于 `example/`，用微信开发者工具打开 `example/` 即可。

## 致谢

响应式核心来自 [stackblitz/alien-signals](https://github.com/stackblitz/alien-signals)。

## License

[MIT](LICENSE)