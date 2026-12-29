import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import AIService from '../src/t13ne/modules/ai/AIService.js';
import {
    CHRONICLE_OUTPUT_MODES,
    formatChronicleOutput,
    validateChronicleModeOutput
} from '../src/t13ne/modules/narrative/T13ChronicleFormatter.js';
import { T13CoreEcsWasmBridge } from '../src/t13ne/wasm/T13RustWasmBridge.js';
import {
    T13PatternRegistry,
    PATTERN_KINDS,
    buildT13NgeId,
    parseT13NgeId,
    SceneStudioController,
    EntityTagInspectorController
} from '../src/t13ne/studio/index.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');

const NATIVE_BIN = path.join(
    ROOT,
    'crates',
    'target',
    'release',
    process.platform === 'win32' ? 't13-client-native.exe' : 't13-client-native'
);

test('T13PatternRegistry: t13ngeId, manifest roundtrip, SceneStudioController, and live t13_core_ecs.wasm sync', async () => {
    assert.ok(PATTERN_KINDS.includes('npc'));
    assert.ok(PATTERN_KINDS.includes('prop'));

    const id = buildT13NgeId('npc', 'Ironmaster', 'Fiona Talbot');
    assert.equal(id, 't13:npc:ironmaster:fiona_talbot');
    const parsed = parseT13NgeId(id);
    assert.deepEqual(parsed, {
        scheme: 't13',
        kind: 'npc',
        tapestry: 'ironmaster',
        namespace: 'ironmaster',
        slug: 'fiona_talbot',
        raw: 't13:npc:ironmaster:fiona_talbot'
    });
    assert.equal(parseT13NgeId('bad-id'), null);

    const ecs = await T13CoreEcsWasmBridge.load();
    ecs.reset();
    const inspector = new EntityTagInspectorController(ecs);
    const studio = new SceneStudioController();
    const npcNode = studio.instantiatePrefab('npc_agent', { name: 'Fiona Talbot' });

    const registry = new T13PatternRegistry({ defaultTapestry: 'ironmaster', aiService: AIService });
    const fiona = registry.registerPattern({
        kind: 'npc',
        tapestry: 'ironmaster',
        displayName: 'Fiona Talbot',
        summary: 'Theriocephalic detective with keen Talbot nose and ears.',
        origin: 'Biological',
        scopeId: 2,
        tags: ['scent_trail'],
        model: 'assets/models/fiona_talbot.glb',
        graceBrain: { geleId: 'fiona_talbot', mode: 'npc_actor' }
    });
    assert.equal(fiona.t13ngeId, 't13:npc:ironmaster:fiona_talbot');

    registry.attachSceneNode(fiona.t13ngeId, npcNode.id, studio);
    assert.equal(studio.getNode(npcNode.id).components.PatternIdentity.t13ngeId, fiona.t13ngeId);
    assert.equal(registry.getBySceneNodeId(npcNode.id).displayName, 'Fiona Talbot');

    const { sync } = registry.syncToEcs(fiona.t13ngeId, inspector);
    assert.equal(sync.alive, true);
    assert.equal(sync.scopeId, 2);
    assert.equal(sync.hasAllTags, true);
    assert.equal(registry.getByEcsHandle(sync.handle).t13ngeId, fiona.t13ngeId);

    assert.equal(registry.list({ kind: 'npc', tapestry: 'ironmaster', tag: 'scent_trail' }).length, 1);
    assert.equal(registry.list({ kind: 'prop' }).length, 0);

    const manifest = registry.exportManifest();
    const copy = new T13PatternRegistry({ aiService: AIService });
    copy.importManifest(manifest);
    assert.equal(copy.get(fiona.t13ngeId).displayName, 'Fiona Talbot');
    assert.equal(copy.get(fiona.t13ngeId).model, 'assets/models/fiona_talbot.glb');

    // All 6 Chronicle output modes format and validate cleanly
    assert.equal(CHRONICLE_OUTPUT_MODES.length, 6);
    const sampleStory = {
        title: 'Ironworks Alley',
        tapestry: 'ironmaster',
        characters: [{ name: 'Fiona Talbot' }],
        scenes: [{ act: 'Act I', title: 'The Iron Grate', summary: 'Fiona inspects the cold brass seam.' }]
    };
    const sampleTexts = ['She caught the sharp tang of copper oil beneath the rain-slicked grate.'];
    for (const mode of CHRONICLE_OUTPUT_MODES) {
        const formatted = formatChronicleOutput(mode, sampleStory, sampleTexts);
        const check = validateChronicleModeOutput(mode, formatted);
        assert.equal(check.pass, true, `Mode ${mode} failed validation: ${check.reason}`);
    }
});

test('Live 3-Act Ironmaster Chronicle playthrough via T13PatternRegistry and t13-client-native', { skip: !fs.existsSync(NATIVE_BIN) }, async () => {
    const port = 13193;
    const proc = spawn(NATIVE_BIN, ['--serve-bridge', String(port), '--root', ROOT], {
        stdio: ['ignore', 'pipe', 'pipe']
    });

    const waitReady = new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('t13-client-native bridge startup timeout')), 10000);
        proc.stdout.once('data', () => {
            clearTimeout(timer);
            resolve();
        });
        proc.once('error', (err) => {
            clearTimeout(timer);
            reject(err);
        });
    });

    const devProfile = 'chronicle_test_dev_copilot';
    const gameProfile = 'chronicle_test_game_ironmaster';
    const refProfile = 'chronicle_test_ref_ironmaster';

    try {
        await waitReady;
        AIService.configure({
            provider: 'grace',
            graceBaseUrl: `http://127.0.0.1:${port}`,
            graceServerFallbackUrl: null,
            retries: 0
        });

        const ecs = await T13CoreEcsWasmBridge.load();
        ecs.reset();
        const inspector = new EntityTagInspectorController(ecs);

        const registry = new T13PatternRegistry({
            defaultTapestry: 'ironmaster',
            aiService: AIService
        });

        const fiona = registry.registerPattern({
            kind: 'npc',
            tapestry: 'ironmaster',
            displayName: 'Fiona Talbot',
            summary: 'Theriocephalic detective with keen scent, forensics, and procedural discipline.',
            origin: 'Biological',
            scopeId: 2,
            tags: ['scent_trail'],
            graceBrain: { geleId: 'fiona_talbot', mode: 'npc_actor' }
        });
        const hoxton = registry.registerPattern({
            kind: 'npc',
            tapestry: 'ironmaster',
            displayName: 'Detective Chief Superintendent Kenneth Hoxton',
            summary: 'Commanding officer carrying steel knuckledusters against Fae and magical threats.',
            origin: 'Biological',
            scopeId: 2,
            tags: ['overwatch_ready']
        });
        const grate = registry.registerPattern({
            kind: 'prop',
            tapestry: 'ironmaster',
            displayName: 'Alchemical Iron Grate',
            summary: 'Heavy wrought-iron drain grate faintly smelling of copper and sulfur.',
            origin: 'Animated',
            scopeId: 2,
            tags: ['thermal_ir']
        });
        const grateSync = registry.syncToEcs(grate.t13ngeId, inspector);
        assert.equal(grateSync.sync.alive, true);

        const fionaBrain = await registry.hydrateGraceBrain(fiona.t13ngeId, { geleId: 'fiona_talbot' });
        assert.equal(fionaBrain.ckptMatch, true);
        assert.equal(fionaBrain.packetBytes, 256);
        assert.equal(fionaBrain.geleHex.length, 512);

        const hoxtonBrain = await registry.hydrateGraceBrain(hoxton.t13ngeId, {
            genre: 'Gaslamp Detective',
            era: 'Victorian',
            packIfMissing: true
        });
        assert.equal(hoxtonBrain.packetBytes, 256);
        assert.equal(hoxtonBrain.geleHex.length, 512);

        const devEst = await AIService.establishGraceState({
            profileId: devProfile,
            mode: 'dev_copilot',
            tags: ['rust', 't13nge'],
            mcpTools: ['query_engine_graph', 'search_t13_rules'],
            reset: true
        });
        assert.equal(devEst.ok, true);
        assert.equal(devEst.scope, 0);

        const gameEst = await AIService.establishGraceState({
            profileId: gameProfile,
            mode: 'game_player',
            game: 'Ironmaster',
            genre: 'Gaslamp Detective',
            era: 'Victorian',
            tags: ['Forensics', 'Theriocephalic'],
            reset: true
        });
        assert.equal(gameEst.ok, true);
        assert.equal(gameEst.scope, 2);

        const refEst = await AIService.establishGraceState({
            profileId: refProfile,
            mode: 'game_referee',
            game: 'Ironmaster',
            genre: 'Gaslamp Detective',
            era: 'Victorian',
            tags: ['Referee', 'Secrets'],
            reset: true
        });
        assert.equal(refEst.ok, true);
        assert.equal(refEst.scope, 3);

        // Act I: Fiona investigates the scene + 24-Facet JEPA assessments
        const act1 = await registry.hotswapSpeak(
            fiona.t13ngeId,
            'Act I — Ironworks Alley: Detective Fiona Talbot kneels by the Alchemical Iron Grate and sniffs the cold brass seam.',
            { profileId: gameProfile, persistTurn: true, seed: 101, maxTokens: 48, temperature: 0.45 }
        );
        assert.equal(act1.ok, true);
        assert.ok(act1.text && act1.text.length > 0);
        assert.ok(act1.maxVoidPenalty < 0.05);
        assert.equal(act1.diegeticMasked, true);
        assert.equal(act1.terminologyOk, true);
        assert.equal(act1.updatedNpcGeleHex.length, 512);

        const scentAssess = await AIService.assessProficiencyWord('Scent');
        const forensicsAssess = await AIService.assessProficiencyWord('Forensics');
        const compoundAssess = await AIService.assessProficiencyWord('ClockworkLocksmithing');
        assert.equal(scentAssess.ok, true);
        assert.equal(forensicsAssess.ok, true);
        assert.equal(compoundAssess.ok, true);

        // Act II: JEPA decision + Hoxton hotswap + Referee scope separation
        const act2Decide = await registry.hotswapDecide(
            fiona.t13ngeId,
            'The Alchemical Iron Grate hums with residual heat beneath the rain-slicked cobbles.',
            [
                { id: 'inspect_grate', text: 'Inspect the grate for chemical residue', domain: 'EnvironmentSolve', gematriaScore: 0.7 },
                { id: 'force_grate', text: 'Wrench the iron grate open by force', domain: 'CombatAttack', gematriaScore: 0.2 },
                { id: 'call_hoxton', text: 'Call Detective Chief Superintendent Kenneth Hoxton to secure the alley', domain: 'SpeechChoice', gematriaScore: 0.5 }
            ]
        );
        assert.equal(act2Decide.ok, true);
        assert.equal(act2Decide.source, 'grace_native');
        const probSum = Object.values(act2Decide.domainProbs).reduce((a, b) => a + b, 0);
        assert.ok(Math.abs(probSum - 1.0) < 0.02);

        const act2Hoxton = await registry.hotswapSpeak(
            hoxton.t13ngeId,
            'Act II — Detective Chief Superintendent Kenneth Hoxton adjusts his steel knuckledusters and reports footprints leading toward the foundry gate.',
            { profileId: gameProfile, persistTurn: true, seed: 202, maxTokens: 48, temperature: 0.45 }
        );
        assert.equal(act2Hoxton.ok, true);
        assert.ok(act2Hoxton.text && act2Hoxton.text.length > 0);
        assert.ok(act2Hoxton.maxVoidPenalty < 0.05);
        assert.equal(act2Hoxton.diegeticMasked, true);
        assert.equal(act2Hoxton.terminologyOk, true);

        const act2Ref = await AIService.generateGraceFull(
            'Referee note: What secret lies behind the Alchemical Iron Grate?',
            { profileId: refProfile, scope: 'referee', persistTurn: true, seed: 203, maxTokens: 36, temperature: 0.4 }
        );
        assert.equal(act2Ref.ok, true);
        assert.equal(act2Ref.diegeticMasked, true);
        assert.equal(act2Ref.terminologyOk, true);
        assert.equal(refEst.scope, 3);
        assert.equal(gameEst.scope, 2);

        // Act III: Fiona concludes + dev_copilot remains isolated
        const act3Fiona = await registry.hotswapSpeak(
            fiona.t13ngeId,
            'Act III — Dawn over the Foundry: Detective Fiona Talbot seals the copper vial and closes her casebook.',
            { profileId: gameProfile, persistTurn: true, seed: 303, maxTokens: 48, temperature: 0.45 }
        );
        assert.equal(act3Fiona.ok, true);
        assert.ok(act3Fiona.text && act3Fiona.text.length > 0);
        assert.ok(act3Fiona.maxVoidPenalty < 0.05);

        const devTurn = await AIService.generateGraceFull(
            'In T13NGE, a Pattern binds together',
            { profileId: devProfile, scope: 'dev', persistTurn: false, seed: 404, maxTokens: 24, temperature: 0.4 }
        );
        assert.equal(devTurn.ok, true);
        assert.equal(devEst.scope, 0);

        // Explicit 3-stage pipeline endpoint + micro-experts endpoint
        const pipeRes = await fetch(`http://127.0.0.1:${port}/api/grace/pipeline`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                prompt: 'Referee note: What secret lies behind the Alchemical Iron Grate?',
                maxTokens: 32,
                temperature: 0.4,
                seed: 203
            })
        });
        const pipeData = await pipeRes.json();
        assert.equal(pipeData.ok, true);
        assert.equal(pipeData.stage1Ingest.inputGeleHex.length, 512);
        assert.ok(pipeData.stage2Portolans.wokenInputPortolans.length > 0);
        assert.equal(pipeData.stage3Unwind.diegeticMasked, true);
        assert.equal(pipeData.stage3Unwind.terminologyOk, true);
        assert.ok(Number.isFinite(pipeData.stage3Unwind.manifoldEnergy));

        const expRes = await fetch(`http://127.0.0.1:${port}/api/grace/experts`);
        const expData = await expRes.json();
        assert.equal(expData.ok, true);
    } finally {
        await AIService.resetGraceState(devProfile, { deleteState: true }).catch(() => {});
        await AIService.resetGraceState(gameProfile, { deleteState: true }).catch(() => {});
        await AIService.resetGraceState(refProfile, { deleteState: true }).catch(() => {});
        proc.kill();
    }
});
