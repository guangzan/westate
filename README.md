# westate

基于 [alien-signals](https://github.com/stackblitz/alien-signals) 的微信小程序状态管理库。按属性订阅，最小 `setData`，显式声明字段。

**完整文档：https://guangzan.github.io/westate/**

## 特性

- **细粒度响应式**：对象为每个属性建立信号，数组按版本跟踪。修改 `user.name` 不会触发只读取 `count` 的字段。
- **最小 `setData`**：同一 tick 的写入合并为一次调用。对象按子路径发送，小范围数组变化按索引发送。
- **显式字段订阅**：`data` 中的 `selectState()` 就是订阅清单。未声明的 store 字段不产生绑定开销。
- **官方类型推导**：`selectState()` 返回 `T`，`this.data` 与 action 签名由 `miniprogram-api-typings` 自动推导。
- **自包含产物**：无框架依赖，ESM 与 CJS 都内联 alien-signals，可 tree-shake。

## 安装

```bash
npm install westate
# 或
pnpm add westate
```

安装后在小程序开发者工具中执行「工具 → 构建 npm」。运行环境需要原生 `Proxy`，编译目标为 ES2018。

## 快速开始

### 1. 配置一次

```ts
// app.ts
import { defineConfig } from 'westate'

defineConfig()
```

在任何页面或组件注册之前调用。

### 2. 定义 store

```ts
// stores/counter.ts
import { computed, defineStore, signal } from 'westate'

export const counter = defineStore(() => {
  const count = signal(0)
  const double = computed(() => count.value * 2)

  function increment() {
    count.value += 1
  }

  return { count, double, increment }
})
```

`signal()` 成为 state，`computed()` 成为只读 getter，普通函数成为自动批处理的 action。store 对外的 state 是深层只读视图，修改一律通过 action。

### 3. 绑定页面

```ts
// pages/counter/index.ts
import { selectState } from 'westate'
import { counter } from '../../stores/counter'

Page({
  data: {
    count: selectState(() => counter.count),
    double: selectState(() => counter.double),
  },
  increment: counter.increment,
})
```

```xml
<view>{{count}} / {{double}}</view>
<button bindtap="increment">+1</button>
```

`selectState()` 只能放在 `data` 顶层，字段集合在注册时冻结。组件把 action 放在 `methods`，页面放在 options 顶层。WXML 事件会把 `event` 作为第一个参数，需要具体参数时用页面方法包一层。

## 文档

| 内容 | 链接 |
| --- | --- |
| 安装与接入规则 | https://guangzan.github.io/westate/installation |
| 快速开始 | https://guangzan.github.io/westate/quickstart |
| 核心概念 | https://guangzan.github.io/westate/concepts/store |
| API 参考 | https://guangzan.github.io/westate/api |
| 指南 | https://guangzan.github.io/westate/guides/lists |
| 设计与限制 | https://guangzan.github.io/westate/design/architecture |

## 开发

```bash
pnpm install
pnpm typecheck
pnpm test
pnpm test:coverage
pnpm build
pnpm size
```

示例工程位于 `example/`。先运行 `pnpm example:prepare`，再用微信开发者工具打开 `example/` 目录。

## 致谢

响应式核心来自 [stackblitz/alien-signals](https://github.com/stackblitz/alien-signals)。

## License

[MIT](LICENSE)
