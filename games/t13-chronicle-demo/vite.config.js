import { defineConfig } from 'vite';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const engineRoot = path.resolve(__dirname, '../..');

export default defineConfig({
    base: './',
    root: __dirname,
    resolve: {
        alias: {
            '@plugins/physx/physx-js-webidl.mjs': path.resolve(engineRoot, 'node_modules/physx-js-webidl/physx-js-webidl.mjs'),
            '@plugins': path.resolve(engineRoot, 'public/plugins'),
            '/src/t13ne': path.resolve(engineRoot, 'src/t13ne')
        }
    },
    build: {
        outDir: path.resolve(engineRoot, 'dist-games/chronicle-demo'),
        emptyOutDir: true
    }
});
