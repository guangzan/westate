import {
  action,
  batch,
  bindData,
  computed,
  defineConfig,
  defineStore,
  effect,
  persistStore,
  selectState,
  signal,
  snapshot,
  untracked,
  type Computed,
  type DataBinding,
  type DefineConfigOptions,
  type MaybePromise,
  type PersistHandle,
  type PersistOptions,
  type PersistPath,
  type ReadonlySignal,
  type PersistStorage,
  type SetDataInstance,
  type Signal,
  type SourceMap,
  type Store,
} from 'xinhao'
import * as main from 'xinhao'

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
  readonly count: number
  readonly user: { readonly name: string }
  readonly items: readonly string[]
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

// @ts-expect-error state is read-only from outside actions
counter.count = 2
// @ts-expect-error nested state is read-only
counter.user.name = 'Grace'
// @ts-expect-error state is read-only
counter.user = { name: 'Linus' }
// @ts-expect-error $state is read-only
counter.$state.count = 1
// @ts-expect-error arrays in state are readonly
counter.items.push('x')
counter.increment(2)
counter.rename('Grace')
const readValue: number = counter.read()
void readValue

// @ts-expect-error getters are readonly
counter.double = 1
// @ts-expect-error $id is not part of the store surface
counter.$id
// @ts-expect-error $patch is not part of the store surface
counter.$patch({ count: 1 })
// @ts-expect-error $dispose is not part of the store surface
counter.$dispose()
// @ts-expect-error $disposed is not part of the store surface
void counter.$disposed
// @ts-expect-error $state only contains state keys
counter.$state.missing = 1
// @ts-expect-error $subscribe is not part of the store surface
counter.$subscribe(() => {})
// @ts-expect-error $reset is not part of the store surface
counter.$reset()
// @ts-expect-error setup members must be signal/computed/function
defineStore(() => ({ label: 'nope' }))
// @ts-expect-error defineStore only accepts the setup form
defineStore({ state: () => ({ count: 0 }) })

const configOptions: DefineConfigOptions = {
  patchPage: true,
  patchComponent: true,
  devMode: true,
}
defineConfig(configOptions)

Page({
  data: {
    count: selectState(() => counter.count),
    label: selectState(() => counter.label),
  },
  increment: counter.increment,
  onLoad() {
    this.increment()
  },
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

const localCount = signal(0)
const doubleCount = action((step: number) => {
  localCount.value += step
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

type CounterPaths = NonNullable<PersistOptions<typeof counter>['paths']>
const goodPaths: CounterPaths = [
  'count',
  'user.name',
  'items[0]',
  'items[0].value',
]
void goodPaths
type ExportedPath = PersistPath<typeof counter>
const exportedPath: ExportedPath = 'count'
void exportedPath
// @ts-expect-error the root key must exist in state
const badPaths: CounterPaths = ['missing']
void badPaths
