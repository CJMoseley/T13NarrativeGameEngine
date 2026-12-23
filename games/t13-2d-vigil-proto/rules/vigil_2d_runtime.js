/**
 * vigil_2d_runtime.js
 * Wave 22.3 — Minimal 2D Top-Down T13 Mini-Game Proof built purely on Author 2.0 primitives.
 * Zero static node:* imports. Zero Math.random().
 */

import { T13GuiAnd2DEngine } from '../../../src/t13ne/rendering/T13GuiAnd2DEngine.js';
import {
  T13SensoryAndNavSolver,
  T13GraphMutatorAndSignatureEngine,
  SENSORY_CHANNEL_BITS,
} from '../../../src/t13ne/simulation/T13UniversalSolvers.js';

export class Vigil2DGameRuntime {
  constructor({ ecs, physics, gui2d, vm }) {
    this.ecs = ecs;
    this.physics = physics;
    this.gui = new T13GuiAnd2DEngine(gui2d);
    this.nav = new T13SensoryAndNavSolver(vm);
    this.sig = new T13GraphMutatorAndSignatureEngine(vm);

    this.gridW = 12;
    this.gridH = 12;
    this.costs = new Float32Array(this.gridW * this.gridH).fill(1.0);
    this.lensActive = false;
    this.stamina = 1.0;
    this.mimicsRevealed = 0;

    this.ecs.reset();
    this.physics.reset();
    this.playerHandle = this.ecs.spawn(0, BigInt(SENSORY_CHANNEL_BITS.THERMAL_IR), 0n);
    this.mimicHandle = this.ecs.spawn(8, BigInt(SENSORY_CHANNEL_BITS.THERMAL_IR), 1n);
    this.playerBody = this.physics.addBody(1.5, 1.5, 0, 0.4, 1.0, 0.2, 0);
    this.mimicBody = this.physics.addBody(9.5, 2.5, 0, 0.45, 1.0, 0.2, 0);

    this.gui.loadBoxModel({
      id: 'vigil_hud',
      root: {
        name: 'hud_root',
        widget: 'box',
        anchor: [0.5, 0.5],
        widthPct: 1.0,
        heightPct: 1.0,
        children: [
          { name: 'stamina_bar', widget: 'bar', anchor: [0.05, 0.05], width: 200, height: 20, bind: 'player.stamina' },
          { name: 'lens_badge', widget: 'banner', anchor: [0.95, 0.05], width: 180, height: 32, bind: 'player.lensActive' },
          { name: 'mimic_alert', widget: 'banner', anchor: [0.5, 0.05], width: 220, height: 32, bind: 'world.mimicsRevealed' },
        ],
      },
    });

    this.patrolPath = this.nav.solveGridAStar(this.gridW, this.gridH, this.costs, [9, 2], [9, 9], false);
  }

  toggleLens() {
    this.lensActive = !this.lensActive;
    return this.lensActive;
  }

  step(dt = 1 / 60, input = { moveX: 0, moveY: 0 }) {
    this.physics.kinematicMove(this.playerBody, input.moveX * 4.0 * dt, input.moveY * 4.0 * dt, 0);
    this.physics.step2D(dt, 0, 0, this.gridW, this.gridH);

    const observerMask = this.lensActive ? SENSORY_CHANNEL_BITS.THERMAL_IR : 0;
    const sigRes = this.sig.evaluateSignatures([
      { mask: SENSORY_CHANNEL_BITS.THERMAL_IR, intensity: 1.4, disguise: 0.6, isMimic: true },
    ], observerMask, 1.0);
    this.mimicsRevealed = sigRes.detectedCount;

    this.gui.updateBindings({
      player: { stamina: this.stamina, lensActive: this.lensActive },
      world: { mimicsRevealed: this.mimicsRevealed },
    });
    const hudRects = this.gui.step(480, 480, dt);
    return {
      playerPos: Array.from(this.physics.getPosView(2).subarray(0, 2)),
      mimicsRevealed: this.mimicsRevealed,
      patrolSteps: this.patrolPath.length,
      hudCount: hudRects.length,
    };
  }
}

export default Vigil2DGameRuntime;
