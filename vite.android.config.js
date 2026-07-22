// Vite config for the Android (Capacitor) build.
// Output goes to dist-android/ which Capacitor copies into the APK.
import { defineConfig } from 'vite'
import { resolve } from 'path'
import { fileURLToPath } from 'url'

const __dirname = fileURLToPath(new URL('.', import.meta.url))

export default defineConfig({
  root: resolve(__dirname, 'src/renderer'),
  base: './',
  build: {
    outDir:    resolve(__dirname, 'dist-android'),
    emptyOutDir: true,
    rollupOptions: {
      input: {
        // Name the chunk "index" so the output file is index.html,
        // which is what Capacitor expects as the app entry point.
        index: resolve(__dirname, 'src/renderer/android.html'),
      },
    },
  },
  server: {
    port: 5176,
    strictPort: true,
  },
  // sql.js bundles its own WASM loader — exclude from Vite's pre-bundling
  // so the locateFile callback works correctly at runtime.
  optimizeDeps: {
    exclude: ['sql.js'],
  },
})
