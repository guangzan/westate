# API

三个入口，边界明确：

| 入口 | 内容 |
| --- | --- |
| `westate` | setup store、状态原语、`defineConfig` 接入、页面绑定配置 |
| `westate/advanced` | 局部响应式、绑定句柄、底层绑定、调试工具 |
| `westate/persist` | 持久化 |

- [接入](#接入)
- [Store](#store)
- [状态原语](#状态原语)
- [Store 表面](#store-表面)
- [绑定配置](#绑定配置)
- [进阶能力](#进阶能力)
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
- 两个补丁都关闭时只应用 `devMode`，不要求全局构造器存在；需要手动绑定时配合 `westate/advanced` 的 `bindData()`。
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
- 注册时视图抛错或返回非普通对象会终止注册；运行期抛错交给 `binding.onError`，保留上一次有效 data，下一次状态变化时重试。
- 需要组件实例属性（如 `properties.id`）参与选择时，使用 advanced 的 `bindData`。

### 页面字段

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `store` | `Store<any> \| (() => Record<string, unknown>)` | store 实例（自动模式）或视图工厂（显式模式） |
| `binding` | `BindOptions` | 调度、载荷上限、错误处理 |

WXML 事件会把 `event` 作为第一个参数传入；动作需要具体参数时，用页面方法包一层。

### 组件

`Component` 使用相同的 `store` / `binding` 字段：

- actions 注入到 `methods`。
- 绑定在 `attached` 建立、`detached` 释放。
- 若存在 `lifetimes`，优先包装 `lifetimes.attached/detached`；缺少时包装旧式顶层钩子；都没有时自动补充。
- `properties` 由框架合并进 `instance.data`，绑定以实例实际值为基线。
- 自动映射/视图产生的 data 键与 `properties` 同名时直接抛错；实例形态下组件已有 `$store` 也直接抛错。

## Store

### `defineStore(id, setup)`

```ts
function defineStore<T extends object>(
  id: string,
  setup: () => T, // 成员只能是 signal() / computed() / 普通函数
): Store<T>
```

在一个模块顶层调用一次，得到单例 store。`id` 必须是非空字符串；setup 同步执行一次。没有工厂、没有按 id 缓存、没有重复 id 检查。setup 返回其他类型的成员会在定义处产生类型错误。

```ts
import { computed, defineStore, signal } from 'westate'

export const todoStore = defineStore('todos', () => {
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
| `signal(...)` | state | 读取/写入解包为值；普通对象/数组自动 `reactive()` |
| `computed(...)` | getter | 只读；读取时执行 |
| 普通函数 | action | 原签名；调用时自动 `batch`；不绑定 `this` |
| 其他值 / symbol / `$` 键 / 非法键 | 定义期 `TypeError` | 立即失败 |

setup 返回数组、`null` 或其他非普通对象也会抛 `TypeError`。

### `$id`

定义时的 id，只读。项目没有 id 注册表，因此不检查重复。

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

- 普通对象和数组在创建、写入时自动 `reactive()`；读写保持响应式代理。
- `Date`、`Map`、`Set`、类实例原样保存。
- `markRaw(obj)` 可以退出自动代理；`markRaw` 从 `westate/advanced` 导入。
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

### `batch(fn)`

手动合并一次同步写入；action 外部组合多次写入时使用。嵌套 batch 会合并到最外层结束。

### `reactive(target)` / `snapshot(value)`

主入口复用 advanced 的实现，语义见下方 [进阶能力](#进阶能力)。

## Store 表面

| 成员 | 类型 | 说明 |
| --- | --- | --- |
| `store.<stateKey>` | 解包值 | 读写对应信号；对象/数组返回响应式代理 |
| `store.<getter>` | 解包值（readonly） | 只读；赋值告警并忽略 |
| `store.<action>` | 原函数类型 | 自动批处理；不绑定 `this` |
| `store.$id` | `string` | 只读定义 id |
| `store.$state` | 仅 state 键的对象 | 覆盖全部 state 键的实时读写代理 |
| `store.$patch(obj \| fn)` | `void` | 按 state 键写信号；函数式收到 `$state` |
| `store.$subscribe(cb, options?)` | `() => void` | 订阅状态快照 |
| `store.$dispose()` | `void` | 停止所有 store 级订阅 |
| `store.$disposed` | `boolean` | 是否已释放 |

state 键集合在定义期冻结：

```ts
store.foo = 1            // 开发告警，忽略
store.$state.foo = 1     // 开发告警，忽略
store.$patch({ foo: 1 }) // 开发告警，忽略
```

生产模式静默忽略。`delete store.count`、`Object.defineProperty(store, ...)` 同样被忽略。

`Object.keys(store)` 只枚举 state / getter / action；`$id`、`$state` 等内置成员在 `Reflect.ownKeys(store)` 中可见但不可枚举，避免被对象展开带进页面 data。

`$patch` 是浅合并：嵌套对象会整体替换。需要精细修改时使用函数式写法：

```ts
store.$patch((state) => {
  state.user.name = 'Grace'
})
```

### 移除 `$reset`

`$reset()` 不再存在。setup 内缓存初始值并返回自定义 action：

```ts
const initial = { name: 'Ada', tags: [] as string[] }

const userStore = defineStore('user', () => {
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
  selector?: (store: T) => any    // 自定义选择器，优先于 paths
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

`selector` 的入参是解包后的 `Store<T>`：

```ts
store.$subscribe(
  (count) => console.log(count),
  { selector: (state) => state.count },
)
```

订阅为只读快照，修改快照不会影响 store。`selector` 的返回值必须能被 `snapshot()` 处理：返回 `state` 的某个字段或只含普通值的对象，不要直接 `(store) => store`（action 是函数，`snapshot()` 会拒绝）。回调异常、`selector`/`paths` 求值异常以及 `snapshot()` 拒绝的值都会被捕获并交给 `onError`；失败的一次运行不计入初始基线，恢复后仍会投递最新值。

## 绑定配置

### `BindOptions`

```ts
interface BindOptions {
  scheduler?: 'microtask' | 'sync' // 默认 microtask
  maxPayloadBytes?: number         // 默认 512 KiB
  onError?: (error: unknown, key?: string) => void
}
```

通过页面字段传入：

```ts
Page({
  store,
  binding: {
    maxPayloadBytes: 256 * 1024,
    onError: (error, key) => report(error, key),
  },
})
```

## 进阶能力

以下 API 从 `westate/advanced` 导出。它们与主入口同等稳定，但常规页面接入不需要。

```ts
import {
  batch,
  bindData,
  flushTaskQueue,
  getBinding,
  isReactive,
  markRaw,
  reactive,
  snapshot,
  toRaw,
} from 'westate/advanced'
```

### `reactive(target)`

返回深度响应式代理：

```ts
const state = reactive({
  user: { name: 'Ada', tags: [] as string[] },
  filter: 'all',
})

state.user.name = 'Grace'
state.user.tags.push('math')
```

实现要点：

- 普通对象：每个属性一个惰性信号；未读取的属性不创建信号。
- 数组：整个数组一个版本信号；`push/pop/shift/unshift/splice/sort/reverse/fill/copyWithin` 被包裹，普通方法在代理上调用，元素仍是代理。
- 访问器属性：以代理为 `this` 调用 getter，getter 内的读取也会被追踪。
- 嵌套对象读取会同时追踪子节点版本，保证 `state.user` 作为整体被观察时，任意子字段变化都能触发。
- 非普通对象（`Date`、`Map`、`Set`、类实例）原样返回，不递归代理。
- 对同一原始对象的多次 `reactive()` 返回同一代理。
- `$state` 使用同一套代理，并额外锁定顶层键集合。

### `snapshot(value)`

深度转换为普通 JSON 结构。读取响应式代理时会建立依赖，因此在 effect 内使用会自动订阅所遍历的整棵子树。

```ts
const plain = snapshot(state.user) // 可安全 setData / JSON.stringify
```

遇到函数、Symbol、BigInt 或循环引用会抛出 `TypeError`，帮助尽早发现不可序列化状态。

### `toRaw(value)` / `isReactive(value)` / `markRaw(value)`

- `toRaw`：返回代理背后的原始对象（浅层）。
- `isReactive`：判断是否为 `reactive()` 创建的代理；`store.$state` 返回 true。
- `markRaw`：标记对象不参与响应式转换与快照克隆，适合第三方实例、大块只读常量。

```ts
const sdk = markRaw(new SomeSDK())
const state = reactive({ sdk })
state.sdk === sdk // true
snapshot(state.sdk) === sdk // true
```

### `bindData(instance, sources, options?)`

最底层绑定。`sources` 是 `{ dataKey: () => value }`，可绑定任意读取函数：

```ts
bindData(this, {
  count: () => count(),
  now: () => Date.now(), // 非响应式来源只会在初始时读取一次
})
```

`instance` 只需实现 `{ data?: Record<string, any>; setData(payload) {} }`。

### `getBinding(instance)`

返回 `defineConfig()` 为该页面/组件创建的绑定（不存在时为 `undefined`）。用于在 `onShow` 或 `setData` 失败后立即恢复：

```ts
import { getBinding } from 'westate/advanced'

Page({
  store,
  onShow() {
    getBinding(this)?.refresh()
  },
})
```

```ts
interface DataBinding {
  keys: readonly string[]
  disposed: boolean
  flush(): void     // 立即发送待处理变化
  refresh(): void   // 忽略缓存，强制全量重发
  dispose(): void   // 停止监听
}
```

`defineConfig` 会自动在页面卸载时调用 `dispose()`；通常只需在 `onShow` 中使用 `refresh()`。

### `batch(fn)`

手动合并一次同步写入：

```ts
batch(() => {
  store.a = 1
  store.b = 2
}) // 只通知一次
```

action 内部已自动批处理；该 API 主要用于 action 之外的手动组合，或与 `reactive()` 搭配。

### `flushTaskQueue()`

同步排空微任务队列，供测试使用。正常应用代码不需要调用。

## 持久化

### `persistStore(store, options)`

```ts
import { persistStore } from 'westate/persist'

const handle = persistStore(store, {
  key: 'shop/cart',
  storage: undefined,        // 默认 wx storage
  paths: ['items'],          // 或 selector
  selector: (state) => state.items,
  apply: (store, saved) => { store.items = saved as any },
  debounce: 100,
  version: 1,
  migrate: (saved, fromVersion) => saved,
  onError: (error) => {},
})

handle.flush() // 立即写入
handle.stop()  // 停止并写入最后一次
handle.clear() // 删除存储
```

行为：

- 调用时同步读取并恢复，因此应在页面注册前调用。
- 默认保存整个 `$state`；`paths` 保存 `{ [path]: value }`，恢复时按路径写回；`apply` 完全接管恢复逻辑。
- 默认恢复走 `$patch`。旧存储中不在当前 state 键集合内的键会被忽略；需要迁移时用 `migrate` 返回当前结构。
- 写入经过深比较去重与 `debounce`；存储读写、`selector`/`paths` 求值、`snapshot()`（不可序列化的值）以及 `migrate`/`apply` 的异常都会交给 `onError`，不会打断状态更新。首次快照失败后，下一次成功的快照仍会写入存储。
- 存储信封格式为 `{ __westate__: 1, v, d }`；无信封的旧数据按版本 `0` 处理并交给 `migrate`。

## 类型

主入口：

```ts
import type {
  Computed,
  Signal,
  Store,
  StoreState,
  SubscribeOptions,
  DefineConfigOptions,
  BindOptions,
} from 'westate'
```

`Store<T>` 接收 setup 返回对象的类型，并用条件类型解包：

- `Signal<V>` → `V`
- `Computed<V>` → `V`，并保持 `readonly`
- 普通函数 → 原签名
- 其他类型在 `defineStore` 调用处报错

`StoreState<T>` 是仅含 state 键的可写对象类型。

advanced：

```ts
import type {
  DataBinding,
  Reactive,
  SetDataInstance,
} from 'westate/advanced'
```

persist：

```ts
import type {
  PersistOptions,
  PersistStorage,
  PersistHandle,
} from 'westate/persist'
```
