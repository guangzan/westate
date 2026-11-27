# API

所有 API 从 `westate` 导入：

| 入口 | 内容 |
| --- | --- |
| `westate` | setup store、状态原语、接入、绑定、持久化 |

- [接入](#接入)
- [Store](#store)
- [状态原语](#状态原语)
- [Store 表面](#store-表面)
- [低层 API](#低层-api)
- [持久化](#持久化)
- [类型](#类型)

## 接入

### `defineConfig(options?)`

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

### `store` 字段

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
- 注册时视图抛错或返回非普通对象会终止注册；运行期抛错会打印错误并保留上一次有效 data，下一次状态变化时重试。
- 需要组件实例属性（如 `properties.id`）参与选择时，使用 `bindData`。

### 页面字段

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `store` | `Store<any> \| (() => Record<string, unknown>)` | store 实例（自动模式）或视图工厂（显式模式） |

WXML 事件会把 `event` 作为第一个参数传入；动作需要具体参数时，用页面方法包一层。

绑定在 `onHide` 期间保持；`setData` 失败后下一次 flush 会自动全量重发。没有手动刷新 API。

### 组件

`Component` 使用相同的 `store` 字段：

- actions 注入到 `methods`。
- 绑定在 `attached` 建立、`detached` 释放。
- 若存在 `lifetimes`，优先包装 `lifetimes.attached/detached`；缺少时包装旧式顶层钩子；都没有时自动补充。
- `properties` 由框架合并进 `instance.data`，绑定以实例实际值为基线。
- 自动映射/视图产生的 data 键与 `properties` 同名时直接抛错；实例形态下组件已有 `$store` 也直接抛错。

## Store

### `defineStore(setup)`

```ts
function defineStore<T extends object>(
  setup: () => T, // 成员只能是 signal() / computed() / 普通函数
): Store<T>
```

在一个模块顶层调用一次，得到单例 store。setup 同步执行一次；返回值决定 store 的成员。没有工厂、没有缓存层。setup 返回其他类型的成员会在定义处产生类型错误。

```ts
import { computed, defineStore, signal } from 'westate'

export const todoStore = defineStore(() => {
  const filter = signal<'all' | 'done'>('all')
  const todos = signal<
    Array<{ id: string; title: string; done: boolean }>
  >([])

  const visible = computed(() =>
    filter() === 'all'
      ? todos()
      : todos().filter((todo) => (filter() === 'done' ? todo.done : !todo.done)),
  )
  const remaining = computed(
    () => todos().filter((todo) => !todo.done).length,
  )

  function add(title: string) {
    todos().push({ id: String(Date.now()), title, done: false })
  }

  function toggle(id: string) {
    const todo = todos().find((item) => item.id === id)
    if (todo) todo.done = !todo.done
  }

  return { filter, todos, visible, remaining, add, toggle }
})
```

setup 返回值分类：

| 返回值 | 成为 | 规则 |
| --- | --- | --- |
| `signal(...)` | state | 读取/写入解包为值；普通对象/数组自动转为响应式代理 |
| `computed(...)` | getter | 只读；读取时执行 |
| 普通函数 | action | 原签名；调用时自动合并写入；不绑定 `this` |
| 其他值 / symbol / `$` 键 / 非法键 | 定义期 `TypeError` | 立即失败 |

setup 返回数组、`null` 或其他非普通对象也会抛 `TypeError`。

## 状态原语

### `signal(initial?)`

```ts
function signal<T>(): Signal<T | undefined>
function signal<T>(initialValue: T): Signal<T>
```

```ts
const count = signal(0)
count()      // 读
count(2)     // 写

const user = signal({ name: 'Ada' })
user().name = 'Grace'
```

- 普通对象和数组在创建、写入时自动转为响应式代理；读写保持响应式代理。
- `Date`、`Map`、`Set`、类实例原样保存。
- 冻结的普通对象/数组按 raw 值读取（`Object.freeze()` 的属性不可配置且只读，不能返回子代理）；这类值的修改本来就会被运行时拒绝，因此不做深层追踪。
- `Signal<T>` 带内部品牌，`defineStore` 用它区分 state 与普通函数。

### `computed(getter)`

```ts
function computed<T>(getter: (previousValue?: T) => T): Computed<T>
```

```ts
const double = computed(() => count() * 2)
double() // 2
```

- 惰性、缓存、只读。
- `Computed<T>` 带独立品牌，供 `defineStore` 与零参 action 区分。
- 不要把它赋给 `() => T` 或从 helper 返回 `() => T`，否则品牌丢失，类型层会把它当 action。

`snapshot()` 与 `bindData()` 属于按需 API，见下方 [低层 API](#低层-api)。

## Store 表面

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

### 已移除的 store 表面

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
    user(snapshot(initial)) // 深对象需要重新克隆，避免复用已被代理的初始值
  }
  return { user, reset }
})
```

### `store.$subscribe(callback, options)`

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

## 低层 API

以下 API 同样从 `westate` 导入，常规页面接入不需要。

```ts
import { bindData, signal, snapshot } from 'westate'
```

### `snapshot(value)`

深度拷贝状态，返回可交给 `setData` / `JSON.stringify` 的值；`Date` 会复制，普通对象和数组递归拷贝。读取响应式代理时会建立依赖，因此在 effect 内使用会自动订阅所遍历的整棵子树。

```ts
const user = signal({ name: 'Ada', tags: [] as string[] })
const plain = snapshot(user()) // 可安全 setData / JSON.stringify
```

遇到函数、Symbol、BigInt、循环引用，或 `Map`、`Set`、类实例等非普通对象会抛出 `TypeError`，帮助尽早发现不能经 `setData` 传输的状态。`reactive()` 仍会原样保留这些对象，只是阻止它们进入 `snapshot()`。

### `bindData(instance, sources)`

底层绑定 API，面向自定义宿主、测试和需要实例属性参与选择的情况。`sources` 是 `{ dataKey: () => value }`，可绑定任意读取函数，返回需要调用方管理并在卸载时 `dispose()` 的 `DataBinding`。`DataBinding` 只暴露 `dispose()`；调度、flush 和内部键集都不属于公开契约。

```ts
bindData(this, {
  count: () => count(),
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
        name: () => members()[this.properties.memberId].name,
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

`defineConfig()` 建立的绑定由框架自动释放；不要依赖内部 handle。

## 持久化

### `persistStore(store, options)`

```ts
import { persistStore } from 'westate'

const handle = await persistStore(store, {
  key: 'shop/cart',
  storage: undefined,        // 默认优先 wx 异步 storage
  paths: ['items'],          // 或 selector
  selector: (state) => state.items,
  apply: (state, saved) => { state.items = saved as any },
  debounce: 100,
  version: 1,
  migrate: (saved, fromVersion) => saved,
  onError: (error) => {},
})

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
- 默认恢复只写回当前 state 键。旧存储中不在当前 state 键集合内的键会被忽略；需要迁移时用 `migrate` 返回当前结构。
- 写入经过深比较去重与 `debounce`；同一时间只有一个写入在途，写入期间只保留最新待写值。`flush()` 会等待队列排空；写入失败会保留待写值，下一次 `flush()` 或状态变化时重试。
- `stop()` 先停止订阅，再 flush 最新值并等待写入完成；`clear()` 取消尚未开始的待写值，等待在途写入完成后再删除。三个 handle 方法都返回 `Promise<void>`，错误走 `onError`，不会 reject。
- 存储读取、非法 JSON、`selector`/`paths` 求值、`snapshot()`（不可序列化的值）以及 `migrate`/`apply` 的异常都会交给 `onError`，不会打断状态更新。单次快照失败后，下一次成功的快照仍会写入存储。
- 恢复阶段失败（读取异常、数据损坏、路径无法写回、`migrate`/`apply` 抛错）会关闭自动写入，避免用默认值覆盖旧数据；`handle.restored` 返回 `false`，调用 `handle.clear()` 后重新允许写入。若失败原因是 `paths` 配置本身无效，`clear()` 会复校验并继续保持写入关闭。
- 持久化值会额外编码 `undefined`、`NaN`、`±Infinity`、`-0`、`Date`（含 `Invalid Date`）；`Map`、`Set`、类实例、函数、symbol、BigInt 等非 JSON 安全值会被拒绝并报告。普通数字、字符串、布尔和 `null` 原样写入。
- 存储信封格式为 `{ __westate__: 1, v, d }`；无信封的旧数据按版本 `0` 处理并交给 `migrate`。

## 类型

```ts
import type {
  Computed,
  DataBinding,
  DefineConfigOptions,
  MaybePromise,
  PersistHandle,
  PersistOptions,
  PersistStorage,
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
- 普通函数 → 原签名
- 其他类型在 `defineStore` 调用处报错

`StoreState<T>` 是仅含 state 键的可写对象类型。
