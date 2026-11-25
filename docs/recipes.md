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

如果项目有自己的页面/组件包装层，不想接管全局构造器，可以只应用开发模式，再用 `westate/advanced` 的 `bindData()` 手动绑定：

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

const root = defineStore('root', () => {
  const cartState = signal(cart.$state)
  const userState = signal(user.$state)
  const summary = computed(
    () => `${userState().name}: ${cartState().items.length}`,
  )
  return { cartState, userState, summary }
})
```

`signal(other.$state)` 会共享对方的实时代理：读取会追踪原 store 的信号，写入也会落回原 store。它适合组合只读视图；如果两个 store 都需要独立修改同一份数据，优先使用上面的函数视图或把共享状态拆到第三个 store。

## 异步数据

```ts
import { computed, defineStore, signal } from 'westate'

const article = defineStore('article', () => {
  const loading = signal(false)
  const error = signal('')
  const data = signal<null | { id: number; title: string }>(null)
  const ready = computed(() => !loading() && data() !== null)

  async function fetch(id: number) {
    loading(true)
    error('')
    try {
      const res = await wx.request({ url: `/api/articles/${id}` })
      data(res.data as { id: number; title: string })
    } catch (cause) {
      error(String(cause))
    } finally {
      loading(false)
    }
  }

  return { loading, error, data, ready, fetch }
})
```

action 的自动 `batch` 在第一个 `await` 之前结束；`await` 之后的写入各自触发更新。若希望一次异步回调中的多次写入合并，显式使用 `batch`：

```ts
import { batch } from 'westate'

async function load() {
  loading(true)
  const result = await request()
  batch(() => {
    data(result)
    loading(false)
  })
}
```

## 列表与筛选

```ts
import { computed, defineStore, signal } from 'westate'

const todo = defineStore('todos', () => {
  const filter = signal<'all' | 'active' | 'done'>('all')
  const todos = signal<
    Array<{ id: string; title: string; done: boolean }>
  >([])

  const visible = computed(() => {
    if (filter() === 'active') return todos().filter((todo) => !todo.done)
    if (filter() === 'done') return todos().filter((todo) => todo.done)
    return todos()
  })
  const remaining = computed(
    () => todos().filter((todo) => !todo.done).length,
  )

  function setFilter(value: 'all' | 'active' | 'done') {
    filter(value)
  }
  function toggle(id: string) {
    const target = todos().find((todo) => todo.id === id)
    if (target) target.done = !target.done
  }
  function remove(id: string) {
    todos(todos().filter((todo) => todo.id !== id))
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

`visible` 返回 `todos()` 本身时，绑定会收到数组代理并整棵快照；若列表很大，建议在视图里返回只含必要字段的新数组，或分页绑定。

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

state 键集合定义后冻结，因此旧存储里已删除或改名的键会被 `$patch` 忽略。需要保留数据就用 `migrate` 映射到当前键，而不是依赖自动合并。

## 重置状态（替代 `$reset`）

setup 内缓存初始值，并返回自定义 action：

```ts
import { defineStore, signal, snapshot } from 'westate'

const initial = {
  name: 'Ada',
  address: { city: 'London' },
}

const user = defineStore('user', () => {
  const profile = signal(snapshot(initial))

  function reset() {
    // 深对象必须重新克隆；直接写回 initial 会复用已被代理的同一份对象
    profile(snapshot(initial))
  }

  return { profile, reset }
})
```

浅层对象可以用 `{ ...initial }`；存在嵌套对象/数组时用 `snapshot(initial)`。

## 跨页面共享与清理

store 是模块单例，页面卸载不会销毁它。若需要在退出登录时重置，调用自定义 reset action（见上）。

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
import { reactive } from 'westate'
import { bindData } from 'westate/advanced'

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

测试中可用 `flushTaskQueue()` 同步排空微任务。页面/组件测试可以像仓库自身一样伪造 `Page` / `Component` 构造器，或直接实例化 `connectPage` / `connectComponent` 的返回值。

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

`store` 是传给 `Page` / `Component` 的自定义字段。官方类型若拒绝，可为单个页面做交叉类型：

```ts
Page({
  store: counter,
  data: { title: '' },
} as WechatMiniprogram.Page.Options<{ title: string }, { store: typeof counter }>)
```

或在项目内统一封装一个带类型的 `Page` 别名。
