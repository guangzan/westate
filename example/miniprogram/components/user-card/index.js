const { selectState } = require('westate')
const { userStore } = require('../../stores/user')

Component({
  properties: {
    compact: {
      type: Boolean,
      value: false,
    },
  },
  data: {
    label: '关注',
    name: selectState(() => userStore.displayName),
    initials: selectState(() => userStore.initials),
    summary: selectState(() => userStore.summary),
    followers: selectState(() => userStore.user.followers),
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
    follow: userStore.follow,
    onFollow() {
      this.follow()
      wx.showToast({ title: '已关注', icon: 'none' })
    },
  },
})
