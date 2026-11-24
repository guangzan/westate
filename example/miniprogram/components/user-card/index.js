const { userStore } = require('../../stores/user')

Component({
  store: () => ({
    name: userStore.displayName,
    initials: userStore.initials,
    summary: userStore.summary,
    followers: userStore.user.followers,
    follow: userStore.follow,
  }),
  properties: {
    compact: {
      type: Boolean,
      value: false,
    },
  },
  data: {
    label: '关注',
  },
  lifetimes: {
    attached() {
      console.log('[user-card] attached for', this.data.name)
    },
    detached() {
      console.log('[user-card] detached')
    },
  },
  methods: {
    onFollow() {
      this.follow()
      wx.showToast({ title: '已关注', icon: 'none' })
    },
  },
})
