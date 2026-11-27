const { computed, defineStore, signal } = require('westate')

const initialUser = {
  name: 'Ada Lovelace',
  city: 'London',
  followers: 128,
}

const userStore = defineStore(() => {
  const user = signal({ ...initialUser })
  const displayName = computed(() => user.value.name)
  const initials = computed(() =>
    user.value.name
      .split(/\s+/)
      .map((part) => part[0] || '')
      .slice(0, 2)
      .join('')
      .toUpperCase(),
  )
  const summary = computed(
    () => `${user.value.city} · ${user.value.followers} 关注者`,
  )
  const isPopular = computed(() => user.value.followers >= 100)

  function updateName(name) {
    const text = String(name || '').trim()
    if (text) user.value.name = text
  }

  function updateCity(city) {
    const text = String(city || '').trim()
    if (text) user.value.city = text
  }

  function follow() {
    user.value.followers += 1
  }

  function reset() {
    user.value = { ...initialUser }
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
