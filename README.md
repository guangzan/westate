# westate

基于 [alien-signals](https://github.com/stackblitz/alien-signals) 的微信小程序状态管理库。

它把信号级细粒度响应式带到小程序：状态变化只在真正使用它的页面/组件上触发，并通过路径级 diff 生成最小的 `setData` 补丁。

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

## Store 表面

| 成员 | 说明 |
| --- | --- |
| `store.<stateKey>` | 读写对应信号，对象/数组返回响应式代理 |
| `store.<getter>` | 只读 getter；赋值会告警并忽略 |
| `store.<action>` | 原签名可调用，自动批处理 |
| `store.$state` | 覆盖全部 state 键的实时读写代理 |
| `store.$subscribe(cb, options?)` | 订阅快照；语义不变 |

没有 `$id`、`$patch`、`$dispose`、`$disposed`、`$reset()`。批量写入写在 action 内，action 会自动合并；清理订阅用 `$subscribe()` 返回的 stop。需要重置时，在 setup 内缓存初始值并返回自定义 action：

```ts
import { defineStore, signal, snapshot } from 'westate'

const initial = { name: 'Ada', city: 'London' }

const userStore = defineStore(() => {
  const user = signal(snapshot(initial))
  function reset() {
    user(snapshot(initial))
  }
  return { user, reset }
})
```

`Object.keys(store)` 返回 state / getter / action；`$state`、`$subscribe` 在 `Reflect.ownKeys(store)` 中可见但不可枚举，避免它们被 `{...store}` 带进页面 data。`$state`、`$subscribe` 和 getter 的赋值会被忽略。

## 状态原语

```ts
import { computed, signal } from 'westate'

const count = signal(0)
count()        // 0
count(2)       // 写入

const user = signal({ name: 'Ada' })
user().name = 'Grace' // 普通对象/数组会自动转为响应式代理
```

`signal()` 只对普通对象和数组自动转为响应式代理；`Date`、`Map`、`Set`、类实例原样保存。`computed()` 的结果带内部品牌，用来和零参 action 区分；不要把它标注成普通 `() => T` 或从 helper 返回 `() => T`，否则类型层会退化成 action。

## 低层 API（按需）

以下能力也从 `westate` 导入，常规页面接入不需要：

```ts
import { bindData, signal, snapshot } from 'westate'

const todoState = signal({
  filter: 'all' as 'all' | 'active' | 'done',
  todos: [{ id: 1, title: 'write docs', done: false }],
})

todoState().todos[0]!.done = true
snapshot(todoState()) // 普通深拷贝
```

其余导出：

- `snapshot(value)`：把响应式状态深拷贝成普通结构，供重置或外部发送
- `bindData(instance, sources)`：把任意读取函数绑定到带 `setData` 的对象；组件 `properties` 需要参与选择时使用

`defineConfig()` 建立的绑定不直接暴露 handle；绑定在 `onHide` 期间仍然生效，`setData` 失败后下一次 flush 会自动全量重发，不需要手动刷新。

## 最小 setData 如何工作

1. 每个绑定字段对应一个 effect；实例形态读取 store 属性，函数视图重新执行视图函数，自动收集依赖。
2. 状态变化后，effect 对字段值做一次 `snapshot`，与「页面已收到的值」比较。
3. 只有真正变化才进入待发送队列；同一 tick 的多次变化在微任务中合并。
4. 发送前递归 diff：对象按子路径发送，数组少量变化按索引发送，长度变化或大部分元素变化时整体替换。
5. `setData` 抛错或返回 rejected Promise 时把本次涉及的键标为未知基线，下次 flush 全量重发；体积上限由小程序运行时执行。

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

`selector` 只收到 state，不包含 action / getter：

```ts
counter.$subscribe(
  (count) => console.log(count),
  { selector: (state) => state.count },
)
```

异步 action、请求重试、写入缓存等副作用都适合放在 `$subscribe` 中。

## 持久化

在 async 启动函数中调用：

```ts
import { persistStore } from 'westate'
import { cart } from './stores/cart'

async function bootstrap() {
  return persistStore(cart, {
    key: 'shop/cart',
    paths: ['items', 'coupon'],
    debounce: 200,
    version: 2,
    migrate(saved, fromVersion) {
      if (fromVersion === 1) return { ...(saved as object), coupon: null }
      return saved
    },
  })
}
```

`persistStore()` 返回 `Promise<PersistHandle>`，恢复是异步的。默认优先使用 `wx.getStorage` / `wx.setStorage` / `wx.removeStorage`，回退到 `wx.*StorageSync`、`localStorage`，最后是内存。也支持自定义 `storage`、`selector`、`apply`；`migrate` / `apply` 可以返回 Promise，`selector` 必须同步且必须同时提供 `apply`（自动恢复只支持整棵 state 或 `paths`）。

页面允许先用默认值渲染，恢复完成后通过响应式更新。若必须首屏使用恢复后的状态，请在进入页面前 `await persistStore()`。

`handle.stop()` / `flush()` / `clear()` 都返回 Promise；`stop()` 会先停止订阅再写入最后一次状态，`clear()` 会等待在途写入完成后再删除。

持久化写入普通 JSON 结构，并额外保留 `undefined`、`NaN`、`±Infinity`、`-0` 和 `Date`（含 `Invalid Date`）；`Map`、`Set`、类实例、函数等非 JSON 安全值会被拒绝并通过 `onError` 报告。建议在小程序切后台时主动 flush：

```ts
wx.onAppHide(() => {
  void handle.flush()
})
```

如果 `storage.get` 抛错、数据损坏或恢复函数失败，自动写入会保持关闭，避免用默认值覆盖可能还能人工恢复的数据；此时 `handle.restored === false`。确认要丢弃旧数据时调用 `handle.clear()`，它会重新允许后续写入。

旧存储中已被删除或改名的 state 键会被忽略；需要保留数据时用 `migrate` 映射到当前键。开发模式下会提示被忽略的键。

使用 `paths` 时，每个路径的根键必须在当前 state 中存在；根键缺失或路径无法写回会按恢复失败处理，避免后续 flush 用 `undefined` 覆盖旧数据。`paths` 本身必须是字符串数组，空字符串会被拒绝。恢复不会为缺失的中间段创建对象或数组：`user: null` 或空数组上的旧路径无法写回，会按恢复失败处理并保留原存储值，已有对象上新增叶子字段仍然允许。

## API 摘要

| API | 说明 |
| --- | --- |
| `defineConfig({ patchPage?, patchComponent?, devMode? })` | 包装全局 `Page` / `Component` 并应用全局配置 |
| `defineStore(setup)` | 创建单例 setup store |
| `signal(initial?)` / `computed(getter)` | 状态与派生值原语 |
| `snapshot(value)` | 深拷贝为普通结构 |
| `bindData(instance, sources)` | 手动绑定任意读取函数，面向自定义宿主/测试 |
| `persistStore(store, options)` | 异步持久化插件，返回 `Promise<PersistHandle>` |

完整说明见 [docs/api.md](docs/api.md)，设计原理见 [docs/internals.md](https://github.com/guangzan/westate/blob/main/docs/internals.md)，常见用法见 [docs/recipes.md](docs/recipes.md)。

## 约定与限制

- 状态是普通数据树。请勿在 state 中存放函数、DOM 节点；`Date`、`Map`、`Set`、类实例不会被代理。
- 通过代理读写状态；持有并使用原始对象（或解构得到的原始值）不会触发更新。
- `const { count } = store` 得到的是普通值快照，不会响应式更新；请使用 `store.count`，或在函数视图中读取 `counter.count`。
- 默认持久化整棵 state 时，每次变化都会快照并深比较；状态较大时用 `paths` 或 `selector` 缩小范围，或用 `debounce` 合并写入。
- getter 应保持纯函数；不要在 getter 中写状态。
- 一个页面/组件建议只连接一个根 store；多模块通过函数视图组合，见 recipes。
- 绑定数据键是 WXML 顶层字段，不能包含 `.`、`[`、`]`，也不能是 `__proto__` / `constructor` / `prototype`。
- 实例形态在连接时读取当前的顶层 state 键；之后新增的 state 键不会自动加入绑定。函数视图的键集合同样在注册时冻结。
- 动作名不能与页面/组件已有方法或框架保留成员（生命周期、`data`、`methods`、`properties` 等）冲突。
- `defineConfig()` 会替换全局 `Page` / `Component`，是本库唯一的自动接入方式；如项目里还有其他包装器，注意调用顺序。
- `devMode` 默认关闭，只影响开发期警告；错误始终输出。

## 兼容性

- 微信基础库：支持 `Proxy` 的版本（2.x 及以上）；宿主全局对象按 `globalThis` → `global` → `self` → `window` 回退，兼容未暴露 `globalThis` 的旧基础库。
- 渲染引擎：WebView、Skyline 均可；与 glass-easel 组件生命周期兼容。
- 构建：ESM + CJS；单入口 `dist/index.*`，目标 ES2018。CJS 内联 `alien-signals`，避免微信 npm 构建解析 `exports`-only 依赖失败。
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
