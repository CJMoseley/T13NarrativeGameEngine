import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import T13Boons from '../src/t13ne/modules/mechanics/t13ne-boon.js';
import WasmManager from '../src/t13ne/wasm/WasmManager.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');

test('Wave 13: Bit-exact canonical Boon Value, Super-Value, Reduced & combineCooperativeValues parity', async () => {
  await WasmManager.initializeRust();
  const rules = WasmManager.rustRules;
  assert.ok(rules, 'WasmManager.rustRules must be initialized');

  const samples = [-20, 0, 1, 2, 5, 13, 25, 66, 100];
  for (const b of samples) {
    assert.equal(rules.canonicalBoonValue(b), T13Boons.getBoonValue(b), `Value mismatch for boon ${b}`);
    assert.equal(rules.canonicalBoonSuperValue(b), T13Boons.getBoonSuperValue(b), `Super-Value mismatch for boon ${b}`);
  }
  assert.equal(rules.canonicalBoonValue(13), 66);
  assert.equal(rules.canonicalBoonSuperValue(13), 1087);

  for (const v of [-500, 0, 1, 2, 10, 66, 1087, 5000]) {
    assert.equal(rules.canonicalBoonReduced(v, false), T13Boons.getBoonReduced(v, false), `Reduced mismatch for ${v}`);
    assert.equal(rules.canonicalBoonReduced(v, true), T13Boons.getBoonReduced(v, true), `Score mismatch for ${v}`);
  }

  // Compare combineCooperativeValues JS fallback vs attached Rust WASM
  const cases = [
    { entries: [13, 13, 13], opts: { mode: 'adhoc' } },
    { entries: [{ boon: 13, scale: 0, count: 50 }], opts: { mode: 'horde' } },
    { entries: [{ boon: 10, scale: 2, count: 5 }, { boon: 13, scale: 0, count: 2 }], opts: { mode: 'horde', legacyCap: true } },
  ];
  for (const c of cases) {
    T13Boons.attachRustWasm(null);
    const jsRes = T13Boons.combineCooperativeValues(c.entries, c.opts);
    T13Boons.attachRustWasm(rules);
    const wasmRes = T13Boons.combineCooperativeValues(c.entries, c.opts);
    assert.equal(wasmRes, jsRes, `Co-op mismatch for ${JSON.stringify(c)}`);
  }
});

test('Wave 13: 54-card shoe MC, 24-Facet contagion, 3,899-Proficiency bitset, tactics, convergence & redaction', async () => {
  await WasmManager.initializeRust();
  const rules = WasmManager.rustRules;

  // T1: 54-card shoe MC EV (deterministic, Shocked lock reduces or caps EV)
  const evUnlocked = rules.monteCarloShoeEV(99n, 1500, 2, 2, 14, 6, false);
  const evUnlockedRepeat = rules.monteCarloShoeEV(99n, 1500, 2, 2, 14, 6, false);
  const evShocked = rules.monteCarloShoeEV(99n, 1500, 2, 2, 14, 6, true);
  assert.equal(evUnlocked, evUnlockedRepeat);
  assert.ok(evShocked < evUnlocked, `Expected shocked EV (${evShocked}) < unlocked EV (${evUnlocked})`);

  // T2: 24-Facet contagion with locked facet bit and Nightmare level >= 3
  const p = rules.getPsycho24Views(4);
  p.state.fill(0);
  p.momentum.fill(0);
  p.locks.fill(0);
  p.nightmare.fill(0);
  p.state[0] = 0.8; // actor 0 facet 0 (locked)
  p.locks[0] = 1;   // lock facet 0
  p.nightmare[1] = 4; // high Nightmare Zone drives stress drift
  assert.equal(rules.psycho24StepContagion(4, 0.25, 0.1, 0.3), 4);
  assert.equal(p.state[0], Math.fround(0.8), 'Locked facet 0 must remain unchanged');
  assert.ok(p.state[24] !== 0, 'Unlocked actor 1 facet 0 should drift');

  // T3: Proficiency bitset scan & dual-reduction Gematria
  const profTable = rules.getProfTableView(4);
  profTable[0] = 0b0011n;
  profTable[1] = 0b0110n;
  profTable[2] = 0b1000n;
  profTable[3] = 0b0001n;
  const allHits = Array.from(rules.queryProficiencyTable(4, 0b0011n, true));
  assert.deepEqual(allHits, [0, 3]);
  const anyHits = Array.from(rules.queryProficiencyTable(4, 0b0011n, false));
  assert.deepEqual(anyHits, [0, 1, 3]);
  const dual = rules.gematriaDualReduce('Terminal Thirteen');
  assert.ok(dual.primary >= 1 && dual.primary <= 13);
  assert.ok(dual.secondary >= 10 && dual.secondary <= 13);

  // T4: Canonical T13 tactical space boon
  assert.equal(rules.tacticalSpaceBoon(105, 0, false, false), 5);
  assert.equal(rules.tacticalSpaceBoon(105, 0, true, false), 17);
  assert.equal(rules.tacticalSpaceBoon(10, 0, false, true), 3);

  // T5: Galactic convergence pulls colonies toward weighted mean
  const drift = rules.getDriftStateView(2);
  drift[0] = 10; drift[1] = 10; drift[2] = 10; drift[5] = 100;
  drift[6] = 90; drift[7] = 90; drift[8] = 90; drift[11] = 900;
  assert.equal(rules.galacticConvergenceStep(2, 10, 0.05), 2);
  assert.ok(drift[0] > 10 && drift[6] < 90, 'Colonies should converge toward population-weighted mean');

  // T6: Zero-copy role-redacted session record compaction
  const recs = rules.getSessionRecordsView(3);
  recs[0] = 0b01n; recs[1] = 111n; // player + ref
  recs[2] = 0b10n; recs[3] = 222n; // ref only
  recs[4] = 0b11n; recs[5] = 333n; // both
  const vis = rules.sessionRedactRecords(3, 0b01n);
  assert.equal(vis, 2);
  assert.equal(recs[1], 111n);
  assert.equal(recs[3], 333n);
});

test('Wave 15.4: .io hub index.html exposes OS-aware Desktop Native Client installer links & manifest', () => {
  const indexHtml = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  assert.ok(indexHtml.includes('id="native-client-downloads"'));
  assert.ok(indexHtml.includes('id="client-dl-windows"'));
  assert.ok(indexHtml.includes('id="client-dl-macos"'));
  assert.ok(indexHtml.includes('id="client-dl-linux"'));
  assert.ok(indexHtml.includes('client-releases.json'));

  const manifestPath = path.join(ROOT, 'public/data/client-releases.json');
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  assert.ok(manifest.releasesUrl && manifest.releasesUrl.startsWith('https://'));
  assert.ok(manifest.platforms.windows && manifest.platforms.macos && manifest.platforms.linux);
});
