const { defineConfig } = require('xinhao')

// Show development warnings inside DevTools; harmless in release builds.
defineConfig({ devMode: true })

App({
  onLaunch() {
    console.log('[xinhao] demo launched')
  },
})
