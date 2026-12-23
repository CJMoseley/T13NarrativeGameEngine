import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

const releasesManifest = JSON.parse(
  fs.readFileSync(path.join(rootDir, 'public', 'data', 'client-releases.json'), 'utf8')
);
const version = releasesManifest.version || '0.1.0-preview';
const plat = process.platform === 'win32' ? 'windows' : (process.platform === 'darwin' ? 'macos' : 'linux');
const arch = process.arch;
const binName = process.platform === 'win32' ? 't13-client-native.exe' : 't13-client-native';
const binSrc = path.join(rootDir, 'crates', 'target', 'release', binName);

if (!fs.existsSync(binSrc)) {
  throw new Error(`Native binary not found: ${binSrc}. Run "npm run client:build:native" first.`);
}

const pkgDirName = `T13NE-Client-${version}-${plat}-${arch}`;
const pkgDir = path.join(rootDir, 'dist-client', pkgDirName);
fs.rmSync(pkgDir, { recursive: true, force: true });
fs.mkdirSync(pkgDir, { recursive: true });

fs.copyFileSync(binSrc, path.join(pkgDir, binName));
const wgslSrc = path.join(rootDir, 'shaders', 'wgsl');
if (fs.existsSync(wgslSrc)) {
  fs.cpSync(wgslSrc, path.join(pkgDir, 'shaders', 'wgsl'), { recursive: true });
}
fs.copyFileSync(
  path.join(rootDir, 'public', 'data', 'client-releases.json'),
  path.join(pkgDir, 'client-releases.json')
);
fs.writeFileSync(
  path.join(pkgDir, 'README-CLIENT.txt'),
  [
    `T13NE Native Desktop Client (${version})`,
    `Platform: ${plat} (${arch})`,
    '',
    'Usage:',
    `  ./${binName} --info`,
    `  ./${binName} --self-test`,
    `  ./${binName} --serve-bridge 13130`,
    '',
  ].join('\n'),
  'utf8'
);

const binBytes = fs.readFileSync(path.join(pkgDir, binName));
const sha256 = crypto.createHash('sha256').update(binBytes).digest('hex');
fs.writeFileSync(path.join(pkgDir, 'SHA256SUMS.txt'), `${sha256}  ${binName}\n`, 'utf8');

console.log(`Packaged native client into dist-client/${pkgDirName}`);
console.log(`SHA-256 (${binName}): ${sha256}`);
