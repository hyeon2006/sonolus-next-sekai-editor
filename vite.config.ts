import vue from '@vitejs/plugin-vue'
import autoprefixer from 'autoprefixer'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import tailwind from 'tailwindcss'
import { defineConfig, normalizePath } from 'vite'
import { version } from './package.json'

// https://vitejs.dev/config/
export default defineConfig({
    css: {
        postcss: {
            plugins: [tailwind(), autoprefixer()],
        },
    },
    plugins: [
        vue(),
        {
            // Vite treats extensionless requests as JS modules in development.
            // Serve the three engine binaries before its transform middleware.
            name: 'next-rush-engine',
            configureServer(server) {
                for (const name of ['EngineConfiguration', 'EngineRom', 'EngineWatchData']) {
                    const path = new URL(import.meta.resolve(`sonolus-next-rush-engine/${name}`))
                    const bytes = readFileSync(path)
                    const url = normalizePath(fileURLToPath(path)).slice(server.config.root.length)
                    server.middlewares.use((req, res, next) => {
                        if (req.url !== url) return next()
                        res.setHeader('Content-Type', 'application/octet-stream')
                        res.end(bytes)
                    })
                }
            },
        },
    ],
    optimizeDeps: { exclude: ['@untitledcharts/sonolus-next-rush-preview'] },
    define: {
        __APP_VERSION__: JSON.stringify(
            (process.env.CF_PAGES_BRANCH !== 'prod' &&
                process.env.CF_PAGES_COMMIT_SHA?.slice(0, 8)) ||
                version,
        ),
    },
})
