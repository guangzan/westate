# westate

基于 [alien-signals](https://github.com/stackblitz/alien-signals) 的微信小程序状态管理库。

它把信号级细粒度响应式带到小程序：状态变化只在真正使用它的页面/组件上触发，并通过路径级 diff 生成最小的 `setData` 补丁。

## 特性

- **setup store**：`defineStore(id, setup)` 用 `signal` / `computed` / 普通函数组成 store，没有 `this`、options 对象或迁移层。
- **细粒度响应式**：每个对象属性、每个数组变更都有独立的依赖关系；无关字段变化不会唤醒页面。
- **最小 `setData`**：同一 tick 内的多次写入合并为一次调用；对象/数组按路径 diff，只发送变化的 `user.profile.city`、`list[2].done`。
- **零样板接入**：`defineConfig()` 后页面/组件只加一个 `store` 字段；state 与 getters 自动映射进 data，actions 自动注入。
- **按需视图**：需要拍平、改名或只暴露部分字段时，把 `store` 写成返回视图的函数。
- **类型完整**：state / getters / actions 全量推导；getter 只读，action 保留原签名。
- **动作级批处理**：一个 action 内多次写状态只触发一次订阅与一次渲染调度。
- **持久化插件**：按路径或选择器持久化到 `wx.*StorageSync`，支持版本迁移、防抖。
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

export const counter = defineStore('counter', () => {
  const count = signal(0)
  const history = signal<number[]>([])
  const user = signal({ name: 'Ada' })

  const double = computed(() => count() * 2)
  const greeting = computed(() => `Hello ${user().name}`)
  const canUndo = computed(() => history().length > 0)

  function increment(step = 1) {
    count(count() + step)
    history().push(count())
  }

  function rename(name: string) {
    user().name = name // signal 持有 reactive 代理，深层写入会触发更新
  }

  function undo() {
    history().pop()
    count(history().at(-1) ?? 0)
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

- `defineStore(id, setup)` 的 `id` 必须是非空字符串；setup 同步执行一次。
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
<button bindtap="onIncrement">+1</button>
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

## Store 表面

| 成员 | 说明 |
| --- | --- |
| `store.<stateKey>` | 读写对应信号，对象/数组返回响应式代理 |
| `store.<getter>` | 只读 getter；赋值会告警并忽略 |
| `store.<action>` | 原签名可调用，自动批处理 |
| `store.$id` | 定义时的 id |
| `store.$state` | 覆盖全部 state 键的实时读写代理 |
| `store.$patch(obj \| fn)` | 按 state 键写信号；函数式收到 `$state` |
| `store.$subscribe(cb, options?)` | 订阅快照；语义不变 |
| `store.$dispose()` / `store.$disposed` | 停止 store 级订阅 |

没有 `$reset()`。需要重置时，在 setup 内缓存初始值并返回自定义 action：

```ts
const initial = { name: 'Ada', city: 'London' }

const userStore = defineStore('user', () => {
  const user = signal({ ...initial })
  function reset() {
    user({ ...initial }) // 深对象请用 snapshot(initial) 再写回
  }
  return { user, reset }
})
```

`Object.keys(store)` 返回 state / getter / action；`$state`、`$id` 等内置成员在 `Reflect.ownKeys(store)` 中可见但不可枚举，避免它们被 `{...store}` 带进页面 data。`$state`、`$id` 和 getter 的赋值会被忽略。

## 状态原语

```ts
import { computed, signal } from 'westate'
import { markRaw } from 'westate/advanced'

const count = signal(0)
count()        // 0
count(2)       // 写入

const user = signal({ name: 'Ada' })
user().name = 'Grace' // 普通对象/数组会自动 reactive()

const raw = markRaw({ huge: true })
signal(raw)() === raw // true
```

`signal()` 只对普通对象和数组自动 `reactive()`；`Date`、`Map`、`Set`、类实例原样保存。`computed()` 的结果带内部品牌，用来和零参 action 区分；不要把它标注成普通 `() => T` 或从 helper 返回 `() => T`，否则类型层会退化成 action。

## 进阶能力（可选）

主入口导出 `defineStore`、`defineConfig`、`signal`、`computed`、`batch`、`reactive`、`snapshot`。绑定句柄、底层绑定、`markRaw` / `toRaw` / `isReactive` 在 `westate/advanced`：

```ts
import {
  batch,
  bindData,
  getBinding,
  isReactive,
  markRaw,
  reactive,
  snapshot,
  toRaw,
} from 'westate/advanced'

const todoState = reactive({
  filter: 'all' as 'all' | 'active' | 'done',
  todos: [{ id: 1, title: 'write docs', done: false }],
})

todoState.todos[0]!.done = true
snapshot(todoState) // 普通 JSON 结构
```

advanced 还导出：

- `bindData(instance, sources)`：把任意读取函数绑定到带 `setData` 的对象
- `getBinding(instance)`：取回 `defineConfig()` 建立的绑定
- `flushTaskQueue()`：同步排空调度队列，供测试使用

## 最小 setData 如何工作

1. 每个绑定字段对应一个 effect；实例形态读取 store 属性，函数视图重新执行视图函数，自动收集依赖。
2. 状态变化后，effect 对字段值做一次 `snapshot`，与「页面已收到的值」比较。
3. 只有真正变化才进入待发送队列；同一 tick 的多次变化在微任务中合并。
4. 发送前递归 diff：对象按子路径发送，数组少量变化按索引发送，长度变化或大部分元素变化时整体替换。
5. 单次 payload 默认上限 512 KiB，超出自动分片；失败后下次强制全量刷新。

推荐让大页面只暴露需要的字段：实例形态可以通过拆分 store 控制范围，函数视图则可以精确选择字段。

## 订阅与副作用

```ts
const stop = counter.$subscribe(
  (value, previous) => {
    console.log('count', previous.count, '→', value.count)
  },
  {
    paths: ['count'], // 只关心部分路径；不传则订阅整棵 state
    flush: 'post',    // 合并到下一个微任务
    immediate: true,
  },
)

stop()
```

`selector` 收到解包后的 store：

```ts
counter.$subscribe(
  (count) => console.log(count),
  { selector: (store) => store.count },
)
```

异步 action、请求重试、写入缓存等副作用都适合放在 `$subscribe` 中。

## 持久化

```ts
import { persistStore } from 'westate/persist'
import { cart } from './stores/cart'

persistStore(cart, {
  key: 'shop/cart',
  paths: ['items', 'coupon'],
  debounce: 200,
  version: 2,
  migrate(saved, fromVersion) {
    if (fromVersion === 1) return { ...(saved as object), coupon: null }
    return saved
  },
})
```

默认使用 `wx.getStorageSync` / `wx.setStorageSync`；也支持自定义 `storage`、`selector`、`apply`。恢复在 `persistStore()` 调用时同步完成，请在页面注册前执行。

旧存储中已被删除或改名的 state 键会被忽略；需要保留数据时用 `migrate` 映射到当前键。开发模式下会提示被忽略的键。

## API 摘要

### 主入口

| API | 说明 |
| --- | --- |
| `defineConfig({ patchPage?, patchComponent?, devMode? })` | 包装全局 `Page` / `Component` 并应用全局配置 |
| `defineStore(id, setup)` | 创建单例 setup store |
| `signal(initial?)` / `computed(getter)` | 状态与派生值原语 |
| `batch(fn)` | 手动合并信号写入 |
| `reactive(target)` / `snapshot(value)` | 深度响应式代理 / 普通 JSON 克隆 |
| `persistStore(store, options)` | 持久化插件（`westate/persist`） |

### `westate/advanced`

| API | 说明 |
| --- | --- |
| `reactive` / `snapshot` / `toRaw` / `isReactive` / `markRaw` | 响应式对象与普通数据工具 |
| `bindData(instance, sources, opts?)` | 手动绑定任意读取函数 |
| `getBinding(instance)` | 取回 `defineConfig()` 创建的绑定 |
| `batch(fn)` | 手动合并信号写入 |
| `flushTaskQueue()` | 同步排空调度队列，供测试使用 |

完整说明见 [docs/api.md](docs/api.md)，设计原理见 [docs/internals.md](docs/internals.md)，常见用法见 [docs/recipes.md](docs/recipes.md)。

## 约定与限制

- 状态是普通数据树。请勿在 state 中存放函数、DOM 节点、类实例（必要时从 advanced 引入 `markRaw`）。
- 通过代理读写状态；持有并使用原始对象（或解构得到的原始值）不会触发更新。
- `const { count } = store` 得到的是普通值快照，不会响应式更新；请使用 `store.count`，或在函数视图中读取 `counter.count`。
- getter 应保持纯函数；不要在 getter 中写状态。
- 一个页面/组件建议只连接一个根 store；多模块通过函数视图组合，见 recipes。
- 绑定数据键是 WXML 顶层字段，不能包含 `.`、`[`、`]`，也不能是 `__proto__` / `constructor` / `prototype`。
- 实例形态在连接时读取当前的顶层 state 键；之后新增的 state 键不会自动加入绑定。函数视图的键集合同样在注册时冻结。
- 动作名不能与页面/组件已有方法或框架保留成员（生命周期、`data`、`methods`、`properties` 等）冲突。
- `defineConfig()` 会替换全局 `Page` / `Component`，是本库唯一的自动接入方式；如项目里还有其他包装器，注意调用顺序。
- `devMode` 默认关闭，只影响开发期警告；错误始终输出。

## 兼容性

- 微信基础库：支持 `Proxy` 的版本（2.x 及以上）。
- 渲染引擎：WebView、Skyline 均可；与 glass-easel 组件生命周期兼容。
- 构建：ESM + CJS；入口为 `dist/index.*`、`dist/advanced.*`、`dist/persist.*`，目标 ES2018。
- TypeScript：三个入口均提供完整 `.d.ts`。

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
