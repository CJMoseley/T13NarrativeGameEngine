import { defineConfig, normalizePath } from 'vite';
import { viteStaticCopy } from 'vite-plugin-static-copy';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const engineRoot = path.resolve(__dirname, '../..');
const canonicalT13neDir = normalizePath(path.resolve(engineRoot, 'src/t13ne'));
const t13neDataDir = path.resolve(engineRoot, 'src/t13ne/data');

const MIME_BY_EXT = {
    '.json': 'application/json; charset=utf-8',
    '.js': 'application/javascript; charset=utf-8',
    '.txt': 'text/plain; charset=utf-8',
    '.wasm': 'application/wasm',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.webp': 'image/webp',
    '.svg': 'image/svg+xml',
    '.glb': 'model/gltf-binary',
    '.gltf': 'model/gltf+json',
    '.mp3': 'audio/mpeg',
    '.ogg': 'audio/ogg',
    '.wav': 'audio/wav'
};

function serveT13DevAssets() {
    const mounts = [
        ['/plugins/t13ne/data/', t13neDataDir],
        ['/media/', path.resolve(engineRoot, 'public/media')],
        ['/data/', path.resolve(engineRoot, 'public/data')],
        ['/ammo/', path.resolve(engineRoot, 'public/ammo')]
    ];
    return {
        name: 'serve-t13-dev-assets',
        configureServer(server) {
            server.middlewares.use((req, res, next) => {
                const rawPath = (req.url || '').split('?')[0];
                const mount = mounts.find(([prefix]) => rawPath.startsWith(prefix));
                if (!mount) return next();
                const [prefix, baseDir] = mount;
                const rel = decodeURIComponent(rawPath.slice(prefix.length));
                const resolved = path.resolve(baseDir, rel);
                if (!resolved.startsWith(baseDir + path.sep) && resolved !== baseDir) {
                    res.statusCode = 403;
                    res.end('Forbidden');
                    return;
                }
                if (!fs.existsSync(resolved) || fs.statSync(resolved).isDirectory()) {
                    res.statusCode = 404;
                    res.end('Not Found');
                    return;
                }
                const ext = path.extname(resolved).toLowerCase();
                res.setHeader('Content-Type', MIME_BY_EXT[ext] || 'application/octet-stream');
                fs.createReadStream(resolved).pipe(res);
            });
        }
    };
}

const mediaManifestPath = path.resolve(engineRoot, 'public/media/media_manifest.json');
const copyTargets = [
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
    },
    {
        src: normalizePath(t13neDataDir),
        dest: 'plugins/t13ne'
    },
    {
        src: normalizePath(path.resolve(__dirname, 'data/*.json')),
        dest: 'data/wormhole-racers'
    }
];
if (fs.existsSync(mediaManifestPath)) {
    copyTargets.push({
        src: normalizePath(mediaManifestPath),
        dest: 'media'
    });
}

export default defineConfig({
    root: __dirname,
    base: './',
    publicDir: false,
    define: {
        'import.meta.env.VITE_CLIENT_MODE': JSON.stringify('player')
    },
    plugins: [
        serveT13DevAssets(),
        viteStaticCopy({
            targets: copyTargets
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
        emptyOutDir: true,
        rollupOptions: {
            input: {
                main: path.resolve(__dirname, 'index.html'),
                sandbox: path.resolve(__dirname, 'sandbox.html')
            }
        }
    }
});
