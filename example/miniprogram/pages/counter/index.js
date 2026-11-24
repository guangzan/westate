const { counterStore } = require('../../stores/counter')

// defineConfig() 后只需声明 store：count / double / canUndo / historyText
// 自动映射进 data，increment / decrement / undo / reset 自动注入。
Page({
  store: counterStore,
  data: {
    title: '计数器',
  },
  onLoad() {
    console.log('[counter] onLoad, count =', this.$store.count)
  },
  // WXML 事件会传入 event 对象，带参数的动作请用页面方法包一层。
  onIncrement() {
    this.increment(1)
  },
  onDecrement() {
    this.decrement(1)
  },
  onIncrementFive() {
    this.increment(5)
  },
  onUndo() {
    this.undo()
  },
  onReset() {
    this.reset()
  },
})
