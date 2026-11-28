import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { indexModelsDirectory } from '../src/t13ne/modules/workbench/AssetCatalogIndexers.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const projectRoot = path.resolve(__dirname, '..');

function readArg(flag, fallback) {
    const idx = process.argv.indexOf(flag);
    return idx >= 0 && process.argv[idx + 1] ? process.argv[idx + 1] : fallback;
}

const rootDir = path.resolve(projectRoot, readArg('--root', 'public/data/models'));
const outFile = path.resolve(projectRoot, readArg('--out', 'public/data/manifests/model-catalog.v1.json'));
const fullHash = process.argv.includes('--full-hash');

const catalog = indexModelsDirectory(rootDir, {
    fullHash,
    webPrefix: '/data/models',
    rootRelativePath: 'public/data/models'
});

fs.mkdirSync(path.dirname(outFile), { recursive: true });
fs.writeFileSync(outFile, JSON.stringify(catalog, null, 2));

console.log(
    `[index:models] Indexed ${catalog.summary.totalModels} model(s) ` +
    `(${(catalog.summary.totalBytes / 1048576).toFixed(2)} MB), ` +
    `${catalog.summary.duplicateGroups} duplicate group(s), ` +
    `${catalog.summary.attributedCount} attributed / ${catalog.summary.unverifiedCount} unverified -> ${outFile}`
);
