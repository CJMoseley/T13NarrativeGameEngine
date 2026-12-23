import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { WEBGPU_KERNEL_SPECS, WGSL_COMPUTE_KERNELS } from '../src/t13ne/rendering/WebGPUComputeKernels.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');
const outDir = path.join(rootDir, 'shaders', 'wgsl');

fs.mkdirSync(outDir, { recursive: true });

const manifest = {
  version: '1.0.0',
  generatedBy: 'scripts/export_wgsl_shaders.mjs',
  shaders: [],
};

for (const [id, source] of Object.entries(WGSL_COMPUTE_KERNELS)) {
  const fileName = `${id}.wgsl`;
  const filePath = path.join(outDir, fileName);
  const content = String(source).trim() + '\n';
  fs.writeFileSync(filePath, content, 'utf8');
  const spec = WEBGPU_KERNEL_SPECS[id] || {};
  manifest.shaders.push({
    id,
    file: fileName,
    entryPoint: spec.entryPoint || null,
    stage: spec.stage || 'compute',
    workgroupSize: spec.workgroupSize || [1, 1, 1],
    bytes: Buffer.byteLength(content, 'utf8'),
  });
}

fs.writeFileSync(path.join(outDir, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n', 'utf8');
console.log(`Exported ${manifest.shaders.length} WGSL kernels to shaders/wgsl/`);
