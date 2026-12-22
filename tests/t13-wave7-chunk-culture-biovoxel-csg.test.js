import test from 'node:test';
import assert from 'node:assert/strict';

import { PlanetSurfaceGenerator } from '../src/t13ne/procgen/planet/PlanetSurfaceGenerator.js';
import { ChunkErosionStreamer } from '../src/t13ne/procgen/planet/ChunkErosionStreamer.js';
import {
    realizeCulturalLexicon,
    realizeArchitecturalAffordances
} from '../src/t13ne/procgen/culture/CulturalArtifactRealizer.js';
import { BuildingGenerator } from '../src/t13ne/procgen/planet/BuildingGenerator.js';
import {
    SparseVoxelOctree,
    greedyMeshVoxelChunk,
    dualContourSDFGrid
} from '../src/t13ne/procgen/biosphere/BioVoxelSVOMesher.js';
import {
    smin,
    chamferUnion,
    SOCKET_SDF_PRIMITIVES,
    assembleCSGSDFBody
} from '../src/t13ne/procgen/biosphere/CSGSDFBodyAssembler.js';
import { TYPED_MORPHOLOGY_SOCKETS } from '../src/t13ne/procgen/biosphere/AdaptiveRadiationCompiler.js';
import { SurfaceSynth } from '../src/t13ne/procgen/uhpp/SurfaceSynth.js';

test('1. ChunkErosionStreamer & PlanetSurfaceGenerator.streamChunkHeightfield are deterministic with LRU cache and fluid tags', () => {
    const surface = new PlanetSurfaceGenerator({
        seed: 'wave7-planet',
        hydrosphere: { fluidType: 'methane' }
    });

    const chunkA = surface.streamChunkHeightfield(1, -2, { resolution: 9, chunkSize: 16 });
    const chunkB = surface.streamChunkHeightfield(1, -2, { resolution: 9, chunkSize: 16 });
    assert.strictEqual(chunkA, chunkB, 'Repeated chunk stream should hit LRU cache');
    assert.equal(chunkA.heights.length, 81);
    assert.equal(chunkA.fluidType, 'methane');

    const streamer = new ChunkErosionStreamer({ maxChunks: 2, resolution: 5, chunkSize: 8 });
    streamer.streamChunk(surface, 0, 0);
    streamer.streamChunk(surface, 1, 0);
    streamer.streamChunk(surface, 2, 0);
    assert.equal(streamer.cache.size, 2, 'LRU cache should evict oldest chunk when maxChunks=2');
});

test('2. CulturalArtifactRealizer produces deterministic lexicon & architectural affordances wired into BuildingGenerator', () => {
    const state = {
        seed: 'wave7-culture',
        polityId: 'khor-7',
        tau: 0.85,
        alpha: 0.5,
        gematriaH: 0.78,
        tradeLingua: true,
        gravityG: 1.8,
        pressureAtm: 0.2,
        speciesLocomotion: 'avian',
        sensoryModalities: ['em', 'piezo']
    };

    const lex1 = realizeCulturalLexicon(state);
    const lex2 = realizeCulturalLexicon(state);
    assert.equal(lex1.generatePlaceName('harbor'), lex2.generatePlaceName('harbor'));
    assert.ok(lex1.generatePolityTerm('council').length > 3);
    assert.ok(lex1.generateLegalIdiom('transit').includes('-'));

    const aff = realizeArchitecturalAffordances(state, { id: 'b-1', size: { x: 10, y: 8, z: 10 } });
    assert.equal(aff.airlock.type, 'pressure_dome');
    assert.equal(aff.ingress, 'perches');
    assert.ok(aff.symmetryOrder >= 3 && aff.symmetryOrder <= 13);
    assert.equal(aff.beacons.length, 2);
    assert.ok(aff.sockets.length >= 2);

    const surface = new PlanetSurfaceGenerator({ seed: 'wave7-bldg' });
    const bGen = new BuildingGenerator({ seed: 'wave7-bldg', seeds: [0.1, 0.2, 0.3, 0.4] });
    const bldg = bGen.generateBuilding(12, 18, surface, 'settlement', 0, {
        culturalAffordances: true,
        culturalState: state
    });
    assert.ok(bldg.affordances, 'BuildingGenerator should attach affordances when requested');
    assert.equal(bldg.affordances.ingress, 'perches');
});

test('3. BioVoxelSVOMesher, CSGSDFBodyAssembler, and SurfaceSynth GREEDY_MESH / DUAL_CONTOURING', async () => {
    const svo = new SparseVoxelOctree({ voxelScale: 0.05, maxDepth: 4 });
    const vol = svo.evaluateSDF((x, y, z) => Math.hypot(x - 0.4, y - 0.4, z - 0.4) - 0.25);
    assert.ok(vol.occupiedVoxels > 0);
    assert.ok(svo.getDirtyChunks().length > 0);
    const mip = svo.downsampleMip(1);
    assert.equal(mip.dims.x, 8);

    const dims = { x: 8, y: 8, z: 8 };
    const grid = new Float32Array(8 * 8 * 8);
    for (let z = 2; z <= 5; z++) {
        for (let y = 2; y <= 5; y++) {
            for (let x = 2; x <= 5; x++) {
                grid[(z * 8 + y) * 8 + x] = 1;
            }
        }
    }

    const greedy = greedyMeshVoxelChunk(grid, dims);
    assert.equal(greedy.quadCount, 6, 'Solid 4x4x4 cube should merge into 6 coplanar quads');
    assert.equal(greedy.triangleCount, 12);

    const dc = dualContourSDFGrid((x, y, z) => Math.hypot(x - 3.5, y - 3.5, z - 3.5) - 2.1, dims);
    assert.ok(dc.vertexCount > 0 && dc.triangleCount > 0, 'Dual contouring should extract manifold triangles');

    const synth = new SurfaceSynth();
    const greedyCtx = await synth.execute({ grid, gridDimensions: dims, surfaceMethod: 'GREEDY_MESH' });
    assert.ok(greedyCtx.mesh && greedyCtx.mesh.geometry.attributes.position.count > 0);

    const dcCtx = await synth.execute({ grid, gridDimensions: dims, surfaceMethod: 'DUAL_CONTOURING' });
    assert.ok(dcCtx.mesh && dcCtx.mesh.geometry.attributes.position.count > 0);

    for (const socket of TYPED_MORPHOLOGY_SOCKETS) {
        assert.ok(SOCKET_SDF_PRIMITIVES[socket], `Missing SDF primitive mapping for ${socket}`);
    }
    assert.ok(smin(0.1, 0.2, 0.2) < 0.1);
    assert.ok(Number.isFinite(chamferUnion(0.1, 0.2, 0.04)));

    const mollusc = assembleCSGSDFBody({
        clade: 'mollusc',
        sockets: [
            { type: 'SENSORY_BRAIN', position: [0, 0.4, 0] },
            { type: 'MANIPULATOR_TENTACLE', position: [0.2, 0.1, 0] }
        ]
    });
    assert.equal(mollusc.blendMode, 'smin');
    assert.ok(mollusc.evaluateSDF(0, 0.4, 0) < 0);

    const arthropod = assembleCSGSDFBody({
        clade: 'arthropod',
        sockets: [
            { type: 'ORIFICE_MANDIBLE', position: [0, 0.3, 0.2] },
            { type: 'LOCOMOTION_FOOT', position: [0.25, 0, 0] }
        ]
    });
    assert.equal(arthropod.blendMode, 'chamfer');
    assert.equal(arthropod.parts[0].muscleTag, 'cheliceral_closer');
});
