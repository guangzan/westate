<p align="center">
  <img src="https://raw.githubusercontent.com/guangzan/xinhao/main/docs/public/favicon.svg" width="72" height="72" alt="xinhao logo" />
</p>

<h1 align="center">XinHao</h1>

<p align="center">
  XinHao 是基于 <a href="https://github.com/stackblitz/alien-signals">alien-signals</a> 的微信小程序状态管理库。
</p>

<p align="center">
  <a href="https://www.npmjs.com/package/xinhao"><img alt="npm" src="https://img.shields.io/npm/v/xinhao?style=flat-square" /></a>
  <a href="https://bundlephobia.com/package/xinhao"><img alt="build size" src="https://img.shields.io/bundlephobia/minzip/xinhao?label=build%20size&style=flat-square" /></a>
  <a href="https://github.com/guangzan/xinhao/actions/workflows/ci.yml"><img alt="CI" src="https://img.shields.io/github/actions/workflow/status/guangzan/xinhao/ci.yml?branch=main&style=flat-square" /></a>
  <a href="https://www.npmjs.com/package/xinhao"><img alt="license" src="https://img.shields.io/npm/l/xinhao?style=flat-square" /></a>
  <a href="https://guangzan.github.io/xinhao/"><img alt="docs" src="https://img.shields.io/badge/docs-guangzan.github.io%2Fxinhao-07c160?style=flat-square" /></a>
</p>

<p align="center">
  <a href="https://guangzan.github.io/xinhao/quickstart">文档</a> ·
  <a href="https://github.com/guangzan/xinhao/tree/main/example">示例工程</a>
</p>

## 特性

- **细粒度响应**：对象为每个属性建立信号，数组按版本跟踪。
- **最小 `setData`**：同一 tick 的写入合并为一次调用；对象按子路径发送，小范围数组变化按索引发送，长度变化或大部分元素变化时才整体替换。
- **显式订阅**：`data` 里的每个 `selectState()` 就是一条订阅。未声明的 store 字段不产生绑定开销。
- **状态只读**：store、`$state` 和 getter 都是深层只读视图，修改一律通过 action。
- **类型推导**：`selectState()` 返回 `T`，`this.data` 与 action 签名自动推导。
- **异步持久化**：支持路径选择，带防抖、版本迁移和失败保护。

## 安装

```bash
npm install xinhao
```

## 快速开始

### 1. 配置一次

```ts
// app.ts
import { defineConfig } from 'xinhao'

defineConfig()
```

`defineConfig()` 必须在任何页面或组件注册之前调用。开发期需要告警时传入 `{ devMode: true }`。

### 2. 定义 store

```ts
// stores/counter.ts
import { computed, defineStore, signal } from 'xinhao'

export const counter = defineStore(() => {
  const count = signal(0)
  const history = signal<number[]>([])

  const double = computed(() => count.value * 2)
  const canUndo = computed(() => history.value.length > 0)

  function increment(step = 1) {
    count.value += step
    history.value.push(count.value)
  }

  return { count, history, double, canUndo, increment }
})
```

回调同步执行一次。返回对象中，`signal()` 成为 state，`computed()` 成为只读 getter，普通函数成为自动批处理的 action。store 对外暴露的是深层只读视图。

### 3. 绑定页面

```ts
// pages/counter/index.ts
import { selectState } from 'xinhao'
import { counter } from '../../stores/counter'

Page({
  data: {
    title: 'Counter',
    count: selectState(() => counter.count),
    double: selectState(() => counter.double),
  },
  increment: counter.increment,
  // WXML 事件会把 event 作为第一个参数，带参数的动作用页面方法包一层。
  onIncrement() {
    this.increment(1)
  },
})
```

```xml
<view>{{title}}：{{count}} / {{double}}</view>
<button bindtap="onIncrement">+1</button>
```

页面注册时，每个 `selectState()` 被替换为当前值的快照；`onLoad` 之后建立绑定，`onUnload` 时释放。

### 4. 绑定组件

```ts
// components/counter/index.ts
import { selectState } from 'xinhao'
import { counter } from '../../stores/counter'

Component({
  data: {
    count: selectState(() => counter.count),
  },
  methods: {
    increment: counter.increment,
  },
})
```

组件把 action 放入 `methods`。

## 持久化

```ts
import { persistStore } from 'xinhao'
import { cart } from './stores/cart'

// 恢复是异步的，放进启动流程。
async function setupPersistence() {
  const handle = await persistStore(cart, {
    key: 'shop/cart',
    paths: ['items', 'coupon'],
    debounce: 200,
    version: 2,
  })

  // 切后台时主动写入
  wx.onAppHide(() => {
    void handle.flush()
  })
}

App({
  async onLaunch() {
    await setupPersistence()
  },
})
```

默认存储优先使用 `wx.getStorage` / `wx.setStorage` 异步 API。

## 兼容性

运行环境需要原生 `Proxy`，最低基础库版本要求 **2.30.0**。

## 致谢

响应式核心来自 [stackblitz/alien-signals](https://github.com/stackblitz/alien-signals)。状态原语采用 [Preact Signals](https://preactjs.com/guide/v10/signals/#api) 的 `.value` 形状。
