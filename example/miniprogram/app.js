const { defineConfig } = require('westate')

// Show development warnings inside DevTools; harmless in release builds.
defineConfig({ devMode: true })

App({
  onLaunch() {
    console.log('[westate] demo launched')
  },
})
