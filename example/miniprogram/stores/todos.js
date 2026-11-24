const { defineStore } = require('westate')

let nextId = 4

const todoStore = defineStore({
  state: () => ({
    filter: 'all',
    todos: [
      { id: '1', title: '阅读 alien-signals 源码', done: true },
      { id: '2', title: '接入 westate', done: false },
      { id: '3', title: '把示例跑起来', done: false },
    ],
  }),
  getters: {
    visible: (state) => {
      if (state.filter === 'active') {
        return state.todos.filter((todo) => !todo.done)
      }
      if (state.filter === 'done') {
        return state.todos.filter((todo) => todo.done)
      }
      return state.todos
    },
    remaining: (state) => state.todos.filter((todo) => !todo.done).length,
    completed: (state) => state.todos.filter((todo) => todo.done).length,
    summary: (state) =>
      `${state.todos.filter((todo) => !todo.done).length} 项待办 / 共 ${state.todos.length} 项`,
  },
  actions: {
    add(title) {
      const text = String(title || '').trim()
      if (!text) return
      this.todos.push({ id: String(nextId++), title: text, done: false })
    },
    toggle(id) {
      const todo = this.todos.find((item) => item.id === id)
      if (todo) todo.done = !todo.done
    },
    remove(id) {
      this.todos = this.todos.filter((item) => item.id !== id)
    },
    setFilter(filter) {
      this.filter = filter
    },
    clearCompleted() {
      this.todos = this.todos.filter((item) => !item.done)
    },
  },
})

module.exports = { todoStore }
