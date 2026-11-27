import {
  action,
  batch,
  bindData,
  computed,
  defineConfig,
  defineStore,
  effect,
  persistStore,
  signal,
  snapshot,
  untracked,
  type Computed,
  type DataBinding,
  type DefineConfigOptions,
  type MaybePromise,
  type PersistHandle,
  type ReadonlySignal,
  type PersistStorage,
  type SetDataInstance,
  type Signal,
  type SourceMap,
  type Store,
} from 'westate'
import * as main from 'westate'

declare function Page(options: any): void

const counter = defineStore(() => {
  const count = signal(0)
  const user = signal({ name: 'Ada' })
  const items = signal<string[]>([])
  const double = computed(() => count.value * 2)
  const label = computed(() => `${user.value.name}: ${double.value}`)
  function increment(step = 1) {
    count.value = count.value + step
    items.value.push(`step-${step}`)
  }
  function rename(name: string) {
    user.value.name = name
  }
  function read(): number {
    return count.value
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
    double: computed(() => count.value * 2),
    increment() {
      count.value = count.value + 1
    },
  }
}

const fromInterface = defineStore(interfaceSetup)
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
void countValue
void doubled
void label
void user

counter.count = 2
counter.user.name = 'Grace'
counter.user = { name: 'Linus' }
counter.increment(2)
counter.rename('Grace')
const readValue: number = counter.read()
void readValue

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

// @ts-expect-error getters are readonly
counter.double = 1
// @ts-expect-error $id was removed
counter.$id
// @ts-expect-error $patch was removed
counter.$patch({ count: 1 })
// @ts-expect-error $dispose was removed
counter.$dispose()
// @ts-expect-error $disposed was removed
void counter.$disposed
// @ts-expect-error $state only contains state keys
counter.$state.missing = 1
// @ts-expect-error $reset was removed
counter.$reset()
// @ts-expect-error setup members must be signal/computed/function
defineStore(() => ({ label: 'nope' }))
// @ts-expect-error the options form was removed
defineStore({ state: () => ({ count: 0 }) })

const configOptions: DefineConfigOptions = {
  patchPage: true,
  patchComponent: true,
  devMode: true,
}
defineConfig(configOptions)

Page({
  store: counter,
  onLoad() {
    void this.$store
  },
})

Page({
  store: () => ({
    count: counter.count,
    label: `${counter.user.name}: ${counter.double}`,
    increment: counter.increment,
  }),
})

const local = signal({ value: 0 })
local.value.value++
const plain = snapshot(local.value)
void plain.value

const state = signal<{ nested: { value: number } }>({ nested: { value: 1 } })
state.value.nested.value = 2

const readonlyDouble: ReadonlySignal<number> = computed(() => counter.count * 2)
const peeked: number = readonlyDouble.peek()
void peeked
// @ts-expect-error readonly signals have no setter
readonlyDouble.value = 3

const stopEffect = effect(() => {
  const value: number = counter.count
  void value
})
stopEffect()

const batched: number = batch(() => counter.count + 1)
void batched
const untrackedValue: number = untracked(() => counter.count)
void untrackedValue

const doubleCount = action((step: number) => {
  counter.count += step
})
const actionResult: void = doubleCount(2)
void actionResult

const instance: SetDataInstance = {
  data: {},
  setData(payload) {
    void payload
  },
}
const sources: SourceMap = {
  count: () => counter.count,
}
const manualBinding: DataBinding = bindData(instance, sources)
manualBinding.dispose()
// @ts-expect-error the binding handle only exposes dispose()
manualBinding.flush()

// @ts-expect-error getBinding is internal
void main.getBinding
// @ts-expect-error markRaw is internal
void main.markRaw
// @ts-expect-error manual refresh is not part of the public API
void main.refreshBinding

// @ts-expect-error bindData no longer accepts options
bindData(instance, sources, { onError: (error: unknown) => void error })

counter.$subscribe(
  (value) => void value,
  {
    selector: (state) => {
      // @ts-expect-error selectors only receive state, not actions
      return state.increment()
    },
  },
)

const asyncStorage: PersistStorage = {
  get: async () => null,
  set: async () => {},
  remove: async () => {},
}

const maybeSaved: MaybePromise<unknown> = Promise.resolve({ count: 1 })

export const persisted: Promise<PersistHandle> = persistStore(counter, {
  key: 'counter',
  paths: ['count'],
  version: 2,
  storage: asyncStorage,
  selector: (state) => {
    // @ts-expect-error selectors only receive state, not actions
    state.increment()
    return state.count
  },
  migrate: (saved) => {
    void maybeSaved
    return saved
  },
})
