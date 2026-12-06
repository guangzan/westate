/// <reference types="miniprogram-api-typings" />
import { computed, defineStore, selectState, signal } from 'westate'

/**
 * Verifies the `selectState` contract against the official mini-program
 * typings. This file is compiled by `pnpm typecheck`; if the globals are
 * missing the triple-slash reference makes the failure explicit.
 */

type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends
  (<T>() => T extends B ? 1 : 2)
    ? true
    : false

const counter = defineStore(() => {
  const count = signal(0)
  const user = signal({ name: 'Ada' })
  const double = computed(() => count.value * 2)
  function increment(step = 1) {
    count.value += step
  }
  function rename(name: string) {
    user.value.name = name
  }
  return { count, user, double, increment, rename }
})

const selected: number = selectState(() => counter.count)
const selectedExact: Equal<typeof selected, number> = true
void selected
void selectedExact

Page({
  data: {
    title: 'Counter',
    count: selectState(() => counter.count),
    user: selectState(() => counter.user),
    double: selectState(() => counter.double),
  },
  increment: counter.increment,
  rename: counter.rename,
  onLoad(query) {
    const count: number = this.data.count
    const user: { name: string } = this.data.user
    const double: number = this.data.double
    const title: string = this.data.title

    const countExact: Equal<typeof this.data.count, number> = true
    const userExact: Equal<
      typeof this.data.user,
      { readonly name: string }
    > = true
    const incrementExact: Equal<
      typeof this.increment,
      (step?: number) => void
    > = true
    const renameExact: Equal<typeof this.rename, (name: string) => void> = true

    this.increment(2)
    this.rename('Grace')

    // Data selected through selectState is a readonly snapshot at runtime.
    // The value-level helper cannot mark the property readonly, so this
    // compiles but only edits page data; the next flush overwrites it.
    this.data.count = 99

    // @ts-expect-error actions are not data fields
    this.data.increment
    // @ts-expect-error unknown data keys are rejected
    this.data.missing
    // @ts-expect-error action parameter types stay exact
    this.increment('x')
    // @ts-expect-error action parameter types stay exact
    this.rename(1)

    void query
    void count
    void user
    void double
    void title
    void countExact
    void userExact
    void incrementExact
    void renameExact
  },
})

Component({
  properties: { id: String },
  data: {
    label: 'Card',
    count: selectState(() => counter.count),
    double: selectState(() => counter.double),
  },
  methods: {
    increment: counter.increment,
    onTap() {
      const count: number = this.data.count
      const label: string = this.data.label
      const incrementExact: Equal<
        typeof this.increment,
        (step?: number) => void
      > = true
      this.increment()
      // @ts-expect-error actions are not data fields
      this.data.increment
      // @ts-expect-error unknown data keys are rejected
      this.data.missing
      void count
      void label
      void incrementExact
    },
  },
  lifetimes: {
    attached() {
      const count: number = this.data.count
      void count
    },
  },
})
