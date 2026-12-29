import { fileURLToPath } from 'node:url';
import react from '@astrojs/react';
import tailwindcss from '@tailwindcss/vite';
import { defineConfig } from 'astro/config';
import { resolveDownloadUrl } from './download-url.mjs';

export default defineConfig({
    site: process.env.SITE_URL || 'http://localhost:4321',
    output: 'static',
    // It covers the homepage's step tabs.
    devToolbar: { enabled: false },
    trailingSlash: 'never',
    build: { format: 'file' },
    integrations: [
        react(),
        {
            name: 'outpost-qa-pages',
            hooks: {
                'astro:config:setup'({ command, injectRoute }) {
                    if (command === 'dev') {
                        injectRoute({
                            pattern: '/__qa/outpost',
                            entrypoint: new URL('./src/qa/outpost/index.astro', import.meta.url),
                        });
                    }
                },
            },
        },
    ],
    vite: {
        plugins: [tailwindcss()],
        define: {
            __OUTPOST_DOWNLOAD_URL__: JSON.stringify(resolveDownloadUrl()),
        },
        resolve: {
            // The logo comes from the desktop app and must use the same React instance as the site renderer.
            dedupe: ['react', 'react-dom'],
            alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) },
        },
    },
});
