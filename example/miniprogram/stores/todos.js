const { computed, defineStore, signal } = require('westate')

let nextId = 4

const todoStore = defineStore(() => {
  const filter = signal('all')
  const todos = signal([
    { id: '1', title: '阅读 alien-signals 源码', done: true },
    { id: '2', title: '接入 westate', done: false },
    { id: '3', title: '把示例跑起来', done: false },
  ])

  const visible = computed(() => {
    if (filter.value === 'active') {
      return todos.value.filter((todo) => !todo.done)
    }
    if (filter.value === 'done') {
      return todos.value.filter((todo) => todo.done)
    }
    return todos.value
  })
  const remaining = computed(
    () => todos.value.filter((todo) => !todo.done).length,
  )
  const completed = computed(
    () => todos.value.filter((todo) => todo.done).length,
  )
  const summary = computed(
    () =>
      `${todos.value.filter((todo) => !todo.done).length} 项待办 / 共 ${todos.value.length} 项`,
  )

  function add(title) {
    const text = String(title || '').trim()
    if (!text) return
    todos.value.push({ id: String(nextId++), title: text, done: false })
  }

  function toggle(id) {
    const todo = todos.value.find((item) => item.id === id)
    if (todo) todo.done = !todo.done
  }

  function remove(id) {
    todos.value = todos.value.filter((item) => item.id !== id)
  }

  function setFilter(value) {
    filter.value = value
  }

  function clearCompleted() {
    todos.value = todos.value.filter((item) => !item.done)
  }

  return {
    filter,
    todos,
    visible,
    remaining,
    completed,
    summary,
    add,
    toggle,
    remove,
    setFilter,
    clearCompleted,
  }
})

module.exports = { todoStore }
