const { userStore } = require('../../stores/user')

Page({
  store: () => ({
    name: userStore.displayName,
    summary: userStore.summary,
    followers: userStore.user.followers,
    updateName: userStore.updateName,
    updateCity: userStore.updateCity,
    follow: userStore.follow,
    reset: userStore.reset,
  }),
  data: {
    nameDraft: '',
    cityDraft: '',
  },
  onNameInput(event) {
    this.setData({ nameDraft: event.detail.value })
  },
  onCityInput(event) {
    this.setData({ cityDraft: event.detail.value })
  },
  onSaveName() {
    this.updateName(this.data.nameDraft)
    this.setData({ nameDraft: '' })
  },
  onSaveCity() {
    this.updateCity(this.data.cityDraft)
    this.setData({ cityDraft: '' })
  },
  onFollow() {
    this.follow()
  },
  onReset() {
    this.reset()
  },
})
