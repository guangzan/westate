const { selectState } = require('westate')
const { todoStore } = require('../../stores/todos')

Page({
  data: {
    draft: '',
    todos: selectState(() => todoStore.visible),
    filter: selectState(() => todoStore.filter),
    completed: selectState(() => todoStore.completed),
    summary: selectState(() => todoStore.summary),
  },
  add: todoStore.add,
  toggle: todoStore.toggle,
  remove: todoStore.remove,
  setFilter: todoStore.setFilter,
  clearCompleted: todoStore.clearCompleted,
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
