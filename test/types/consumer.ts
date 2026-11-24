import {
  defineConfig,
  defineStore,
  type BindOptions,
  type DefineConfigOptions,
} from 'westate'
import {
  batch,
  bindData,
  flushTaskQueue,
  getBinding,
  isReactive,
  markRaw,
  reactive,
  snapshot,
  toRaw,
  type DataBinding,
  type Reactive,
  type SetDataInstance,
} from 'westate/advanced'
import { persistStore, type PersistHandle } from 'westate/persist'

declare function Page(options: any): void

const counter = defineStore({
  state: () => ({
    count: 0,
    user: { name: 'Ada' },
    items: [] as string[],
  }),
  getters: {
    double: (state) => state.count * 2,
    label(): string {
      return `${this.user.name}: ${this.double}`
    },
  },
  actions: {
    increment(step = 1) {
      this.count += step
      this.items.push(`step-${step}`)
    },
    rename(name: string) {
      this.user.name = name
    },
  },
})

const typedState: {
  count: number
  user: { name: string }
  items: string[]
} = counter.$state
void typedState

const doubled: number = counter.double
const label: string = counter.label
void doubled
void label
counter.increment(2)
counter.rename('Grace')
counter.$patch({ count: 3 })
counter.$patch((state) => {
  state.count = 4
})
const stop = counter.$subscribe((value, previous) => {
  const next: number = value.count
  const prev: number = previous.count
  void next
  void prev
})
stop()
counter.$reset()

const configOptions: DefineConfigOptions = {
  patchPage: true,
  patchComponent: true,
  devMode: true,
}
defineConfig(configOptions)

const bindOptions: BindOptions = {
  scheduler: 'microtask',
  maxPayloadBytes: 512 * 1024,
  onError: (error) => void error,
}

Page({
  store: counter,
  binding: bindOptions,
  onLoad() {
    void this.$store
  },
  onShow() {
    const binding: DataBinding | undefined = getBinding(this)
    binding?.refresh()
  },
})

Page({
  store: () => ({
    count: counter.count,
    label: `${counter.user.name}: ${counter.double}`,
    increment: counter.increment,
  }),
  onShow() {
    getBinding(this)?.refresh()
  },
})

const count = reactive({ value: 0 })
count.value++
const plain = snapshot(count)
void plain.value
void isReactive(count)
void toRaw(count)
void markRaw({ huge: true })

const state: Reactive<{ nested: { value: number } }> = reactive({
  nested: { value: 1 },
})
batch(() => {
  state.nested.value = 2
})
flushTaskQueue()

const instance: SetDataInstance = {
  data: {},
  setData(payload) {
    void payload
  },
}
bindData(instance, { count: () => count.value })

export const persisted: PersistHandle = persistStore(counter, {
  key: 'counter',
  paths: ['count'],
  version: 2,
  migrate: (saved) => saved,
})
