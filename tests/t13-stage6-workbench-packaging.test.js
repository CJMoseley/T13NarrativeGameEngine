import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { cutEntity, mergeEntities } from '../src/t13ne/modules/systems/t13ne-editor.js';
import {
    T13_PACKAGE_FORMAT,
    computePackageChecksum,
    createContentPackage,
    exportContentPackageJSON,
    importContentPackageJSON,
    previewPackageInIsolatedSession,
    savePackageToCodex,
    validateContentPackage
} from '../src/t13ne/modules/workbench/T13PackageManager.js';
import {
    classifyModelForVTT,
    indexAudioDirectory,
    indexModelsDirectory,
    parseCreditsMarkdown
} from '../src/t13ne/modules/workbench/AssetCatalogIndexers.js';
import {
    clearModelAssetCache,
    selectCatalogSetPiecesForLocation
} from '../src/t13ne/modules/vtt/VTTModelAssetLoader.js';
import { buildVttToken, disposeVttToken } from '../src/t13ne/modules/vtt/VTTTokenBuilder.js';
import { VTTBoardController } from '../src/t13ne/modules/vtt/VTTBoardController.js';
import { T13Session } from '../src/t13ne/modules/systems/T13Session.js';
import { createSpeciesDescendant } from '../src/t13ne/modules/characters/T13SpeciesDescendant.js';
import {
    CANONICAL_FACETS,
    computeNominativeGeometry,
    matchesT13TagFilter,
    resolveTaxonomyTerm,
    scoreT13TagAffinity
} from '../src/t13ne/modules/codex/T13TagTaxonomy.js';
import { CodexLibrarian } from '../src/t13ne/modules/codex/CodexLibrarian.js';

test('T13NE_Editor mergeEntities and cutEntity compute recalculated Annex Boons and enforce Core immutability', () => {
    const ax1 = {
        id: 'ax-void',
        name: 'Void Anchor',
        type: 'Skill',
        isCore: true,
        proficiencies: [
            { profId: 'p_root', name: 'Void Sense', role: 'root', facet: 'Wyrd', knot: 16 },
            { profId: 'p_chan', name: 'Gravity Tether', role: 'channel', facet: 'Burden', knot: 32 }
        ]
    };
    const ax2 = {
        id: 'ax-spark',
        name: 'Aetheric Spark',
        type: 'Skill',
        proficiencies: [
            { profId: 'p_chan', name: 'Gravity Tether', role: 'channel', facet: 'Burden', knot: 1024 },
            { profId: 'p_nimb', name: 'Arcane Glow', role: 'nimbed', facet: 'Craft', knot: 4096 }
        ]
    };

    assert.throws(() => mergeEntities(ax1, ax2, { mutateOriginal: true }), /Core immutability/i);

    const merged = mergeEntities(ax1, ax2);
    assert.equal(merged.isCore, false);
    assert.equal(merged.proficiencies.length, 3);
    assert.equal(merged.type, 'Talent');
    assert.ok(merged.boon > 0);
    // Gravity Tether bitwise-OR'd knots (32 | 1024 = 1056)
    const chan = merged.proficiencies.find(p => p.profId === 'p_chan');
    assert.equal(chan.knot, 32 | 1024);

    // Originals were not mutated
    assert.equal(ax1.proficiencies.length, 2);
    assert.equal(ax1.proficiencies[1].knot, 32);

    const cut = cutEntity(merged, { extractNames: ['Arcane Glow'], extractedName: 'Spark Slice' });
    assert.equal(cut.primary.proficiencies.length, 2);
    assert.equal(cut.extracted.proficiencies.length, 1);
    assert.equal(cut.extracted.name, 'Spark Slice');
    assert.equal(cut.extracted.type, 'Proficiency');
});

test('T13PackageManager validates Core immutability, species, RuleComponents, checksums, and isolated preview', async () => {
    const species = createSpeciesDescendant({
        id: 'sp-aether-moth',
        name: 'Aether Moth',
        category: 'alien',
        incarna: 'Gossamer',
        bodyPlan: 'winged',
        voiceProfile: { preset: 'fae-small', pitchSemitones: 3, formantShift: 0.25, dryWet: 0.8 },
        sizeMatrix: { baseHeightCm: 115, heightScale: 0.8, adjustments: [] },
        naturalAnnexes: [{ name: 'Prism Wingbeat', type: 'Skill', facet: 'Gossamer' }]
    });

    const pages = [{ id: 'rule-page-1', data: { Description: 'Borderline Tests occur on exact matches in Dice mode.' } }];
    const ruleComp = {
        id: 'rc_borderline_note',
        name: 'Borderline Rule Comp',
        description: 'Documents Dice Test borderline behavior.',
        requirement: 'required',
        revision: 1,
        source: { kind: 'rule-page', pageId: 'rule-page-1', excerpt: 'Borderline Tests occur on exact matches' }
    };

    const pkg = createContentPackage(
        { packageId: 'aether-expanse', name: 'Aether Expanse', version: '1.2.0', kind: 'setting', author: 'TestAuthor', license: 'CC-BY-4.0' },
        {
            proficiencies: [{
                id: 'prof_star_chart',
                name: 'Star Charting',
                description: 'Navigating wormhole junctions.',
                tags: { facets: ['Voyage'] }
            }],
            ruleComponents: [ruleComp],
            speciesDescendants: [species],
            characters: [{
                id: 'char_moth_scout',
                name: 'Luma',
                speciesDescendantId: species.id,
                species,
                incarna: 'Gossamer',
                boons: { Awe: 12, Trial: 11, Craft: 13, Wyrd: 14 }
            }],
            locations: [{
                id: 'loc_spire_dock',
                name: 'Obsidian Spire Dock',
                descendantType: 'Location',
                terrainType: 'Open',
                size: 12
            }],
            annexes: [{ name: 'Wing Glider', type: 'Skill', rootFacet: 'Gossamer', channelFacet: 'Voyage' }],
            assetRefs: [{ id: 'unverified_model', kind: 'model', path: '/data/models/unverified/box.obj' }]
        }
    );

    const mockModelCatalog = {
        items: {
            unverified_model: {
                id: 'unverified_model',
                path: '/data/models/unverified/box.obj',
                provenance: { status: 'unverified-needs-review', license: null }
            }
        }
    };

    const ctx = { coreProficiencyIds: ['core_climb'], rulePages: pages, modelCatalog: mockModelCatalog };
    const check = validateContentPackage(pkg, ctx);
    assert.equal(check.valid, true, `Expected valid package, got: ${check.errors.join('; ')}`);
    assert.ok(check.warnings.some(w => w.includes('unverified-needs-review')));

    // Export & Import round-trip + tamper detection
    const raw = exportContentPackageJSON(pkg, ctx);
    const imported = importContentPackageJSON(raw, ctx);
    assert.equal(imported.ok, true);
    assert.equal(imported.package.format, T13_PACKAGE_FORMAT);
    assert.equal(imported.package.checksum, computePackageChecksum(imported.package));

    const tampered = JSON.parse(raw);
    tampered.name = 'Tampered Name';
    const badImport = importContentPackageJSON(JSON.stringify(tampered), ctx);
    assert.equal(badImport.ok, false);
    assert.ok(badImport.errors.some(e => /Checksum mismatch/i.test(e)));

    // Core collision rejection
    const collidingPkg = createContentPackage(
        { packageId: 'bad-core-pkg', name: 'Bad', version: '1.0.0' },
        { proficiencies: [{ id: 'core_climb', name: 'Climb Override', description: 'Bad override', tags: { facets: ['Trial'] } }] }
    );
    const badCoreCheck = validateContentPackage(collidingPkg, ctx);
    assert.equal(badCoreCheck.valid, false);
    assert.ok(badCoreCheck.errors.some(e => /Core immutability violation/i.test(e)));

    // Isolated session preview loads everything without mutating outside state
    const preview = previewPackageInIsolatedSession(pkg, ctx);
    assert.equal(preview.ok, true);
    assert.equal(preview.loadedCounts.species, 1);
    assert.equal(preview.loadedCounts.characters, 1);
    assert.equal(preview.loadedCounts.locations, 1);
    assert.equal(preview.projection.table.activeLocationId, 'loc_spire_dock');

    // Codex persistence round-trip
    const stored = new Map();
    const mockCodexDB = { saveFile: async (k, v) => stored.set(k, v) };
    await savePackageToCodex(pkg, mockCodexDB, ctx);
    assert.ok(stored.has('packages/aether-expanse'));
});

test('AssetCatalogIndexers non-destructively indexes models and WAV audio with metrics, duplicates, and provenance', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 't13-stage6-assets-'));
    try {
        const modelsDir = path.join(tmpDir, 'models');
        const audioDir = path.join(tmpDir, 'audio');
        fs.mkdirSync(path.join(modelsDir, 'hero-drone', 'source'), { recursive: true });
        fs.mkdirSync(path.join(modelsDir, 'hero-drone', 'textures'), { recursive: true });
        fs.mkdirSync(path.join(modelsDir, 'hero-drone-copy', 'source'), { recursive: true });
        fs.mkdirSync(path.join(modelsDir, 'mystery-prop'), { recursive: true });
        fs.mkdirSync(path.join(audioDir, 'loops'), { recursive: true });
        fs.mkdirSync(path.join(audioDir, 'samples'), { recursive: true });

        fs.writeFileSync(
            path.join(modelsDir, 'credits.md'),
            '"Hero Drone" (https://skfb.ly/abc) by JaneDoe is licensed under Creative Commons Attribution (http://creativecommons.org/licenses/by/4.0/).\n'
        );

        const objContent = [
            'o Cube',
            'v 0 0 0', 'v 1 0 0', 'v 1 1 0', 'v 0 1 0',
            'vn 0 0 1',
            'vt 0 0',
            'usemtl HullMat',
            'f 1 2 3 4'
        ].join('\n');
        fs.writeFileSync(path.join(modelsDir, 'hero-drone', 'source', 'drone.obj'), objContent);
        fs.writeFileSync(path.join(modelsDir, 'hero-drone', 'textures', 'hull.png'), 'PNG_STUB');
        fs.writeFileSync(path.join(modelsDir, 'hero-drone-copy', 'source', 'drone.obj'), objContent);

        // Minimal valid GLB header + JSON chunk (copyright empty -> unverified)
        const gltfJson = JSON.stringify({
            asset: { version: '2.0', generator: 't13-test' },
            meshes: [{ primitives: [{ attributes: { POSITION: 0 }, indices: 1 }] }],
            accessors: [{ count: 4 }, { count: 6 }],
            materials: [{}]
        });
        const padLen = (4 - (gltfJson.length % 4)) % 4;
        const jsonBuf = Buffer.from(gltfJson + ' '.repeat(padLen), 'utf8');
        const glbBuf = Buffer.alloc(12 + 8 + jsonBuf.length);
        glbBuf.writeUInt32LE(0x46546c67, 0);
        glbBuf.writeUInt32LE(2, 4);
        glbBuf.writeUInt32LE(glbBuf.length, 8);
        glbBuf.writeUInt32LE(jsonBuf.length, 12);
        glbBuf.writeUInt32LE(0x4e4f534a, 16);
        jsonBuf.copy(glbBuf, 20);
        fs.writeFileSync(path.join(modelsDir, 'mystery-prop', 'crate.glb'), glbBuf);

        const credits = parseCreditsMarkdown(fs.readFileSync(path.join(modelsDir, 'credits.md'), 'utf8'));
        assert.equal(credits[0].license, 'CC-BY-4.0');

        const modelCat = indexModelsDirectory(modelsDir);
        assert.equal(modelCat.summary.totalModels, 3);
        assert.equal(modelCat.summary.duplicateGroups, 1);
        assert.equal(modelCat.summary.attributedCount, 2);
        assert.equal(modelCat.summary.unverifiedCount, 1);

        const objItem = Object.values(modelCat.items).find(i => i.relativePath === 'hero-drone/source/drone.obj');
        assert.equal(objItem.metrics.vertices, 4);
        assert.equal(objItem.metrics.triangles, 2); // quad -> 2 triangles
        assert.equal(objItem.textureCount, 1);
        assert.equal(objItem.provenance.status, 'attributed');
        assert.equal(objItem.provenance.license, 'CC-BY-4.0');
        assert.ok(Array.isArray(objItem.tags?.genres));
        assert.ok(Array.isArray(objItem.tags?.eras));
        assert.ok(Array.isArray(objItem.tags?.facets));

        const glbItem = Object.values(modelCat.items).find(i => i.relativePath === 'mystery-prop/crate.glb');
        assert.equal(glbItem.metrics.triangles, 2);
        assert.equal(glbItem.provenance.status, 'unverified-needs-review');

        // Synthetic 16-bit stereo 44100 Hz 1.0s WAV (176400 data bytes)
        const makeWav = (dataBytes = 176400) => {
            const b = Buffer.alloc(44 + 8);
            b.write('RIFF', 0);
            b.writeUInt32LE(36 + dataBytes, 4);
            b.write('WAVE', 8);
            b.write('fmt ', 12);
            b.writeUInt32LE(16, 16);
            b.writeUInt16LE(1, 20);      // PCM
            b.writeUInt16LE(2, 22);      // stereo
            b.writeUInt32LE(44100, 24);  // 44.1kHz
            b.writeUInt32LE(176400, 28); // byteRate
            b.writeUInt16LE(4, 32);      // blockAlign
            b.writeUInt16LE(16, 34);     // 16-bit
            b.write('data', 36);
            b.writeUInt32LE(dataBytes, 40);
            return b;
        };
        const wavBuf = makeWav(176400);
        fs.writeFileSync(path.join(audioDir, 'loops', 'synth_128bpm_loop.wav'), wavBuf);
        fs.writeFileSync(path.join(audioDir, 'samples', 'synth_dup.wav'), wavBuf);

        const audioCat = indexAudioDirectory(audioDir);
        assert.equal(audioCat.summary.totalFiles, 2);
        assert.equal(audioCat.summary.duplicateGroups, 1);
        const loopItem = Object.values(audioCat.items).find(i => i.category === 'loops');
        assert.equal(loopItem.metrics.sampleRate, 44100);
        assert.equal(loopItem.metrics.channels, 2);
        assert.equal(loopItem.metrics.durationSec, 1);
        assert.equal(loopItem.metrics.bpm, 128);
        assert.equal(loopItem.metrics.isLoop, true);
        assert.equal(loopItem.provenance.status, 'unverified-needs-review');
        assert.ok(loopItem.tags.types.includes('diegesis'));
        assert.ok(loopItem.tags.genres.includes('sci-fi'));
        assert.ok(loopItem.tags.eras.includes('future'));
        assert.ok(loopItem.tags.facets.includes('Zeal'));
        assert.ok(loopItem.tags.geometry >= 1 && loopItem.tags.geometry <= 13);
    } finally {
        fs.rmSync(tmpDir, { recursive: true, force: true });
    }
});

test('Stage 6.3 VTT model classification, canonical T13 tags, auto-dressed Locations, modelAsset persistence, and set-piece tokens', async () => {
    const castleWall = classifyModelForVTT('medieval/Castle_Wall_01.obj', {
        format: 'obj',
        triangles: 76,
        mtllib: 'Castle_Wall_01.mtl',
        bounds: { size: [0.5, 1.1, 3.0] }
    });
    assert.equal(castleWall.vttRole, 'set-piece');
    assert.equal(castleWall.themeTags, undefined);
    assert.ok(castleWall.tags.genres.includes('fantasy'));
    assert.ok(castleWall.tags.genres.includes('dark-fantasy'));
    assert.ok(castleWall.tags.genres.includes('gothic-horror'));
    assert.ok(castleWall.tags.eras.includes('medieval'));
    assert.ok(castleWall.tags.scopes.includes('location'));
    assert.ok(castleWall.tags.types.includes('locations'));
    assert.ok(castleWall.tags.facets.includes('Burden'));
    assert.ok(castleWall.tags.data.includes('fortress'));
    assert.ok(castleWall.tags.geometry >= 1 && castleWall.tags.geometry <= 13);
    assert.equal(castleWall.mtlPath, '/data/models/medieval/Castle_Wall_01.mtl');
    assert.equal(castleWall.suggestedScale, 0.8); // 2.4 / 3.0
    assert.equal(castleWall.vttReady, true);

    const fakeCatalog = {
        items: {
            wall_a: {
                id: 'wall_a',
                name: 'Castle_Wall_01',
                relativePath: 'medieval/Castle_Wall_01.obj',
                path: '/data/models/medieval/Castle_Wall_01.obj',
                fingerprint: { digest: 'd1' },
                metrics: { format: 'obj', triangles: 76 },
                tags: castleWall.tags,
                vtt: castleWall
            },
            wall_dup: {
                id: 'wall_dup',
                name: 'Castle_Wall_01 Copy',
                relativePath: 'medieval/Castle_Wall_01_dup.obj',
                path: '/data/models/medieval/Castle_Wall_01_dup.obj',
                fingerprint: { digest: 'd1' },
                metrics: { format: 'obj', triangles: 76 },
                tags: castleWall.tags,
                vtt: castleWall
            },
            station_floor: {
                id: 'station_floor',
                name: 'balcony-floor',
                relativePath: 'station/balcony-floor.obj',
                path: '/data/models/station/balcony-floor.obj',
                fingerprint: { digest: 'd2' },
                metrics: { format: 'obj', triangles: 88 },
                vtt: classifyModelForVTT('station/balcony-floor.obj', { format: 'obj', triangles: 88 })
            }
        }
    };

    const castlePlacements = selectCatalogSetPiecesForLocation('vampire-castle', fakeCatalog, { width: 20, height: 20, maxProps: 6 });
    assert.equal(castlePlacements.length, 6);
    for (const p of castlePlacements) {
        assert.equal(p.assetId, 'wall_a');
        assert.equal(p.incarna, 'Burden');
        assert.ok(p.tags.genres.includes('gothic-horror'));
        assert.ok(Math.hypot(p.position.x, p.position.z) > 5);
    }
    assert.deepEqual(selectCatalogSetPiecesForLocation('flat-grid', fakeCatalog), []);

    // T13SessionVTT persists valid modelAsset across snapshot round-trip and rejects javascript: URLs
    const session = new T13Session({ sessionId: 'vtt-models', refereeId: 'ref-1' });
    const spawnRes = session.dispatch({
        id: 'spawn-wall-1',
        sessionId: 'vtt-models',
        actorId: 'ref-1',
        type: 'VTT:SpawnToken',
        payload: {
            id: 'set-wall-1',
            name: 'Castle Wall',
            tokenType: 'terrain',
            allegiance: 'prop',
            modelAsset: {
                assetId: 'wall_a',
                modelUrl: '/data/models/medieval/Castle_Wall_01.obj',
                mtlUrl: '/data/models/medieval/Castle_Wall_01.mtl',
                format: 'obj',
                targetSize: 2.4,
                isSetDecoration: true
            }
        }
    });
    assert.equal(spawnRes.ok, true);
    const snap = session.snapshot();
    const restored = T13Session.fromSnapshot(snap);
    assert.equal(restored.getProjection('ref-1').table.tokens['set-wall-1'].modelAsset.mtlUrl, '/data/models/medieval/Castle_Wall_01.mtl');

    const badRes = session.dispatch({
        id: 'spawn-bad-model',
        sessionId: 'vtt-models',
        actorId: 'ref-1',
        type: 'VTT:SpawnToken',
        payload: {
            id: 'bad-1',
            tokenType: 'prop',
            modelAsset: { modelUrl: 'javascript:alert(1)' }
        }
    });
    assert.equal(badRes.ok, false);

    // VTTTokenBuilder builds headless MeshLambertMaterial fallback & hides miniature base ring for set decorations
    const tok = await buildVttToken(spawnRes.result.token);
    const base = tok.getObjectByName('vtt-token-base');
    assert.equal(base.visible, false);
    disposeVttToken(tok);

    // VTTBoardController autoDressEnvironmentFromCatalog mounts placements cleanly
    const board = new VTTBoardController();
    board.setModelCatalog(fakeCatalog);
    const dressed = await board.autoDressEnvironmentFromCatalog('vampire-castle', { enabled: true, maxProps: 4 });
    assert.equal(dressed.appliedCount, 4);
    assert.equal(board.environmentGroup.children[0].name, 'vtt-env-catalog-dressed');
    assert.equal(board.environmentGroup.children[0].children.length, 4);
    board.dispose();
    clearModelAssetCache();
});

test('Stage 6.3b T13TagTaxonomy hierarchical matching, CodexLibrarian filtering, geometry resonance, and custom Location auto-dressing', () => {
    assert.equal(CANONICAL_FACETS.length, 24);

    // Cleans legacy leading apostrophe typo on High Fantasy (id 25) without mutating JSON
    const highFantasy = resolveTaxonomyTerm('genres', "'High Fantasy");
    assert.equal(highFantasy?.id, '25');
    assert.equal(highFantasy?.name, 'High Fantasy');
    assert.equal(highFantasy?.slug, 'high-fantasy');

    // Hierarchy-aware matching across Genres, Eras, Scopes, Types, Facets
    const darkGothicEntity = {
        tags: {
            genres: ['dark-fantasy', 'gothic-horror'],
            eras: ['human-space'],
            scopes: ['multi'],
            types: ['locations'],
            facets: ['Miasma', 'Burden'],
            geometry: computeNominativeGeometry('Obsidian Keep')
        }
    };
    assert.equal(matchesT13TagFilter(darkGothicEntity, { genre: 'fantasy' }), true);
    assert.equal(matchesT13TagFilter(darkGothicEntity, { genre: 'horror' }), true);
    assert.equal(matchesT13TagFilter(darkGothicEntity, { genre: 'sci-fi' }), false);
    assert.equal(matchesT13TagFilter(darkGothicEntity, { era: 'future' }), true);
    assert.equal(matchesT13TagFilter(darkGothicEntity, { facet: 'Miasma' }), true);
    assert.equal(matchesT13TagFilter(darkGothicEntity, { scope: 'limited' }), true);
    assert.equal(matchesT13TagFilter(darkGothicEntity, { scope: 'omni' }), false);

    // Universal wildcards (T13 Core, Timeless, Omniversal)
    const universalEntity = { tags: { genres: ['core'], eras: ['timeless'], scopes: ['omni'], facets: ['Craft'] } };
    assert.equal(matchesT13TagFilter(universalEntity, { genre: 'space-opera', era: 'medieval', scope: 'location' }), true);

    // CodexLibrarian delegates cleanly to T13TagTaxonomy
    const librarian = new CodexLibrarian({ getData: async () => null });
    assert.equal(librarian.matchesFilter(darkGothicEntity, { genre: ['Fantasy'] }), true);
    assert.equal(librarian.matchesFilter(darkGothicEntity, { genre: ['Sci-Fi'] }), false);

    // Scope exclusion ('dev' excluded unless explicitly allowed) and Nominative Geometry resonance
    const devAffinity = scoreT13TagAffinity(
        { genres: ['xp'], eras: ['unknown'], scopes: ['dev'], facets: ['Wyrd'] },
        { genres: ['sci-fi'], eras: ['future'], facets: ['Wyrd'] }
    );
    assert.equal(devAffinity.eligible, false);

    const sameGeo = computeNominativeGeometry('Orbital Spire');
    const resMatched = scoreT13TagAffinity(
        { genres: ['space-opera'], eras: ['human-space'], scopes: ['multi'], facets: ['Trial'], geometry: sameGeo },
        { genres: ['sci-fi'], eras: ['future'], facets: ['Trial'], geometry: sameGeo }
    );
    const resDiff = scoreT13TagAffinity(
        { genres: ['space-opera'], eras: ['human-space'], scopes: ['multi'], facets: ['Trial'], geometry: (sameGeo % 13) + 1 },
        { genres: ['sci-fi'], eras: ['future'], facets: ['Trial'], geometry: sameGeo }
    );
    assert.equal(resMatched.eligible, true);
    assert.ok(resMatched.score > resDiff.score);

    // Custom Location Descendant with canonical T13 tags auto-dresses even with flat-grid preset
    const stationCorridor = classifyModelForVTT('station/corridor.obj', { format: 'obj', triangles: 120 });
    const devBall = classifyModelForVTT('ball/sphere.glb', { format: 'glb', triangles: 64 });
    const customLoc = {
        id: 'loc_orbital_dock',
        name: 'Orbital Spire',
        environmentPreset: 'flat-grid',
        tags: { genres: ['space-opera'], eras: ['human-space'], scopes: ['location'], types: ['locations'], facets: ['Trial', 'Yonder'], data: ['station'] }
    };
    const placements = selectCatalogSetPiecesForLocation(customLoc, {
        items: {
            dev_ball: { id: 'dev_ball', name: 'sphere', relativePath: 'ball/sphere.glb', path: '/data/models/ball/sphere.glb', fingerprint: { digest: 'dev1' }, metrics: { format: 'glb' }, tags: devBall.tags, vtt: devBall },
            corr: { id: 'corr', name: 'corridor', relativePath: 'station/corridor.obj', path: '/data/models/station/corridor.obj', fingerprint: { digest: 'st1' }, metrics: { format: 'obj' }, tags: stationCorridor.tags, vtt: stationCorridor }
        }
    }, { maxProps: 3 });
    assert.equal(placements.length, 3);
    assert.equal(placements[0].assetId, 'corr');
});
