# API

三个入口，边界明确：

| 入口 | 内容 |
| --- | --- |
| `westate` | store 定义、`defineConfig` 接入、页面绑定配置 |
| `westate/advanced` | 局部响应式、绑定句柄、底层绑定、调试工具 |
| `westate/persist` | 持久化 |

- [接入](#接入)
- [Store](#store)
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
- 两个补丁都关闭时只应用 `devMode`，不要求全局构造器存在，适合手动使用 `connectPage` / `connectComponent` 的项目。
- 未知字段、非布尔值直接抛错。
- TypeScript 下 `store` 是自定义字段；官方 Page/Component 类型不接受时，可用交叉类型或项目内封装带类型的构造器（见常见用法）。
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
| `store` | `Store \| (() => Record<string, unknown>)` | store 实例（自动模式）或视图工厂（显式模式） |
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

### `defineStore(options)`

```ts
function defineStore<S, G, A>(options: {
  state: () => S
  getters?: G & ((state: S) => any) & ThisType<Store<S, G, A>>
  actions?: A & ThisType<Store<S, G, A>>
}): Store<S, G, A>
```

创建一个单例 store。每次调用都会创建新实例；通常只在模块顶层调用一次。

```ts
const store = defineStore({
  state: () => ({
    filter: 'all' as 'all' | 'done',
    todos: [] as Array<{ id: string; title: string; done: boolean }>,
  }),
  getters: {
    // 箭头函数：state 显式传入
    visible: (state) =>
      state.filter === 'all'
        ? state.todos
        : state.todos.filter((todo) =>
            state.filter === 'done' ? todo.done : !todo.done,
          ),
    // 方法写法：使用 this（可访问其他 getter / action）
    remaining(): number {
      return this.todos.filter((todo) => !todo.done).length
    },
  },
  actions: {
    add(title: string) {
      this.todos.push({ id: String(Date.now()), title, done: false })
    },
    toggle(id: string) {
      const todo = this.todos.find((item) => item.id === id)
      if (todo) todo.done = !todo.done
    },
  },
})
```

约束：

- state 必须是普通可序列化数据树。
- getter / action 名称不能与 state 键冲突，也不能以 `$` 开头（保留给内置成员）。
- action 自动包裹批处理：一次 action 内的多次写入只产生一次订阅通知/渲染调度。

### Store 成员

| 成员 | 类型 | 说明 |
| --- | --- | --- |
| `store.<stateKey>` | `S[K]` | 读取/写入状态 |
| `store.<getter>` | 推导值 | 惰性计算的派生值 |
| `store.<action>` | 原函数签名 | 已绑定 `this` 的动作 |
| `store.$state` | `S` | 响应式状态代理 |
| `store.$patch(partial \| fn)` | `void` | 浅合并补丁或函数式修改 |
| `store.$reset()` | `void` | 恢复到创建时快照（含删除后加键） |
| `store.$subscribe(cb, options?)` | `() => void` | 订阅状态变化 |
| `store.$dispose()` | `void` | 停止所有 store 级订阅 |
| `store.$disposed` | `boolean` | 是否已释放 |

`$patch` 是浅合并：嵌套对象会整体替换。需要精细修改时使用函数式写法：

```ts
store.$patch((state) => {
  state.user.name = 'Grace'
})
```

### `store.$subscribe(callback, options)`

```ts
interface SubscribeOptions {
  paths?: readonly string[]              // 订阅指定路径
  selector?: (store: Store) => unknown   // 自定义选择器，优先于 paths
  immediate?: boolean                    // 立即回调一次初始值
  flush?: 'sync' | 'post'                // 默认 sync；post 合并到微任务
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

订阅为只读快照，修改快照不会影响 store。回调异常会被捕获并交给 `onError`。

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

### `snapshot(value)`

深度转换为普通 JSON 结构。读取响应式代理时会建立依赖，因此在 effect 内使用会自动订阅所遍历的整棵子树。

```ts
const plain = snapshot(state.user) // 可安全 setData / JSON.stringify
```

遇到函数、Symbol、BigInt 或循环引用会抛出 `TypeError`，帮助尽早发现不可序列化状态。

### `toRaw(value)` / `isReactive(value)` / `markRaw(value)`

- `toRaw`：返回代理背后的原始对象（浅层）。
- `isReactive`：判断是否为 `reactive()` 创建的代理。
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
  count: () => count.value,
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

`defineConfig` 会自动在页面卸载时调用 `dispose()`；通常只需在 `onShow` 中使用 `refresh()`。普通场景不需要访问绑定句柄。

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

同步排空微任务队列，供测试使用。正常应用代码不需要调用；绑定和 `setData` 会在微任务中自动合并执行。

需要 `signal` / `computed` / `effect` 等底层原语时，直接导入 `alien-signals`（它已是本库的运行时依赖）。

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
- 写入经过深比较去重与 `debounce`；存储异常交给 `onError`。
- 存储信封格式为 `{ __westate__: 1, v, d }`；无信封的旧数据按版本 `0` 处理并交给 `migrate`。

## 类型

主入口：

```ts
import type {
  Store,
  DefineStoreOptions,
  SubscribeOptions,
  DefineConfigOptions,
  BindOptions,
} from 'westate'
```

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

`Store<S, G, A>` 是 state、getter 返回值、action 绑定后的交叉类型。
