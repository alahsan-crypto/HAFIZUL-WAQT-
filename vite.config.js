import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  build: {
    rollupOptions: {
      output: {
        // Split big libraries out of the main bundle so pages load faster and cache better.
        // Only libraries that do not depend on React are split out; splitting React-based
        // packages into separate chunks breaks their load order.
        manualChunks(id) {
          if (id.includes('node_modules/@supabase')) return 'supabase'
          return undefined
        },
      },
    },
  },
})
