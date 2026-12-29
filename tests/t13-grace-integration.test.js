import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import AIService from '../src/t13ne/modules/ai/AIService.js';
import { assessProficiencyWithGrace, synthesizeSkillAnnex } from '../src/t13ne/modules/mechanics/T13AnnexSynthesizer.js';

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

test('AIService grace provider is default and legacy mock migrates to grace', async () => {
    assert.equal(AIService.config.provider, 'grace');

    AIService.configure({ provider: 'mock' });
    assert.equal(AIService.config.provider, 'grace');

    AIService.configure({
        provider: 'grace',
        graceBaseUrl: 'http://127.0.0.1:19999',
        graceServerFallbackUrl: null,
        retries: 0
    });

    const offlineErr = await AIService.generateText('Hello offline', { timeout: 500 });
    assert.ok(offlineErr.startsWith('[AI Error:'), 'offline Grace must report error instead of mock Praxos JSON');
    assert.ok(!offlineErr.includes('Praxos'));

    const status = await AIService.getGraceStatus({ timeout: 500 });
    assert.equal(status.ok, false);
    assert.equal(status.offline, true);

    const ranked = await AIService.rankNpcActions({
        context: 'Locked door',
        candidates: [
            { id: 'bash', text: 'Bash', gematriaScore: 0.1 },
            { id: 'pick', text: 'Pick', gematriaScore: 0.8 }
        ]
    }, { timeout: 500 });
    assert.equal(ranked.ok, true);
    assert.equal(ranked.source, 'offline_fallback');
    assert.equal(ranked.ranked[0].optionId, 'pick');

    const assessed = await AIService.assessProficiencyWord('Scent', { timeout: 500 });
    assert.equal(assessed, null);
});

test('T13AnnexSynthesizer warns on compound proficiencies and falls back cleanly offline', async () => {
    const offline = await assessProficiencyWithGrace('Scent', {
        aiService: { assessProficiencyWord: async () => null }
    });
    assert.equal(offline.source, 'offline');
    assert.equal(offline.warning, null);

    const compound = await assessProficiencyWithGrace('OlfactoryMemory', {
        aiService: {
            assessProficiencyWord: async () => ({
                ok: true,
                topFacets: [{ name: 'Key', score: 0.9 }],
                atomicProb: 0.02,
                isCompound: true,
                suggestedRole: 'Skill'
            })
        }
    });
    assert.equal(compound.source, 'grace_facet_jepa');
    assert.equal(compound.isCompound, true);
    assert.ok(compound.warning && compound.warning.includes('compound'));

    const synth = await synthesizeSkillAnnex({
        rootProf: { name: 'Scent', facet: 'Key' },
        channelProf: { name: 'Tracking', facet: 'Yonder' },
        aiService: { config: { provider: 'grace' }, generateText: async () => '' }
    });
    assert.ok(synth.name.includes('Scent'));
});

test('End-to-end live Rust t13-client-native <-> AIService Grace bridge', { skip: !fs.existsSync(NATIVE_BIN) }, async () => {
    const port = 13191;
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

    try {
        await waitReady;
        AIService.configure({
            provider: 'grace',
            graceBaseUrl: `http://127.0.0.1:${port}`,
            graceServerFallbackUrl: null,
            retries: 0
        });

        const status = await AIService.getGraceStatus({ timeout: 15000 });
        assert.equal(status.ok, true);
        assert.equal(status.format, 'T13GCKP6');
        assert.equal(status.atlasPortolans, 63);
        assert.ok(status.atlasSplats > 5000);
        assert.equal(status.facetJepaLoaded, true);

        const text = await AIService.generateText('In T13, a character draws', {
            maxTokens: 16,
            temperature: 0.5,
            timeout: 20000
        });
        assert.ok(typeof text === 'string' && text.length > 0 && !text.startsWith('[AI Error:'));

        const rank = await AIService.rankNpcActions({
            context: 'Locked iron door',
            candidates: [
                { id: 'pick', text: 'Pick the lock', domain: 'EnvironmentSolve', gematriaScore: 0.6 },
                { id: 'bash', text: 'Bash the door', domain: 'CombatAttack', gematriaScore: 0.2 }
            ]
        });
        assert.equal(rank.ok, true);
        assert.equal(rank.source, 'grace_native');
        assert.equal(rank.ranked.length, 2);
        const probSum = Object.values(rank.domainProbs).reduce((a, b) => a + b, 0);
        assert.ok(Math.abs(probSum - 1.0) < 0.02, `Expected domain probs ~1.0, got ${probSum}`);

        const scent = await AIService.assessProficiencyWord('Scent');
        assert.equal(scent.ok, true);
        assert.equal(scent.isCompound, false);

        const compound = await AIService.assessProficiencyWord('OlfactoryMemory');
        assert.equal(compound.ok, true);
        assert.equal(compound.isCompound, true);

        // Offload execute + honest verify
        const envelope = {
            jobId: 9,
            sessionRevision: 3,
            stateSnapshotHash: 777,
            jobScope: 2,
            context: 'Combat round',
            legalCandidates: [
                { optionId: 'defend', text: 'Defend stance' },
                { optionId: 'strike', text: 'Strike enemy' }
            ]
        };
        const execRes = await AIService.executeOffloadJob({
            envelope,
            workerNodeId: 42,
            workerRole: 'PeerPlayerWorker',
            workerMaxScope: 2
        });
        assert.equal(execRes.ok, true);

        const verifyOk = await AIService.verifyOffloadReceipt({
            envelope,
            receipt: execRes.receipt,
            runCanary: true
        });
        assert.equal(verifyOk.verdict, 'Verified');

        // Tampered energy must be rejected
        const tamperedReceipt = {
            ...execRes.receipt,
            reportedEnergies: execRes.receipt.reportedEnergies.map((e) => e + 5.0)
        };
        const verifyBad = await AIService.verifyOffloadReceipt({
            envelope,
            receipt: tamperedReceipt,
            runCanary: true
        });
        assert.equal(verifyBad.verdict, 'RejectedCheatOrDesync');

        // Scope-blind routing must block Referee-scope (3) jobs on PeerPlayerWorker
        await assert.rejects(
            () => AIService.executeOffloadJob({
                envelope: { ...envelope, jobScope: 3 },
                workerNodeId: 42,
                workerRole: 'PeerPlayerWorker',
                workerMaxScope: 2
            }),
            /Scope-blind/i
        );

        // Atlas-grounded generation on normal T13 prompts must not suffer false Void damping
        for (const p of [
            'During an Ordeal, when a character draws a card of',
            'export class T13Session {'
        ]) {
            const genResp = await fetch(`http://127.0.0.1:${port}/api/grace/generate`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ prompt: p, maxTokens: 20, temperature: 0.45, seed: 42 })
            });
            const genData = await genResp.json();
            assert.equal(genData.ok, true);
            assert.ok(
                genData.maxVoidPenalty < 0.05,
                `Expected negligible void penalty for "${p}", got ${genData.maxVoidPenalty}`
            );
        }

        // Separated saved state isolation: dev_copilot vs game_player_ironmaster
        const devEst1 = await AIService.establishGraceState({
            profileId: 'test_dev_copilot',
            mode: 'dev_copilot',
            tags: ['rust', 't13nge'],
            mcpTools: ['query_engine_graph', 'search_t13_rules'],
            reset: true
        });
        assert.equal(devEst1.ok, true);
        assert.equal(devEst1.mode, 'dev_copilot');
        assert.equal(devEst1.cacheHit, false);

        const devEst2 = await AIService.establishGraceState({
            profileId: 'test_dev_copilot',
            mode: 'dev_copilot',
            tags: ['rust', 't13nge'],
            mcpTools: ['query_engine_graph', 'search_t13_rules']
        });
        assert.equal(devEst2.cacheHit, true);

        const gameEst = await AIService.establishGraceState({
            profileId: 'test_game_ironmaster',
            mode: 'game_player',
            game: 'Ironmaster',
            genre: 'Gaslamp Detective',
            tags: ['Forensics', 'Theriocephalic'],
            reset: true
        });
        assert.equal(gameEst.ok, true);
        assert.equal(gameEst.mode, 'game_player');

        const listed = await AIService.listGraceStates();
        assert.equal(listed.ok, true);
        assert.ok(listed.states.some((s) => s.profileId === 'test_dev_copilot'));
        assert.ok(listed.states.some((s) => s.profileId === 'test_game_ironmaster'));

        // Advance gameplay state; dev_copilot position must remain untouched
        const turn1 = await AIService.generateGraceFull('Fiona examined the gaslight grate.', {
            profileId: 'test_game_ironmaster',
            persistTurn: true,
            maxTokens: 12,
            temperature: 0.4
        });
        assert.equal(turn1.ok, true);
        assert.ok(turn1.statePosition > gameEst.position);
        const afterList = await AIService.listGraceStates();
        const devAfter = afterList.states.find((s) => s.profileId === 'test_dev_copilot');
        assert.equal(devAfter.position, devEst1.position, 'dev_copilot state must remain isolated from gameplay');

        // 256-byte GelePacket NPC hotswapping
        const fiona = await AIService.packNpcGele({
            npcId: 'fiona_talbot',
            name: 'Fiona Talbot',
            genre: 'Gaslamp Detective',
            tags: ['Forensics', 'Scent', 'Procedure'],
            persona: 'Sleuth Sensor detective',
            emotionalState: [0.1, 0.3, 0.5, 0.6]
        });
        const hoxton = await AIService.packNpcGele({
            npcId: 'constable_hoxton',
            name: 'Constable Hoxton',
            genre: 'Gaslamp Detective',
            tags: ['Authority', 'Protocol'],
            persona: 'Stern Yard constable',
            emotionalState: [-0.3, 0.6, 0.4, -0.4]
        });
        assert.equal(fiona.byteSize, 256);
        assert.equal(fiona.geleHex.length, 512);
        assert.equal(hoxton.geleHex.length, 512);
        assert.notEqual(fiona.geleHex, hoxton.geleHex);

        const fionaTurn = await AIService.generateGraceFull('What do you smell?', {
            profileId: 'test_game_ironmaster',
            npcGeleHex: fiona.geleHex,
            maxTokens: 12,
            temperature: 0.4
        });
        assert.equal(fionaTurn.ok, true);
        assert.equal(typeof fionaTurn.updatedNpcGeleHex, 'string');
        assert.equal(fionaTurn.updatedNpcGeleHex.length, 512);

        const hoxtonRank = await AIService.rankNpcActions({
            context: 'Suspect flees down the alley.',
            npcGeleHex: hoxton.geleHex,
            candidates: [
                { id: 'cite', text: 'Blow whistle and cite procedure', domain: 'SpeechChoice', gematriaScore: 0.5 },
                { id: 'chase', text: 'Pursue along the alley', domain: 'Navigation', gematriaScore: 0.4 }
            ]
        });
        assert.equal(hoxtonRank.ok, true);
        assert.equal(hoxtonRank.ranked.length, 2);

        // Clean up temporary test state files
        await AIService.resetGraceState('test_game_ironmaster', { deleteState: true });
        await AIService.resetGraceState('test_dev_copilot', { deleteState: true });

        // Shareable .gele library files: list + load starter files + hotswap
        const geleList = await AIService.listGeleFiles();
        assert.equal(geleList.ok, true);
        assert.ok(geleList.files.some((f) => f.id === 'dev_copilot'));
        assert.ok(geleList.files.some((f) => f.id === 'fiona_talbot'));

        const fionaGele = await AIService.loadGeleFile({ id: 'fiona_talbot' });
        assert.equal(fionaGele.ok, true);
        assert.equal(fionaGele.displayName, 'Detective Fiona Talbot');
        assert.equal(fionaGele.t13ngeId, 't13:npc:ironmaster:fiona_talbot');
        assert.ok(fionaGele.summary.includes('Theriocephalic'));
        assert.equal(fionaGele.ckptMatch, true);
        assert.equal(fionaGele.rehydrated, false);
        assert.equal(fionaGele.packetBytes, 256);
        assert.equal(fionaGele.geleHex.length, 512);

        const loadedTurn = await AIService.generateGraceFull('What is on the grate?', {
            npcGeleHex: fionaGele.geleHex,
            maxTokens: 10,
            temperature: 0.4
        });
        assert.equal(loadedTurn.ok, true);
        assert.equal(loadedTurn.updatedNpcGeleHex.length, 512);

        // UI provider wiring check
        const homeHtml = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
        assert.ok(homeHtml.includes('<option value="grace">'), 'index.html must offer grace provider');
        assert.ok(!homeHtml.includes('<option value="mock">'), 'index.html must not offer legacy mock provider');
        assert.ok(homeHtml.includes("=== 'mock') ? 'grace'"), 'index.html must migrate legacy mock to grace');
        const chronJs = fs.readFileSync(path.join(ROOT, 'games', 't13-chronicle-demo', 'main.js'), 'utf8');
        assert.ok(chronJs.includes("effectiveProvider !== 'grace'"), 'chronicle demo must accept grace provider');
    } finally {
        proc.kill();
    }
});
