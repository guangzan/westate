const { computed, defineStore, signal } = require('westate')

const counterStore = defineStore(() => {
  const count = signal(0)
  const history = signal([])
  const double = computed(() => count.value * 2)
  const canUndo = computed(() => history.value.length > 0)
  const historyText = computed(() =>
    history.value.length ? history.value.join(' → ') : '暂无记录',
  )

  function increment(step = 1) {
    count.value = count.value + step
    history.value.push(count.value)
  }

  function decrement(step = 1) {
    count.value = count.value - step
    history.value.push(count.value)
  }

  function undo() {
    const entries = history.value
    entries.pop()
    count.value = entries.length ? entries[entries.length - 1] : 0
  }

  function reset() {
    count.value = 0
    history.value = []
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
