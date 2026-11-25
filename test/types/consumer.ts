import {
  batch,
  computed,
  defineConfig,
  defineStore,
  reactive,
  signal,
  snapshot,
  type BindOptions,
  type Computed,
  type DefineConfigOptions,
  type Signal,
  type Store,
} from 'westate'
import {
  bindData,
  flushTaskQueue,
  getBinding,
  isReactive,
  markRaw,
  toRaw,
  type DataBinding,
  type Reactive,
  type SetDataInstance,
} from 'westate/advanced'
import { persistStore, type PersistHandle } from 'westate/persist'

declare function Page(options: any): void

const counter = defineStore('counter', () => {
  const count = signal(0)
  const user = signal({ name: 'Ada' })
  const items = signal<string[]>([])
  const double = computed(() => count() * 2)
  const label = computed(() => `${user().name}: ${double()}`)
  function increment(step = 1) {
    count(count() + step)
    items().push(`step-${step}`)
  }
  function rename(name: string) {
    user().name = name
  }
  function read(): number {
    return count()
  }
  return {
    count,
    user,
    items,
    double,
    label,
    increment,
    rename,
    read,
  }
})

type CounterSetup = {
  count: Signal<number>
  user: Signal<{ name: string }>
  items: Signal<string[]>
  double: Computed<number>
  label: Computed<string>
  increment: (step?: number) => void
  rename: (name: string) => void
  read: () => number
}

const typed: Store<CounterSetup> = counter
void typed

// Setup functions may return an interface-typed object.
interface InterfaceSetup {
  count: Signal<number>
  double: Computed<number>
  increment(): void
}

const interfaceSetup = (): InterfaceSetup => {
  const count = signal(0)
  return {
    count,
    double: computed(() => count() * 2),
    increment() {
      count(count() + 1)
    },
  }
}

const fromInterface = defineStore('interface', interfaceSetup)
const interfaceDouble: number = fromInterface.double
void interfaceDouble

const typedState: {
  count: number
  user: { name: string }
  items: string[]
} = counter.$state
void typedState

const countValue: number = counter.count
const doubled: number = counter.double
const label: string = counter.label
const user: { name: string } = counter.user
const id: string = counter.$id
void countValue
void doubled
void label
void user
void id

counter.count = 2
counter.user.name = 'Grace'
counter.user = { name: 'Linus' }
counter.increment(2)
counter.rename('Grace')
const readValue: number = counter.read()
void readValue

counter.$patch({ count: 3 })
counter.$patch((state) => {
  state.count = 4
  state.user.name = 'Grace'
  state.items.push('x')
})

const stop = counter.$subscribe((value, previous) => {
  const next: number = value.count
  void previous
  void next
})
stop()

const selectedStop = counter.$subscribe(
  (value: number) => void value,
  {
    selector: (store) => {
      const value: number = store.count
      return value
    },
  },
)
selectedStop()

counter.$dispose()
const disposed: boolean = counter.$disposed
void disposed

// @ts-expect-error getters are readonly
counter.double = 1
// @ts-expect-error $id is readonly
counter.$id = 'other'
// @ts-expect-error $state only contains state keys
counter.$state.missing = 1
// @ts-expect-error $patch only accepts state keys
counter.$patch({ missing: 1 })
// @ts-expect-error $reset was removed
counter.$reset()
// @ts-expect-error setup members must be signal/computed/function
defineStore('invalid', () => ({ label: 'nope' }))
// @ts-expect-error the options form was removed
defineStore('invalid', { state: () => ({ count: 0 }) })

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

const local = reactive({ value: 0 })
local.value++
const plain = snapshot(local)
void plain.value
void isReactive(local)
void toRaw(local)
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
bindData(instance, { count: () => counter.count })

export const persisted: PersistHandle = persistStore(counter, {
  key: 'counter',
  paths: ['count'],
  version: 2,
  selector: (store) => store.count,
  migrate: (saved) => saved,
})
