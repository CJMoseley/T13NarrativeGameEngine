import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { indexAudioDirectory } from '../src/t13ne/modules/workbench/AssetCatalogIndexers.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const projectRoot = path.resolve(__dirname, '..');

function readArg(flag, fallback) {
    const idx = process.argv.indexOf(flag);
    return idx >= 0 && process.argv[idx + 1] ? process.argv[idx + 1] : fallback;
}

const rootDir = path.resolve(projectRoot, readArg('--root', 'public/media/audio'));
const outFile = path.resolve(projectRoot, readArg('--out', 'public/data/manifests/audio-catalog.v1.json'));
const fullHash = process.argv.includes('--full-hash');

let existingManifest = null;
const legacyManifestPath = path.join(rootDir, 'audio_assets_manifest.json');
if (!process.argv.includes('--no-preserve-analysis') && fs.existsSync(legacyManifestPath)) {
    try {
        existingManifest = JSON.parse(fs.readFileSync(legacyManifestPath, 'utf8'));
    } catch {
        existingManifest = null;
    }
}

const catalog = indexAudioDirectory(rootDir, {
    fullHash,
    existingManifest,
    webPrefix: '/media/audio',
    rootRelativePath: 'public/media/audio'
});

fs.mkdirSync(path.dirname(outFile), { recursive: true });
fs.writeFileSync(outFile, JSON.stringify(catalog, null, 2));

console.log(
    `[index:audio] Indexed ${catalog.summary.totalFiles} audio file(s) ` +
    `(${(catalog.summary.totalBytes / 1048576).toFixed(2)} MB), ` +
    `${catalog.summary.duplicateGroups} duplicate group(s), ` +
    `${catalog.summary.attributedCount} attributed / ${catalog.summary.unverifiedCount} unverified -> ${outFile}`
);
