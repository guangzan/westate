const { selectState } = require('westate')
const { counterStore } = require('../../stores/counter')

// data 中显式声明要订阅的字段；action 直接引用 store 上的函数。
Page({
  data: {
    title: '计数器',
    count: selectState(() => counterStore.count),
    double: selectState(() => counterStore.double),
    canUndo: selectState(() => counterStore.canUndo),
    historyText: selectState(() => counterStore.historyText),
  },
  increment: counterStore.increment,
  decrement: counterStore.decrement,
  undo: counterStore.undo,
  reset: counterStore.reset,
  onLoad() {
    console.log('[counter] onLoad, count =', this.data.count)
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
