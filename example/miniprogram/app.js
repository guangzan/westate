const { defineConfig } = require('westate')

// Show development warnings inside DevTools; harmless in release builds.
defineConfig({ devMode: true })
// Pages/components only need a `store` field; no wrapper or lifecycle glue.

App({
  onLaunch() {
    console.log('[westate] demo launched')
  },
})
