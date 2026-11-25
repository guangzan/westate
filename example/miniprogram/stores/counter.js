const { computed, defineStore, signal } = require('westate')

const counterStore = defineStore('counter', () => {
  const count = signal(0)
  const history = signal([])
  const double = computed(() => count() * 2)
  const canUndo = computed(() => history().length > 0)
  const historyText = computed(() =>
    history().length ? history().join(' → ') : '暂无记录',
  )

  function increment(step = 1) {
    count(count() + step)
    history().push(count())
  }

  function decrement(step = 1) {
    count(count() - step)
    history().push(count())
  }

  function undo() {
    const entries = history()
    entries.pop()
    count(entries.length ? entries[entries.length - 1] : 0)
  }

  function reset() {
    count(0)
    history([])
  }

  return {
    count,
    history,
    double,
    canUndo,
    historyText,
    increment,
    decrement,
    undo,
    reset,
  }
})

module.exports = { counterStore }
