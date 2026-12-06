# westate 示例

一个原生微信小程序示例，覆盖：

- `defineStore` setup 形态 + `signal` / `computed` / actions
- `selectState` 显式声明 data 字段，action 直接引用 store 函数
- `reactive` 数组与嵌套对象
- 页面与组件共享同一 store
- 页面与组件同时订阅，最小化 `setData`

## 运行

在仓库根目录：

```bash
pnpm install
pnpm example:prepare
```

然后把 **`example/` 目录** 用微信开发者工具打开（不是仓库根目录）。`example:prepare` 会把构建产物复制到：

```
example/miniprogram/miniprogram_npm/westate/
```

这是微信开发者工具「构建 npm」的等价物，因此无需再点击构建 npm。

如果你更希望走标准 npm 流程，也可以：

```bash
cd example/miniprogram
npm install
```

然后在开发者工具中执行「工具 → 构建 npm」。

## 目录

```
miniprogram/
  app.js / app.json / app.wxss
  stores/            # 三个独立 store
  pages/counter/     # 计数器：selectState + 直接 action
  pages/todos/       # 待办：数组、计算属性、事件参数
  pages/profile/     # 个人资料：页面 + 组件共享 store
  components/user-card/
```

## 注意

WXML 事件处理函数总会收到 `event` 对象。带参数的动作不要直接 `bindtap="actionName"`，请用页面方法包一层：

```js
onIncrement() {
  this.increment(1)
}
```

示例中的计数器、待办都遵循此约定。

`data` 中的 `selectState()` 字段是只读快照；修改状态请调用 action。

`stores/user.js` 里演示了自定义 reset 的写法：在 setup 中缓存初始值，由 action 写回新对象。
