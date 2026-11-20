/// <reference types="vitest/config" />
import vue from '@vitejs/plugin-vue'
import { defineConfig } from 'vite'

export default defineConfig({
    plugins: [vue()],
    server: {
        port: 5190,
        strictPort: true,
        // The browser only ever talks to this origin. /api goes to the example's own server (server/index.ts), which
        // holds the client secret and talks to Crystal.
        proxy: {
            '/api': 'http://localhost:5191',
        },
    },
    test: {
        include: ['tests/**/*.spec.ts'],
    },
})
