import { defineConfig } from 'vite'

export default defineConfig({
  build: {
    target: ['es2020', 'safari15'],
    rollupOptions: {
      output: { manualChunks: { three: ['three'] } }
    }
  },
  worker: { format: 'es' }
})
