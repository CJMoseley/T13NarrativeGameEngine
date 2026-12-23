/**
 * NewGameWizard.js
 * Wave 21.1 — Author Mode 2.0 New Game Wizard.
 * Zero static node:* imports. Zero Math.random().
 */

import { composeGenrePacks } from '../packs/GenrePackRegistry.js';
import { GUI_SHELL_PRESETS } from '../rendering/T13GuiAnd2DEngine.js';

export const GAME_WIZARD_TEMPLATES = Object.freeze({
  '3d_action_racer': Object.freeze({
    id: '3d_action_racer',
    label: '3D Action / Racer',
    description: 'High-speed 3D physics/spline-tube vehicle or action experience with optional rhythm-quantized turns.',
    type: 'Scenario',
    playType: 'Action',
    genres: Object.freeze(['core', 'science-fiction', 'sports']),
    eras: Object.freeze(['interstellar']),
    axes: Object.freeze({
      narrative: 'moderate',
      simulationist: 'strict',
      tactical: 'cinematic',
      creative: 'performance',
      temporalMode: 'RHYTHM_QUANTIZED_TURN',
      presentation: '3D_FIRST_PERSON',
      controlLoop: 'REAL_TIME_DIRECT',
    }),
    defaultGuiPreset: 'cockpit_hud',
  }),
  '3d_tactical_vtt': Object.freeze({
    id: '3d_tactical_vtt',
    label: '3D Tactical / VTT',
    description: 'Hybrid time-sliced or strict turn-based 3D tabletop/squad tactics with Fog-of-War and sensory lenses.',
    type: 'Campaign',
    playType: 'Tactical',
    genres: Object.freeze(['core', 'war']),
    eras: Object.freeze(['industrial']),
    axes: Object.freeze({
      narrative: 'strong',
      simulationist: 'moderate',
      tactical: 'crunchy',
      creative: 'world_building',
      temporalMode: 'HYBRID_TIME_SLICED',
      presentation: 'VTT_TABLETOP',
      controlLoop: 'POINT_AND_CLICK',
    }),
    defaultGuiPreset: 'overwatch_emote_wheel',
  }),
  '2d_game_rpg': Object.freeze({
    id: '2d_game_rpg',
    label: '2D Game / RPG',
    description: 'Layered tilemap & sprite 2D engine game with FREE_FORM on-demand T13 action slices.',
    type: 'Campaign',
    playType: 'Adventure',
    genres: Object.freeze(['core', 'fantasy']),
    eras: Object.freeze(['medieval']),
    axes: Object.freeze({
      narrative: 'strong',
      simulationist: 'moderate',
      tactical: 'balanced',
      creative: 'world_building',
      temporalMode: 'FREE_FORM',
      presentation: '2D_TOP_DOWN',
      controlLoop: 'REAL_TIME_DIRECT',
    }),
    defaultGuiPreset: 'pause',
  }),
  visual_novel_chronicle: Object.freeze({
    id: 'visual_novel_chronicle',
    label: 'Visual Novel / Chronicle',
    description: 'Branching narrative & V-Tuber etching/cel portrait stage with strict turn/scene pacing.',
    type: 'Chronicle',
    playType: 'Narrative',
    genres: Object.freeze(['core', 'horror']),
    eras: Object.freeze(['victorian']),
    axes: Object.freeze({
      narrative: 'dominant',
      simulationist: 'loose',
      tactical: 'cinematic',
      creative: 'character_driven',
      temporalMode: 'STRICT_TURN',
      presentation: '2D_PORTRAIT_STAGE',
      controlLoop: 'CHOICE_DRIVEN',
    }),
    defaultGuiPreset: 'title',
  }),
});

let _wizardCounter = 1;

export class NewGameWizard {
  listTemplates() {
    return Object.values(GAME_WIZARD_TEMPLATES);
  }

  getTemplate(templateId) {
    return GAME_WIZARD_TEMPLATES[templateId] || null;
  }

  createProjectPackage(opts = {}) {
    const templateId = opts.templateId || '3d_tactical_vtt';
    const tpl = GAME_WIZARD_TEMPLATES[templateId];
    if (!tpl) {
      throw new Error(`Unknown game wizard template: ${templateId}`);
    }

    const seq = _wizardCounter++;
    const name = String(opts.name || `${tpl.label} Project ${seq}`).trim();
    const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || `project-${seq}`;
    const genres = Array.isArray(opts.genres) && opts.genres.length ? [...opts.genres] : [...tpl.genres];
    const eras = Array.isArray(opts.eras) && opts.eras.length ? [...opts.eras] : [...tpl.eras];
    const scope = opts.scope || 'game';
    const seed = opts.seed || `seed-${slug}-${seq}`;

    const composed = composeGenrePacks(genres, eras, [scope]);
    const axes = { ...tpl.axes, ...(opts.axes || {}) };
    const guiPresetName = opts.guiPreset || tpl.defaultGuiPreset;
    const starterGui = GUI_SHELL_PRESETS[guiPresetName] || GUI_SHELL_PRESETS.title;

    const manifest = {
      manifestVersion: 2,
      id: opts.id || `game-${slug}-${seq}`,
      name,
      slug,
      templateId,
      type: opts.type || tpl.type,
      playType: opts.playType || tpl.playType,
      scope,
      genres,
      eras,
      seed,
      axes,
      composedPacks: composed,
      rhythmQuantization: {
        enabled: axes.temporalMode === 'RHYTHM_QUANTIZED_TURN',
        bpmSource: axes.temporalMode === 'RHYTHM_QUANTIZED_TURN' ? 'relay_bpm' : null,
        windowSec: 0.11,
      },
      scenes: [
        {
          id: 'scene_main',
          name: `${name} — Main Scene`,
          temporalMode: axes.temporalMode,
          nodes: [
            { id: 'root', name: 'SceneRoot', type: 'group', parentId: null, transform: { pos: [0, 0, 0], rot: [0, 0, 0], scale: [1, 1, 1] } },
            { id: 'cam_main', name: 'MainCamera', type: 'camera_rig', parentId: 'root', transform: { pos: [0, 5, 10], rot: [-0.3, 0, 0], scale: [1, 1, 1] } },
            { id: 'player_spawn', name: 'PlayerSpawn', type: 'player_actor', parentId: 'root', transform: { pos: [0, 0, 0], rot: [0, 0, 0], scale: [1, 1, 1] } },
          ],
        },
      ],
      guiLayouts: [structuredClone(starterGui)],
      prefabs: [],
      inputMap: {
        actions: {
          move_forward: { keyboard: 'KeyW', gamepad: 'LeftStickY+', hotas: 'Pitch-' },
          move_back: { keyboard: 'KeyS', gamepad: 'LeftStickY-', hotas: 'Pitch+' },
          primary_action: { keyboard: 'Space', mouse: 'LeftButton', gamepad: 'South', hotas: 'Trigger1' },
          pause_menu: { keyboard: 'Escape', gamepad: 'Start' },
        },
      },
      vmGraphs: [
        {
          id: 'vm_init',
          name: 'Starter Init Graph',
          nodes: [
            { id: 'c1', kind: 'const', value: 1 },
            { id: 'h1', kind: 'halt' },
          ],
          edges: [{ from: 'c1', to: 'h1', port: 0 }],
        },
      ],
    };

    return manifest;
  }

  createAndRegisterGame(gameRegistry, opts = {}) {
    const pkg = this.createProjectPackage(opts);
    if (!gameRegistry || typeof gameRegistry.createGame !== 'function') {
      throw new Error('gameRegistry with createGame() is required');
    }
    const game = gameRegistry.createGame({
      id: pkg.id,
      name: pkg.name,
      type: pkg.type,
      playType: pkg.playType,
      scope: pkg.scope,
      genres: pkg.genres,
      eras: pkg.eras,
      seed: pkg.seed,
      axes: pkg.axes,
      rhythmQuantization: pkg.rhythmQuantization,
      scenes: pkg.scenes,
      prefabs: pkg.prefabs,
      guiLayouts: pkg.guiLayouts,
    });
    return { game, manifest: pkg };
  }
}

export default NewGameWizard;
