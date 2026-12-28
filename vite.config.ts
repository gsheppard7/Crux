/// <reference types="vitest/config" />
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

export default defineConfig({
  plugins: [react(), tailwindcss()],
  build: {
    chunkSizeWarningLimit: 1200,
  },
  test: {
    // Planner tests run several full searches; the 5 s default is too tight on a busy or slow machine.
    testTimeout: 20000,
    // The default is nearly one worker per core. Planner and detector tests keep a core busy each, which can
    // starve timed tests and stop other workers from starting, more so when several checks share the machine.
    maxWorkers: '25%',
    environment: 'jsdom',
    setupFiles: ['./src/test/setup.ts'],
    css: false,
  },
})
