const { selectState } = require('westate')
const { userStore } = require('../../stores/user')

Page({
  data: {
    nameDraft: '',
    cityDraft: '',
    name: selectState(() => userStore.displayName),
    summary: selectState(() => userStore.summary),
    followers: selectState(() => userStore.user.followers),
  },
  updateName: userStore.updateName,
  updateCity: userStore.updateCity,
  follow: userStore.follow,
  reset: userStore.reset,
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
