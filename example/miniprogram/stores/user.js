const { defineStore } = require('westate')

const userStore = defineStore({
  state: () => ({
    user: {
      name: 'Ada Lovelace',
      city: 'London',
      followers: 128,
    },
  }),
  getters: {
    displayName: (state) => state.user.name,
    initials: (state) =>
      state.user.name
        .split(/\s+/)
        .map((part) => part[0] || '')
        .slice(0, 2)
        .join('')
        .toUpperCase(),
    summary: (state) => `${state.user.city} · ${state.user.followers} 关注者`,
    isPopular: (state) => state.user.followers >= 100,
  },
  actions: {
    updateName(name) {
      const text = String(name || '').trim()
      if (text) this.user.name = text
    },
    updateCity(city) {
      const text = String(city || '').trim()
      if (text) this.user.city = text
    },
    follow() {
      this.user.followers += 1
    },
    reset() {
      this.$reset()
    },
  },
})

module.exports = { userStore }
