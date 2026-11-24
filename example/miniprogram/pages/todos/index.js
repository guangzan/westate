const { todoStore } = require('../../stores/todos')

Page({
  // 函数视图：普通值进入 data，函数值注入为页面方法。
  // 视图不设置 $store，store 由闭包捕获。
  store: () => ({
    todos: todoStore.visible,
    filter: todoStore.filter,
    completed: todoStore.completed,
    summary: todoStore.summary,
    add: todoStore.add,
    toggle: todoStore.toggle,
    remove: todoStore.remove,
    setFilter: todoStore.setFilter,
    clearCompleted: todoStore.clearCompleted,
  }),
  data: {
    draft: '',
  },
  onInput(event) {
    this.setData({ draft: event.detail.value })
  },
  onAdd() {
    this.add(this.data.draft)
    this.setData({ draft: '' })
  },
  onFilter(event) {
    this.setFilter(event.currentTarget.dataset.filter)
  },
  onToggle(event) {
    this.toggle(event.currentTarget.dataset.id)
  },
  onRemove(event) {
    this.remove(event.currentTarget.dataset.id)
  },
  onClearCompleted() {
    this.clearCompleted()
  },
})
