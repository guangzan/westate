# 常见用法

> 页面示例默认已在 `app.ts` 调用 `defineConfig()`。本库只有这一种自动接入方式；自定义宿主或测试场景使用 advanced 的 `bindData`。

## 渐进接入已有项目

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

如果项目不使用自动接入，只想手动调用 `connectPage` / `connectComponent` 并开启开发警告：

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

## 组合多个 store

一个页面只连接一个 store 最简单，但函数视图可以自由引用任意模块：

```ts
import { cart } from '../../stores/cart'
import { user } from '../../stores/user'

Page({
  store: () => ({
    items: cart.items,
    total: cart.total,
    owner: user.displayName,             // 视图里可以读取任意 store
    summary: `${user.displayName}: ${cart.total}`,
    add: cart.add,
    remove: cart.remove,
  }),
})
```

也可以创建一个根 store，把子模块的组合逻辑放在 getter 中：

```ts
const root = defineStore({
  state: () => ({ cart: cart.$state, user: user.$state }),
  getters: {
    summary: (state) => `${state.user.name}: ${state.cart.items.length}`,
  },
})
```

注意：直接嵌套另一个 store 的 `$state` 会让两套代理共享底层对象；通常更推荐上面的函数视图组合方式。

## 异步数据

```ts
const article = defineStore({
  state: () => ({
    loading: false,
    error: '' as string,
    data: null as null | { id: number; title: string },
  }),
  actions: {
    async fetch(id: number) {
      this.loading = true
      this.error = ''
      try {
        const res = await wx.request({ url: `/api/articles/${id}` })
        this.data = res.data as { id: number; title: string }
      } catch (error) {
        this.error = String(error)
      } finally {
        this.loading = false
      }
    },
  },
})
```

`batch` 在第一个 `await` 之前结束；`await` 之后的写入各自触发更新。这通常符合预期。若希望一次异步回调中的多次写入合并，可显式：

```ts
import { batch } from 'westate/advanced'

async load() {
  this.loading = true
  const data = await request()
  batch(() => {
    this.data = data
    this.loading = false
  })
}
```

避免在 action 中直接 `this.loading = false` 之后又逐条写入大量列表；用一次 `batch` 或替换整个数组。

## 列表与筛选

```ts
const todo = defineStore({
  state: () => ({
    filter: 'all' as 'all' | 'active' | 'done',
    todos: [] as Array<{ id: string; title: string; done: boolean }>,
  }),
  getters: {
    visible: (state) =>
      state.filter === 'all'
        ? state.todos
        : state.todos.filter((todo) =>
            state.filter === 'done' ? todo.done : !todo.done,
          ),
    remaining: (state) => state.todos.filter((todo) => !todo.done).length,
  },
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

`visible` 返回 `state.todos` 本身时，绑定会收到数组代理并整棵快照；若列表很大，建议在视图里返回只含必要字段的新数组，或分页绑定。

## 大对象 / 大列表

绑定层是字段级的，不是行级的。若页面只渲染部分字段：

```ts
store: () => ({
  rows: rowsStore.rows.map((row) => ({
    id: row.id,
    title: row.title,
  })),
})
```

这会让快照更小，但每次变化都会重建新数组。另一种做法是把行拆成组件，每个组件只绑定自己的 `row.id`。函数视图拿不到组件实例，这种动态 id 场景使用 advanced 的 `bindData`：

```ts
// components/row/index.ts
import { bindData } from 'westate/advanced'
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

## 页面显示时刷新

如果页面可能被其他页面修改状态，而当前页面在后台期间没有渲染，可以在 `onShow` 强制同步一次：

```ts
import { getBinding } from 'westate/advanced'

Page({
  store: cart,
  onShow() {
    getBinding(this)?.refresh()
  },
})
```

`getBinding(instance)` 读取 `defineConfig()` 建立的绑定。通常不需要手动释放，`onUnload` / `detached` 会自动清理。

## 持久化 + 版本迁移

```ts
import { persistStore } from 'westate/persist'
import { settings } from './stores/settings'

persistStore(settings, {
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

在 `app.js` / `app.ts` 中、页面注册之前调用，确保首屏使用恢复后的状态。

## 跨页面共享与清理

store 是模块单例，页面卸载不会销毁它。若需要在退出登录时重置：

```ts
user.$reset()
```

若某个模块只在特定分包使用，且希望释放订阅：

```ts
user.$dispose()
```

`$dispose` 只停止 store 级订阅（如 `$subscribe`），不会使页面绑定失效；页面绑定由 `defineConfig()` 在 `onUnload` / `detached` 自动释放。`persistStore` 返回的句柄由调用方单独维护。

## 与 `setData` 配合的注意事项

- 不要对已映射的 data key 手动 `setData`，否则会覆盖绑定基线。需要临时 UI 状态时，使用未映射的独立 data 字段。
- 绑定发送的是路径补丁，页面 `data` 需要能容纳这些路径。`defineConfig()` 已把映射字段放进初始 data；使用 advanced `bindData` 时请确保 `instance.data` 存在对应顶层键，或首次变化会整体赋值。
- 单次载荷默认上限 512 KiB；超大列表建议分页或组件化。

## 测试

库本身提供了与 Page/Component 无关的 `bindData`，可以传入任何带 `setData` 的对象：

```ts
import { bindData, reactive } from 'westate/advanced'

const count = reactive({ value: 0 })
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

测试中可用 `flushTaskQueue()` 同步排空微任务。

## TypeScript 页面实例增强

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

`store` 是传给 `Page` / `Component` 的自定义字段，类型为 `Store | (() => view)`。官方类型若拒绝，可为单个页面做交叉类型：

```ts
Page({
  store: counter,
  data: { title: '' },
} as WechatMiniprogram.Page.Options<{ title: string }, { store: typeof counter }>)
```

或在项目内统一封装一个带类型的 `Page` 别名。
