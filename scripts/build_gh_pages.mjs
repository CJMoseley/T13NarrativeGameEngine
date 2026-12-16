import { execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');
const distBuildDir = path.join(rootDir, 'dist-build');

function run(cmd) {
    console.log(`\n> ${cmd}`);
    execSync(cmd, { cwd: rootDir, stdio: 'inherit' });
}

function copyDir(srcRel, destRel) {
    const src = path.join(rootDir, srcRel);
    const dest = path.join(rootDir, destRel);
    if (!fs.existsSync(src)) {
        console.warn(`Warning: source directory not found, skipping: ${srcRel}`);
        return;
    }
    fs.rmSync(dest, { recursive: true, force: true });
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.cpSync(src, dest, { recursive: true });
    console.log(`Copied ${srcRel} -> ${destRel}`);
}

// 1. Build root hub/engine first (vite.config.js has emptyOutDir: true on dist-build)
run('npm run build');

// 2. Build sub-apps
run('npm run build:wormhole-racers');
run('npm run build:chronicle-demo');
run('npm run companion:build:player');
run('npm run companion:build:referee');

// 3. Assemble into dist-build/
if (!fs.existsSync(distBuildDir)) {
    fs.mkdirSync(distBuildDir, { recursive: true });
}

copyDir('dist-games/wormhole-racers', 'dist-build/wormhole-racers');
copyDir('dist-ttrpg/player', 'dist-build/vtt');
copyDir('dist-ttrpg/referee', 'dist-build/vtt-referee');
copyDir('dist-games/chronicle-demo', 'dist-build/chronicle-demo');
copyDir('docs', 'dist-build/docs');

console.log('\nGitHub Pages bundle assembled in ./dist-build/');
