import { defineConfig, normalizePath } from 'vite';
import { viteStaticCopy } from 'vite-plugin-static-copy';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const engineRoot = path.resolve(__dirname, '../..');
const canonicalT13neDir = normalizePath(path.resolve(engineRoot, 'src/t13ne'));

export default defineConfig({
    root: __dirname,
    base: './',
    publicDir: false,
    define: {
        'import.meta.env.VITE_CLIENT_MODE': JSON.stringify('player')
    },
    plugins: [
        viteStaticCopy({
            targets: [
                {
                    src: normalizePath(path.resolve(__dirname, 'game.manifest.json')),
                    dest: '.'
                },
                {
                    src: normalizePath(path.resolve(__dirname, 'manifest.json')),
                    dest: '.'
                },
                {
                    src: normalizePath(path.resolve(engineRoot, 'src/t13ne/data/*.json')),
                    dest: 'data'
                }
            ]
        })
    ],
    resolve: {
        alias: [
            { find: /^\/src\/t13ne(\/.*)?$/, replacement: `${canonicalT13neDir}$1` },
            { find: 'three', replacement: path.resolve(engineRoot, 'node_modules/three') },
            { find: '@', replacement: engineRoot },
            { find: '@plugins', replacement: path.resolve(engineRoot, 'plugins') }
        ]
    },
    server: {
        fs: {
            allow: ['../..']
        }
    },
    build: {
        outDir: path.resolve(engineRoot, 'dist-games/wormhole-racers'),
        emptyOutDir: true
    }
});
