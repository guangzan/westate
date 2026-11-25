const { computed, defineStore, signal } = require('westate')

const initialUser = {
  name: 'Ada Lovelace',
  city: 'London',
  followers: 128,
}

const userStore = defineStore('user', () => {
  const user = signal({ ...initialUser })
  const displayName = computed(() => user().name)
  const initials = computed(() =>
    user()
      .name.split(/\s+/)
      .map((part) => part[0] || '')
      .slice(0, 2)
      .join('')
      .toUpperCase(),
  )
  const summary = computed(
    () => `${user().city} · ${user().followers} 关注者`,
  )
  const isPopular = computed(() => user().followers >= 100)

  function updateName(name) {
    const text = String(name || '').trim()
    if (text) user().name = text
  }

  function updateCity(city) {
    const text = String(city || '').trim()
    if (text) user().city = text
  }

  function follow() {
    user().followers += 1
  }

  function reset() {
    user({ ...initialUser })
  }

  return {
    user,
    displayName,
    initials,
    summary,
    isPopular,
    updateName,
    updateCity,
    follow,
    reset,
  }
})

module.exports = { userStore }
