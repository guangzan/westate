const { defineStore } = require('westate')

const counterStore = defineStore({
  state: () => ({
    count: 0,
    history: [],
  }),
  getters: {
    double: (state) => state.count * 2,
    canUndo: (state) => state.history.length > 0,
    historyText: (state) =>
      state.history.length ? state.history.join(' → ') : '暂无记录',
  },
  actions: {
    increment(step = 1) {
      this.count += step
      this.history.push(this.count)
    },
    decrement(step = 1) {
      this.count -= step
      this.history.push(this.count)
    },
    undo() {
      this.history.pop()
      this.count = this.history.length
        ? this.history[this.history.length - 1]
        : 0
    },
    reset() {
      this.count = 0
      this.history = []
    },
  },
})

module.exports = { counterStore }
