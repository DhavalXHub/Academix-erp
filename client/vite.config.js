import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'path';
import { fileURLToPath } from 'url';
var __dirname = path.dirname(fileURLToPath(import.meta.url));
// Dev-only: where /api, /uploads and /socket.io are proxied (defaults to the API on :5000).
var apiTarget = process.env.VITE_API_PROXY || 'http://localhost:5000';
// https://vitejs.dev/config/
export default defineConfig({
    base: '/',
    plugins: [react()],
    build: {
        outDir: 'dist',
        emptyOutDir: true,
        sourcemap: false,
    },
    resolve: {
        alias: {
            '@': path.resolve(__dirname, './src'),
        },
    },
    server: {
        port: 5173,
        proxy: {
            '/api': {
                target: apiTarget,
                changeOrigin: true,
            },
            '/uploads': {
                target: apiTarget,
                changeOrigin: true,
            },
            '/socket.io': {
                target: apiTarget,
                ws: true,
            }
        }
    }
});
