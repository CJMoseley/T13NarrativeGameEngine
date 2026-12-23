import { execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');
const manifestPath = path.join(rootDir, 'crates', 'Cargo.toml');
const releaseDir = path.join(rootDir, 'crates', 'target', 'wasm32-unknown-unknown', 'release');
const destDir = path.join(rootDir, 'src', 't13ne', 'wasm');

const WASM_ARTIFACTS = [
  't13_core_ecs.wasm',
  't13_physics.wasm',
  't13_audio.wasm',
  't13_2d_gui.wasm',
  't13_vm.wasm',
  't13_ai_sim.wasm',
  't13_net.wasm',
  't13_rules_wasm.wasm',
  't13_vfx_portrait_wasm.wasm',
  't13_engine_dod.wasm',
  't13_engine_avatar.wasm',
  't13_engine_voxel_sdf.wasm',
  't13_engine_planet_wfc.wasm',
  't13_engine_audio_dsp.wasm',
];

console.log('Building T13NE Rust WASM workspace...');
execSync(`cargo build --manifest-path "${manifestPath}" --target wasm32-unknown-unknown --release`, {
  cwd: rootDir,
  stdio: 'inherit',
});

fs.mkdirSync(destDir, { recursive: true });
for (const file of WASM_ARTIFACTS) {
  const src = path.join(releaseDir, file);
  const dst = path.join(destDir, file);
  if (!fs.existsSync(src)) {
    throw new Error(`Expected WASM artifact missing: ${src}`);
  }
  fs.copyFileSync(src, dst);
  const stat = fs.statSync(dst);
  console.log(`Copied ${file} (${stat.size} bytes)`);
}
console.log(`All ${WASM_ARTIFACTS.length} Rust WASM artifacts updated in src/t13ne/wasm/`);
