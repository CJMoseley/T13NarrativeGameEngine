import * as THREE from 'three';
import Logger from '../core/Logger.js';
import { createCloudTexture, createLiquidTexture, createProceduralTexture } from '../procgen/ProceduralTexture.js';
import { createMaterialSkin, createCultureBuildingSkin } from '../procgen/skin/MaterialSkins.js';
import { buildLOD } from '../procgen/lod/LODPolicy.js';
import { DODInstancePool } from './DODInstancePool.js';
import { RENDER_PIPELINE_PRESETS } from './RenderStyleManager.js';
import { computeInternalResolution } from './UnifiedRenderPipeline.js';
import { NodeBasedRenderEngine } from './NodeBasedRenderEngine.js';

const BIOME_COLORS = {
    ocean: [0x1c6681, 0x477a43, 0xc5c18d],
    ice: [0x8fa9bd, 0xe4f1f5, 0x9f7ca9],
    volcanic: [0x171719, 0x4c2721, 0xd64b16],
    desert: [0xb87932, 0xddac55, 0xefe1a0],
    barren: [0x433c42, 0x776f68, 0xa68c79],
    terrestrial: [0x355b36, 0x6f853c, 0xb9a76d],
    enchanted_forest: [0x1d4d3e, 0x2e8b57, 0x98fb98],
    crystal_wastes: [0x3b2d54, 0x7b5ea7, 0xd4b2ff],
    fungal_mire: [0x2f2235, 0x6b3fa0, 0xd96b98],
    floating_isles: [0x3a6b7c, 0x64a6bd, 0xd8f3dc],
    bioluminescent_jungle: [0x0f292f, 0x14967f, 0x52ffb8],
    neon_savanna: [0x2b193d, 0x9e3b8a, 0xff9f1c],
    obsidian_spires: [0x121016, 0x2d243b, 0x9d4edd],
    acid_marsh: [0x283618, 0x606c38, 0xb5e48c],
    eldritch_void: [0x10002b, 0x3c096c, 0xc77dff],
    astral_desert: [0x3c1642, 0x893168, 0xf4a261],
    cyber_tundra: [0x1b263b, 0x415a77, 0x00f5d4],
    coral_steppe: [0x3d348b, 0xf35b04, 0xf7b801]
};

const ROCK_SKIN_CONFIG = {
    boulder: { materialId: 'stone', color: 0x6e5e4e, skinKind: 'speckle' },
    stone: { materialId: 'stone', color: 0x66584b, skinKind: 'blocks' },
    sandstone: { materialId: 'stone', color: 0x9c583e, skinKind: 'speckle' },
    gritstone: { materialId: 'stone', color: 0xa67e4e, skinKind: 'blocks' },
    slate: { materialId: 'stone', color: 0x3e434c, skinKind: 'blocks' },
    granite: { materialId: 'stone', color: 0x8a675a, skinKind: 'speckle' },
    fieldstone: { materialId: 'stone', color: 0x695947, skinKind: 'speckle' },
    limestone: { materialId: 'stone', color: 0x9c9280, skinKind: 'blocks' },
    ore: { materialId: 'iron', color: 0x875341, skinKind: 'hammered' },
    crystal: { materialId: 'focusCrystal', color: 0x887bc1, skinKind: 'glassy' },
    basalt: { materialId: 'stone', color: 0x2f3136, skinKind: 'speckle' },
    obsidian: { materialId: 'obsidian', color: 0x1e1a25, skinKind: 'glassy' },
    scoria: { materialId: 'clay', color: 0x56352f, skinKind: 'speckle' },
    ice: { materialId: 'glass', color: 0xbadff0, skinKind: 'glassy' }
};

function _mergeBufferGeometries(geos) {
    if (!geos || geos.length === 0) return null;
    const valid = geos.filter(g => g && g.attributes?.position);
    if (valid.length === 0) return null;
    const nonIndexed = valid.map(g => (g.index ? g.toNonIndexed() : g));
    let totalVerts = 0;
    for (const g of nonIndexed) totalVerts += g.attributes.position.count;
    const hasColor = nonIndexed.some(g => g.attributes?.color);
    const positions = new Float32Array(totalVerts * 3);
    const normals = new Float32Array(totalVerts * 3);
    const uvs = new Float32Array(totalVerts * 2);
    const colors = hasColor ? new Float32Array(totalVerts * 3) : null;
    if (colors) colors.fill(1.0);
    let offset = 0;
    for (const g of nonIndexed) {
        const pos = g.attributes.position;
        const count = pos.count;
        positions.set(pos.array, offset * 3);
        if (g.attributes.normal) {
            normals.set(g.attributes.normal.array, offset * 3);
        }
        if (g.attributes.uv) {
            uvs.set(g.attributes.uv.array, offset * 2);
        }
        if (colors && g.attributes.color) {
            colors.set(g.attributes.color.array, offset * 3);
        }
        offset += count;
    }
    const merged = new THREE.BufferGeometry();
    merged.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    merged.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
    merged.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    if (colors) {
        merged.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    }
    return merged;
}

export class PlanetaryRenderer {
    constructor(scene) {
        this.scene = scene;
        this.hasRendered = false;
        this.root = new THREE.Group();
        this.root.name = 'procedural-planet-surface';
        this.animatedLiquids = [];
        this._terrainGrid = null;
        this._elapsedTime = 0;
        this.dodPool = new DODInstancePool();
        this.dodPool.initWasm();
        this.activePipelinePreset = 'PAINTERLY_540P';
        Logger.message('PlanetaryRenderer initialized.');
    }

    applyRenderPipelinePreset(presetId, options = {}) {
        const preset = RENDER_PIPELINE_PRESETS[presetId] || RENDER_PIPELINE_PRESETS.PAINTERLY_540P;
        this.activePipelinePreset = preset.id;
        if (!this.nodeRenderEngine) {
            this.nodeRenderEngine = new NodeBasedRenderEngine({ scene: this.scene, presetKey: preset.id });
        } else {
            this.nodeRenderEngine.loadPreset(preset.id);
        }
        const resolution = computeInternalResolution(options.width || 1920, options.height || 1080, preset.id);
        return {
            ok: Boolean(RENDER_PIPELINE_PRESETS[presetId]),
            preset,
            resolution,
            diagnostics: this.nodeRenderEngine.getDiagnostics()
        };
    }

    /**
     * Exact piecewise-linear barycentric height of the rendered Three.js PlaneGeometry terrain triangle at (x, z).
     * Guarantees that roads, field walls, field surfaces, and buildings map 100% flush onto the visible mesh triangles.
     */
    getSurfaceHeight(x, z, environment = null) {
        const g = this._terrainGrid;
        if (g) {
            const half = g.size * 0.5;
            if (x >= -half && x <= half && z >= -half && z <= half) {
                const step = g.size / g.segments;
                const gx = Math.max(0, Math.min(g.segments - 1e-6, (x + half) / step));
                const gz = Math.max(0, Math.min(g.segments - 1e-6, (z + half) / step));
                const ix = Math.floor(gx);
                const iz = Math.floor(gz);
                const fx = gx - ix;
                const fz = gz - iz;
                const stride = g.segments + 1;
                const yA = g.heights[iz * stride + ix];
                const yD = g.heights[iz * stride + (ix + 1)];
                const yB = g.heights[(iz + 1) * stride + ix];
                const yC = g.heights[(iz + 1) * stride + (ix + 1)];
                if (fx + fz <= 1) {
                    return yA + fx * (yD - yA) + fz * (yB - yA);
                }
                return yC + (1 - fx) * (yB - yC) + (1 - fz) * (yD - yC);
            }
        }
        return environment?.getTerrainHeight ? environment.getTerrainHeight(x, z) : 0;
    }

    render(environment) {
        if (this.hasRendered) return this.root;
        this._environment = environment;
        this._closeUpGrass = null;
        this.root.clear();
        this.scene.add(this.root);
        this.renderTerrain(environment);
        this.renderVegetation(environment);
        this.renderGroundFlora(environment);
        this.renderClutter(environment);
        this.renderBuildings(environment);
        this.renderPaths(environment);
        this.renderFieldBoundaries(environment);
        this.renderRocks(environment);
        this.renderHydrology(environment);
        this.renderPointsOfInterest(environment);
        this.renderAtmosphere(environment);
        this.hasRendered = true;
        Logger.message('PlanetaryRenderer: Full procedural surface render complete.');
        return this.root;
    }

    update(deltaSeconds, options = {}) {
        const budget = options?.budget || options?.governor?.getBudget?.() || null;
        if (budget && budget.ambientSceneryAnimations === false) {
            return;
        }
        this._elapsedTime += deltaSeconds;
        this.dodPool?.updateAll(options?.camera?.position || null, this._elapsedTime);
        this._updateCloseUpGrass(options?.camera || null, options?.target || null, this._elapsedTime);
        for (const liquid of this.animatedLiquids) {
            if (liquid.uniforms?.uTime) {
                liquid.uniforms.uTime.value += deltaSeconds * (liquid.speed || 1);
            } else if (liquid.map) {
                liquid.map.offset.x = (liquid.map.offset.x + deltaSeconds * liquid.speed) % 1;
                liquid.map.offset.y = (liquid.map.offset.y + deltaSeconds * liquid.speed * 0.37) % 1;
            }
        }
        for (const cloud of this.root.children) {
            if (cloud.userData.cloudLayer) cloud.rotation.y += deltaSeconds * 0.008;
        }
    }

    renderTerrain(environment) {
        const size = environment.generator.worldSize;
        const segments = 96;
        const geometry = new THREE.PlaneGeometry(size, size, segments, segments);
        geometry.rotateX(-Math.PI / 2);
        const position = geometry.attributes.position;
        const biomeName = environment.generator.biome.name;
        const worldClass = environment.generator.biome.worldClass || 'earth';
        const palette = BIOME_COLORS[biomeName] || BIOME_COLORS.terrestrial;
        const waterLevel = environment.generator.waterLevel;
        const step = size / segments;

        const isTemperateTerrestrial = worldClass === 'earth' && biomeName === 'terrestrial';
        const LAND_USE_COLORS = isTemperateTerrestrial ? {
            water: 0x5a8941,
            lake: 0x5a8941,
            river: 0x5a8941,
            beach: 0x7d8f4f,
            wetland: 0x4e7845,
            plains: 0x689447,
            farmland: 0x759646,
            meadow: 0x628e43,
            scrub: 0x77834c,
            desert: 0x7d8f4f,
            salt_flat: 0x7d8f4f,
            tundra: 0x747e52,
            forest: 0x3d6834,
            rainforest: 0x31592d,
            valley: 0x56823e,
            foothills: 0x677c48,
            uplands: 0x6d754a,
            cliff: 0x725f4c,
            mountain: 0x6a6155,
            settlement: 0x768254
        } : {
            water: 0x546e7a,
            lake: 0x5c7a82,
            river: 0x628388,
            beach: 0xe6d3a3,
            wetland: 0x4d7358,
            plains: 0x76a853,
            farmland: 0xa8b85c,
            meadow: 0x6ea34f,
            scrub: 0x8e9357,
            desert: 0xdcb76e,
            salt_flat: 0xe8e6dc,
            tundra: 0x8f9d8c,
            forest: 0x3e7a3d,
            rainforest: 0x2d6636,
            valley: 0x5e8c49,
            foothills: 0x6b8254,
            uplands: 0x6f754d,
            cliff: 0x7d624c,
            mountain: 0x6c6356,
            settlement: 0x8f826d
        };

        // Precompute building flat terraces (including full wing extents + 1 grid-step margin)
        // so rendered PlaneGeometry triangles under every building are 100% level
        const allBuildings = [
            ...(environment.buildings || []),
            ...((environment.settlementLayouts || []).flatMap(s => s.buildings || []))
        ];
        const buildingTerraces = [];
        for (const b of allBuildings) {
            if (!b?.position || b.flattenGround === false) continue;
            const bx = b.position.x;
            const bz = b.position.z;
            const by = environment.getTerrainHeight(bx, bz);
            if (by <= waterLevel + 0.6) continue;
            let maxHX = (b.size?.x || 6) * 0.5;
            let maxHZ = (b.size?.z || 6) * 0.5;
            for (const w of b.wings || []) {
                maxHX = Math.max(maxHX, Math.abs(w.offsetX || 0) + (w.width || 4) * 0.5);
                maxHZ = Math.max(maxHZ, Math.abs(w.offsetZ || 0) + (w.depth || 4) * 0.5);
            }
            const rot = b.rotation || 0;
            buildingTerraces.push({
                bx,
                bz,
                padY: by,
                cosR: Math.cos(rot),
                sinR: Math.sin(rot),
                coreX: maxHX + step * 1.08,
                coreZ: maxHZ + step * 1.08,
                outerX: maxHX + step * 2.15,
                outerZ: maxHZ + step * 2.15
            });
        }

        const rivers = (environment.generator.features || []).filter(f => f.type === 'river' && Array.isArray(f.points) && f.points.length >= 2);
        const lakes = (environment.generator.features || []).filter(f => f.type === 'lake');
        const gridHeights = new Float32Array(position.count);

        for (let i = 0; i < position.count; i++) {
            const x = position.getX(i);
            const z = position.getZ(i);
            let height = environment.getTerrainHeight(x, z);

            // Enforce flat mesh vertices across every building footprint + 1 grid-step margin
            for (const t of buildingTerraces) {
                if (Math.abs(x - t.bx) > t.outerX + t.outerZ || Math.abs(z - t.bz) > t.outerX + t.outerZ) continue;
                const dx = x - t.bx;
                const dz = z - t.bz;
                const lx = Math.abs(dx * t.cosR - dz * t.sinR);
                const lz = Math.abs(dx * t.sinR + dz * t.cosR);
                if (lx <= t.coreX && lz <= t.coreZ) {
                    height = t.padY;
                    break;
                } else if (lx < t.outerX && lz < t.outerZ) {
                    const fx = Math.max(0, (lx - t.coreX) / Math.max(0.01, t.outerX - t.coreX));
                    const fz = Math.max(0, (lz - t.coreZ) / Math.max(0.01, t.outerZ - t.coreZ));
                    const f = Math.min(1, Math.max(fx, fz));
                    const s = f * f * (3 - 2 * f);
                    height = t.padY * (1 - s) + height * s;
                }
            }

            // Guarantee mesh vertices inside riverbeds stay depressed below waterY
            for (const river of rivers) {
                const bedR = Math.max((river.width ?? 3) * 0.65, 2.8) + step * 0.25;
                const pts = river.points;
                let bestDist = Infinity;
                let bestWaterY = waterLevel;
                for (let r = 0; r < pts.length - 1; r++) {
                    const a = pts[r];
                    const b = pts[r + 1];
                    const sdx = b.x - a.x;
                    const sdz = b.z - a.z;
                    const lenSq = sdx * sdx + sdz * sdz;
                    const t = lenSq > 0 ? Math.max(0, Math.min(1, ((x - a.x) * sdx + (z - a.z) * sdz) / lenSq)) : 0;
                    const dist = Math.hypot(x - (a.x + sdx * t), z - (a.z + sdz * t));
                    if (dist < bestDist) {
                        bestDist = dist;
                        bestWaterY = (a.y ?? waterLevel) + ((b.y ?? waterLevel) - (a.y ?? waterLevel)) * t - 0.35;
                    }
                }
                if (bestDist < bedR) {
                    height = Math.min(height, bestWaterY - 1.25);
                }
            }

            // Guarantee mesh vertices inside lake basins stay depressed below lake.level
            for (const lake of lakes) {
                const dx = (x - lake.x) / (lake.radiusX || 1);
                const dz = (z - lake.z) / (lake.radiusZ || 1);
                if (Math.hypot(dx, dz) < 1.05) {
                    height = Math.min(height, (lake.level ?? waterLevel) - 2.0);
                }
            }

            position.setY(i, height);
            gridHeights[i] = height;
        }
        this._terrainGrid = { size, segments, heights: gridHeights };
        const whiteColors = new Float32Array(position.count * 3);
        whiteColors.fill(1.0);
        geometry.setAttribute('color', new THREE.BufferAttribute(whiteColors, 3));
        geometry.computeVertexNormals();
        const detailTex = this._createBotanicalTurfDetailTexture(environment.generator.seed);
        if (detailTex) {
            detailTex.repeat.set(160, 160);
        }
        const worldAlbedoTex = this._createTerrainAlbedoTexture(environment, LAND_USE_COLORS, palette, worldClass, biomeName);
        const material = new THREE.MeshLambertMaterial({
            map: worldAlbedoTex,
            vertexColors: true,
            flatShading: false
        });
        if (detailTex) {
            material.onBeforeCompile = (shader) => {
                shader.uniforms.uDetailMap = { value: detailTex };
                shader.uniforms.uDetailScale = { value: 160.0 };
                shader.fragmentShader = `uniform sampler2D uDetailMap;\nuniform float uDetailScale;\n` + shader.fragmentShader;
                shader.fragmentShader = shader.fragmentShader.replace(
                    '#include <map_fragment>',
                    `#include <map_fragment>
                    #ifdef USE_MAP
                        diffuseColor.rgb *= texture2D(uDetailMap, vMapUv * uDetailScale).rgb;
                    #endif`
                );
            };
            material.customProgramCacheKey = () => 'terrain-albedo-detail';
        }
        const mesh = new THREE.Mesh(geometry, material);
        mesh.name = 'terrain';
        mesh.userData.isTerrain = true;
        mesh.receiveShadow = true;
        this.root.add(mesh);

        // Outer continuous terrain horizon skirt so land extends into the fog with no hard square edge
        const outerSize = size * 3.0;
        const outerGeo = new THREE.PlaneGeometry(outerSize, outerSize, 48, 48);
        outerGeo.rotateX(-Math.PI / 2);
        const outerPos = outerGeo.attributes.position;
        const outerColors = [];
        const halfInner = size * 0.48;
        const pCol0 = new THREE.Color(isTemperateTerrestrial ? 0x5c8a42 : palette[0]);
        const pCol1 = new THREE.Color(isTemperateTerrestrial ? 0x677c48 : palette[1]);
        const pCol2 = new THREE.Color(isTemperateTerrestrial ? 0x6a6155 : palette[2]);
        for (let i = 0; i < outerPos.count; i++) {
            let ox = outerPos.getX(i);
            let oz = outerPos.getZ(i);
            if (Math.abs(ox) >= size * 0.45 && Math.abs(ox) <= size * 0.55) {
                ox = Math.sign(ox) * size * 0.5;
                outerPos.setX(i, ox);
            }
            if (Math.abs(oz) >= size * 0.45 && Math.abs(oz) <= size * 0.55) {
                oz = Math.sign(oz) * size * 0.5;
                outerPos.setZ(i, oz);
            }
            let oy = environment.getTerrainHeight(ox, oz);
            if (Math.abs(ox) < size * 0.48 && Math.abs(oz) < size * 0.48) {
                oy -= 60;
            }
            outerPos.setY(i, oy);
            const normalized = Math.max(0, Math.min(1, (oy - waterLevel + 10) / 50));
            const c = normalized < 0.5
                ? pCol0.clone().lerp(pCol1, normalized * 2)
                : pCol1.clone().lerp(pCol2, (normalized - 0.5) * 2);
            outerColors.push(c.r, c.g, c.b);
        }
        const outerIdx = outerGeo.getIndex();
        if (outerIdx) {
            const oldArr = outerIdx.array;
            const filtered = [];
            const cutHalf = size * 0.495;
            for (let i = 0; i < oldArr.length; i += 3) {
                const a = oldArr[i], b = oldArr[i + 1], c = oldArr[i + 2];
                const cx = (outerPos.getX(a) + outerPos.getX(b) + outerPos.getX(c)) / 3;
                const cz = (outerPos.getZ(a) + outerPos.getZ(b) + outerPos.getZ(c)) / 3;
                if (!(Math.abs(cx) < cutHalf && Math.abs(cz) < cutHalf)) {
                    filtered.push(a, b, c);
                }
            }
            outerGeo.setIndex(filtered);
        }
        outerGeo.setAttribute('color', new THREE.Float32BufferAttribute(outerColors, 3));
        outerGeo.computeVertexNormals();
        const outerMaterial = new THREE.MeshLambertMaterial({
            vertexColors: true,
            map: detailTex || null,
            flatShading: false
        });
        const outerMesh = new THREE.Mesh(outerGeo, outerMaterial);
        outerMesh.name = 'terrain-horizon';
        outerMesh.receiveShadow = true;
        this.root.add(outerMesh);
    }

    _createTerrainAlbedoTexture(environment, landUseColors, palette, worldClass, biomeName) {
        const texSize = 512;
        const data = new Uint8Array(texSize * texSize * 4);
        const size = environment.generator.worldSize;
        const waterLevel = environment.generator.waterLevel;
        const landUseGrid = environment.landUseGrid;
        const hasOcean = Boolean(environment.generator.biome.hasOcean);
        const grid = this._terrainGrid;
        const stride = grid.segments + 1;

        const smoothstep = (e0, e1, x) => {
            const t = Math.max(0, Math.min(1, (x - e0) / Math.max(1e-5, e1 - e0)));
            return t * t * (3 - 2 * t);
        };

        const sampleGridH = (wx, wz) => {
            const fx = Math.max(0, Math.min(grid.segments - 0.001, ((wx / size) + 0.5) * grid.segments));
            const fz = Math.max(0, Math.min(grid.segments - 0.001, ((wz / size) + 0.5) * grid.segments));
            const ix = Math.floor(fx);
            const iz = Math.floor(fz);
            const tx = fx - ix;
            const tz = fz - iz;
            const h00 = grid.heights[iz * stride + ix];
            const h10 = grid.heights[iz * stride + ix + 1];
            const h01 = grid.heights[(iz + 1) * stride + ix];
            const h11 = grid.heights[(iz + 1) * stride + ix + 1];
            return (h00 * (1 - tx) + h10 * tx) * (1 - tz) + (h01 * (1 - tx) + h11 * tx) * tz;
        };

        const p0 = new THREE.Color(palette[0]);
        const p1 = new THREE.Color(palette[1]);
        const p2 = new THREE.Color(palette[2]);
        const cSnow = new THREE.Color(0xeef2f6);
        const cShore = new THREE.Color(worldClass === 'earth' || biomeName === 'ocean' ? 0xa89b78 : palette[0]);
        const cBed = new THREE.Color(worldClass === 'earth' ? 0x536355 : palette[0]);
        const cRock = new THREE.Color();
        const cBase = new THREE.Color();
        const c00 = new THREE.Color();
        const c10 = new THREE.Color();
        const c01 = new THREE.Color();
        const c11 = new THREE.Color();

        const halfWorld = size * 0.5;
        const cellSize = landUseGrid?.cellSize || 16;
        const gridN = landUseGrid?.gridSize || 0;
        const cells = landUseGrid?.cells;
        const fallbackHex = palette[1];
        const dStep = size / grid.segments;

        for (let py = 0; py < texSize; py++) {
            const v = py / (texSize - 1);
            const z = (0.5 - v) * size;
            for (let px = 0; px < texSize; px++) {
                const u = px / (texSize - 1);
                const x = (u - 0.5) * size;

                const height = sampleGridH(x, z);
                const hx = sampleGridH(x + dStep, z);
                const hz = sampleGridH(x, z + dStep);
                const slope = Math.hypot(hx - height, hz - height) / dStep;

                const orgMacro = Math.sin(x * 0.017 + z * 0.013) * Math.cos(z * 0.019 - x * 0.011);
                const orgMed = Math.sin(x * 0.053 - z * 0.041) * Math.cos(z * 0.047 + x * 0.037);
                const orgNoise = orgMacro * 0.65 + orgMed * 0.35;

                if (worldClass === 'earth' && cells && gridN > 0) {
                    const warpX = x + Math.sin(x * 0.023 + z * 0.017) * 30 + Math.cos(z * 0.061 - x * 0.049) * 9;
                    const warpZ = z + Math.cos(z * 0.021 - x * 0.019) * 30 + Math.sin(x * 0.057 + z * 0.043) * 9;
                    const gx = Math.max(0, Math.min(gridN - 1.0001, (warpX + halfWorld) / cellSize - 0.5));
                    const gz = Math.max(0, Math.min(gridN - 1.0001, (warpZ + halfWorld) / cellSize - 0.5));
                    const ix0 = Math.floor(gx);
                    const iz0 = Math.floor(gz);
                    const ix1 = Math.min(gridN - 1, ix0 + 1);
                    const iz1 = Math.min(gridN - 1, iz0 + 1);
                    const fx = gx - ix0;
                    const fz = gz - iz0;
                    const tx = fx * fx * (3 - 2 * fx);
                    const tz = fz * fz * (3 - 2 * fz);

                    c00.setHex(landUseColors[cells[iz0][ix0]] || fallbackHex);
                    c10.setHex(landUseColors[cells[iz0][ix1]] || fallbackHex);
                    c01.setHex(landUseColors[cells[iz1][ix0]] || fallbackHex);
                    c11.setHex(landUseColors[cells[iz1][ix1]] || fallbackHex);
                    c00.lerp(c10, tx);
                    c01.lerp(c11, tx);
                    cBase.copy(c00).lerp(c01, tz);
                } else {
                    const normalized = Math.max(0, Math.min(1, (height - waterLevel + 10) / 50));
                    if (normalized < 0.5) {
                        cBase.copy(p0).lerp(p1, normalized * 2);
                    } else {
                        cBase.copy(p1).lerp(p2, (normalized - 0.5) * 2);
                    }
                }

                // Gentle organic turf mottling (±6%)
                const mottle = 1.0 + orgNoise * 0.06;
                cBase.multiplyScalar(mottle);

                const rockHex = worldClass === 'alien'
                    ? palette[1]
                    : (environment.generator.getGeologyAt?.(x, z)?.color ?? 0x7d624c);
                cRock.setHex(rockHex);

                // Smoothstep blends: exposed rock on steep slopes, high-altitude scree & alpine snow
                const rockT = smoothstep(0.42, 0.85, slope + orgNoise * 0.08);
                cBase.lerp(cRock, rockT);

                const highRockT = smoothstep(waterLevel + 28, waterLevel + 44, height + orgNoise * 4);
                cBase.lerp(worldClass === 'alien' ? p2 : cRock, highRockT);

                if (worldClass !== 'alien' && biomeName !== 'desert' && biomeName !== 'volcanic') {
                    const snowT = smoothstep(waterLevel + 48, waterLevel + 60, height + orgNoise * 5);
                    cBase.lerp(cSnow, snowT);
                }

                // Real shoreline / submerged bed only near actual water bodies
                if (height < waterLevel + 2.4 && (hasOcean || environment.generator.isInLakeOrSea?.(x, z, 4.0))) {
                    const shoreT = 1.0 - smoothstep(waterLevel - 0.2, waterLevel + 2.2, height + orgNoise * 0.35);
                    cBase.lerp(cShore, shoreT);
                    if (height < waterLevel + 0.1) {
                        const bedT = smoothstep(waterLevel + 0.1, waterLevel - 1.2, height);
                        cBase.lerp(cBed, bedT);
                    }
                } else if (environment.generator.isNearRiver?.(x, z, 5.5)) {
                    cBase.lerp(cBed, 0.55);
                }

                const idx = (py * texSize + px) * 4;
                data[idx] = Math.max(0, Math.min(255, Math.round(cBase.r * 255)));
                data[idx + 1] = Math.max(0, Math.min(255, Math.round(cBase.g * 255)));
                data[idx + 2] = Math.max(0, Math.min(255, Math.round(cBase.b * 255)));
                data[idx + 3] = 255;
            }
        }

        this._terrainAlbedoData = { data, texSize, size };
        const tex = new THREE.DataTexture(data, texSize, texSize, THREE.RGBAFormat);
        tex.wrapS = THREE.ClampToEdgeWrapping;
        tex.wrapT = THREE.ClampToEdgeWrapping;
        tex.minFilter = THREE.LinearMipmapLinearFilter;
        tex.magFilter = THREE.LinearFilter;
        tex.generateMipmaps = true;
        tex.anisotropy = 8;
        tex.needsUpdate = true;
        return tex;
    }

    _createBotanicalTurfDetailTexture(seed = 'planet') {
        const texSize = 256;
        const data = new Uint8Array(texSize * texSize * 4);
        const hSeed = ProcGenHash(`${seed}:turf`) * 100;
        for (let y = 0; y < texSize; y++) {
            for (let x = 0; x < texSize; x++) {
                // Multi-scale procedural grass blade strokes, clover patches, and soil micro-grain (tileable via trig periods)
                const u = (x / texSize) * Math.PI * 2;
                const v = (y / texSize) * Math.PI * 2;
                const warpX = Math.sin(u * 2 + Math.cos(v * 3) + hSeed) * 0.45 + Math.cos(v * 5 - u * 2) * 0.25;
                const warpY = Math.cos(v * 2 - Math.sin(u * 3) + hSeed) * 0.45 + Math.sin(u * 4 + v * 3) * 0.25;
                const wu = u + warpX;
                const wv = v + warpY;
                const cloverPatch = Math.sin(wu * 3 + Math.cos(wv * 3) + hSeed) * Math.cos(wv * 4 - Math.sin(wu * 2));
                const organicBlotch = Math.sin(wu * 7 + Math.sin(wv * 6) * 1.8) * Math.cos(wv * 8 - Math.cos(wu * 5) * 1.4) * 0.5 + 0.5;
                const fineMottle = Math.sin(wu * 17 + wv * 13 + hSeed * 0.7) * Math.cos(wu * 11 - wv * 19) * 0.5 + 0.5;
                const grainHash = (((Math.sin((x * 127.1 + y * 311.7) + hSeed) * 43758.5453) % 1) + 1) % 1;

                // Multiplicative detail map centered near white so vertex biome colors stay vibrant while gaining crisp up-close texture
                let lum = 0.78 + organicBlotch * 0.14 + fineMottle * 0.08 + (grainHash - 0.5) * 0.18;
                let r = lum;
                let g = lum;
                let b = lum;
                if (cloverPatch > 0.52) {
                    // Subtle darker lush clover/moss patch
                    r *= 0.86;
                    g *= 0.95;
                    b *= 0.82;
                } else if (grainHash > 0.93) {
                    // Tiny warm soil/pebble crumb
                    r *= 1.03;
                    g *= 0.92;
                    b *= 0.80;
                }
                const idx = (y * texSize + x) * 4;
                data[idx] = Math.max(0, Math.min(255, Math.round(r * 255)));
                data[idx + 1] = Math.max(0, Math.min(255, Math.round(g * 255)));
                data[idx + 2] = Math.max(0, Math.min(255, Math.round(b * 255)));
                data[idx + 3] = 255;
            }
        }
        const tex = new THREE.DataTexture(data, texSize, texSize, THREE.RGBAFormat);
        tex.wrapS = THREE.RepeatWrapping;
        tex.wrapT = THREE.RepeatWrapping;
        tex.minFilter = THREE.LinearMipmapLinearFilter;
        tex.magFilter = THREE.LinearFilter;
        tex.generateMipmaps = true;
        tex.anisotropy = 8;
        tex.needsUpdate = true;
        return tex;
    }

    _buildGrassTuftGeo() {
        const geos = [];
        const blades = 12;
        for (let i = 0; i < blades; i++) {
            const ang = (i / blades) * Math.PI * 2 + (i % 3) * 0.27;
            const h = 0.38 + (i % 4) * 0.13;
            const lean = 0.22 + (i % 3) * 0.15;
            const blade = new THREE.ConeGeometry(0.11, h, 3);
            blade.scale(1.0, 1.0, 0.25);
            blade.translate(0, h * 0.46, 0);
            blade.rotateX(lean);
            blade.rotateY(ang);
            const rOff = 0.06 + (i % 3) * 0.08;
            blade.translate(Math.sin(ang) * rOff, 0, Math.cos(ang) * rOff);
            const pos = blade.attributes.position;
            const norm = blade.attributes.normal;
            const colors = new Float32Array(pos.count * 3);
            for (let v = 0; v < pos.count; v++) {
                const t = Math.max(0, Math.min(1, pos.getY(v) / h));
                colors[v * 3] = 0.72 + t * 0.40;
                colors[v * 3 + 1] = 0.76 + t * 0.36;
                colors[v * 3 + 2] = 0.65 + t * 0.38;
                if (norm) norm.setXYZ(v, 0, 1, 0);
            }
            blade.setAttribute('color', new THREE.BufferAttribute(colors, 3));
            geos.push(blade);
        }
        return _mergeBufferGeometries(geos);
    }

    _buildReedClumpGeo() {
        const stalkGeos = [];
        const headGeos = [];
        const count = 8;
        for (let i = 0; i < count; i++) {
            const ang = (i / count) * Math.PI * 2;
            const r = (i % 3) * 0.11 + 0.04;
            const ox = Math.cos(ang) * r;
            const oz = Math.sin(ang) * r;
            const h = 1.15 + (i % 4) * 0.18;
            const tilt = 0.06 + (i % 3) * 0.05;
            const stalk = new THREE.CylinderGeometry(0.018, 0.032, h, 4);
            stalk.translate(0, h * 0.5, 0);
            stalk.rotateX(tilt);
            stalk.rotateY(ang);
            stalk.translate(ox, 0, oz);
            stalkGeos.push(stalk);

            // Cattail / bulrush (Typha) velvety seed head on every other tall stalk
            if (i % 2 === 0) {
                const head = new THREE.CylinderGeometry(0.048, 0.048, 0.26, 6);
                head.translate(0, h * 0.82, 0);
                head.rotateX(tilt);
                head.rotateY(ang);
                head.translate(ox, 0, oz);
                headGeos.push(head);
            }
        }
        return {
            stalkGeo: _mergeBufferGeometries(stalkGeos),
            headGeo: _mergeBufferGeometries(headGeos)
        };
    }

    _buildFernRosetteGeo() {
        const geos = [];
        const fronds = 6;
        for (let i = 0; i < fronds; i++) {
            const ang = (i / fronds) * Math.PI * 2;
            const frond = new THREE.ConeGeometry(0.16, 0.68, 4);
            frond.scale(1.0, 1.0, 0.18);
            frond.translate(0, 0.34, 0);
            frond.rotateX(0.95);
            frond.rotateY(ang);
            geos.push(frond);
        }
        return _mergeBufferGeometries(geos);
    }

    renderGroundFlora(environment) {
        const biome = environment.generator?.biome;
        const treeDensity = biome?.treeDensity ?? 0;
        const biomeName = String(biome?.name || 'terrestrial');
        if (treeDensity < 0.04 || ['volcanic', 'barren'].includes(biomeName)) return;

        const group = new THREE.Group();
        group.name = 'procedural-ground-flora';
        const worldSize = environment.generator.worldSize || 1000;
        const waterLevel = environment.generator.waterLevel ?? -4;
        const worldClass = biome?.worldClass || 'earth';
        const seed = environment.generator.seed;
        const landUseGrid = environment.landUseGrid;

        const allBuildings = [
            ...(environment.buildings || []),
            ...((environment.settlementLayouts || []).flatMap(s => s.buildings || []))
        ];
        const isInsideBuilding = (px, pz) => {
            for (const b of allBuildings) {
                if (!b?.position) continue;
                const r = Math.max(b.size?.x || 8, b.size?.z || 8) * 0.65 + 2.0;
                if (Math.hypot(px - b.position.x, pz - b.position.z) < r) return true;
            }
            return false;
        };

        const grassPts = [];
        const reedPts = [];
        const fernPts = [];
        const flowerPts = [];

        // 1. Scatter grass tufts, ferns, wildflowers, and wetland reeds across the landscape
        const grassTarget = Math.round(9000 * Math.min(1, treeDensity + 0.25));
        for (let i = 0; i < grassTarget * 2 && grassPts.length < grassTarget; i++) {
            const gx = (ProcGenHash(`gt-x:${seed}:${i}`) - 0.5) * worldSize * 0.90;
            const gz = (ProcGenHash(`gt-z:${seed}:${i}`) - 0.5) * worldSize * 0.90;
            const gy = this.getSurfaceHeight(gx, gz, environment);
            if (gy <= waterLevel + 0.35 || gy - waterLevel > 33) continue;
            if (environment.generator.isInLakeOrSea?.(gx, gz, 0.3)) continue;
            if (environment.generator.isNearRoad?.(gx, gz, 2.8)) continue;
            const slope = environment.generator.getSlope ? environment.generator.getSlope(gx, gz) : 0;
            if (slope > 0.55) continue;
            if (isInsideBuilding(gx, gz)) continue;

            const lu = landUseGrid?.getLandUseAt ? landUseGrid.getLandUseAt(gx, gz) : 'plains';
            if (['water', 'lake', 'beach', 'salt_flat', 'desert', 'cliff', 'settlement'].includes(lu)) continue;

            const nearRiver = environment.generator.isNearRiver?.(gx, gz, 7.5);
            const rot = ProcGenHash(`gt-r:${i}`) * Math.PI * 2;
            const scale = 0.75 + ProcGenHash(`gt-s:${i}`) * 0.65;

            if ((nearRiver || lu === 'wetland' || lu === 'river') && reedPts.length < 2200) {
                reedPts.push({ x: gx, y: gy - 0.08, z: gz, rot, scale: 0.85 + (i % 4) * 0.14 });
            } else if ((lu === 'forest' || lu === 'rainforest') && i % 2 === 0 && fernPts.length < 1600) {
                fernPts.push({ x: gx, y: gy - 0.04, z: gz, rot, scale: 0.85 + (i % 3) * 0.22 });
            } else if ((lu === 'meadow' || lu === 'uplands' || lu === 'valley') && i % 4 === 0 && flowerPts.length < 1200) {
                flowerPts.push({ x: gx, y: gy - 0.04, z: gz, rot, scale: 0.8 + (i % 3) * 0.2, lu });
            } else if (lu !== 'farmland' || i % 5 === 0) {
                grassPts.push({ x: gx, y: gy - 0.06, z: gz, rot, scale });
            }
        }

        // 2. Explicitly ring riverbanks & lake shorelines with dense reed/cattail stands!
        for (const river of (environment.generator.features || []).filter(f => f.type === 'river')) {
            const pts = river.points || [];
            for (let p = 0; p < pts.length; p++) {
                const rp = pts[p];
                for (let k = 0; k < 4 && reedPts.length < 2400; k++) {
                    const side = k % 2 === 0 ? 1 : -1;
                    const offset = (river.width || 3) * (0.65 + ProcGenHash(`rr-o:${p}:${k}`) * 0.75);
                    const ang = ProcGenHash(`rr-a:${p}:${k}`) * Math.PI * 2;
                    const rx = rp.x + Math.cos(ang) * offset * side;
                    const rz = rp.z + Math.sin(ang) * offset * side;
                    if (environment.generator.isNearRoad?.(rx, rz, 3.2)) continue;
                    const ry = this.getSurfaceHeight(rx, rz, environment);
                    if (ry <= waterLevel - 0.2) continue;
                    reedPts.push({ x: rx, y: ry - 0.1, z: rz, rot: ang, scale: 0.9 + (k % 3) * 0.18 });
                }
            }
        }
        for (const lake of (environment.generator.features || []).filter(f => f.type === 'lake')) {
            const perimeterCount = 80;
            for (let k = 0; k < perimeterCount && reedPts.length < 2800; k++) {
                const ang = (k / perimeterCount) * Math.PI * 2 + ProcGenHash(`lk-a:${lake.id}:${k}`) * 0.18;
                const jitter = 0.85 + ProcGenHash(`lk-j:${lake.id}:${k}`) * 0.27;
                const rx = lake.x + Math.cos(ang) * (lake.radiusX || 15) * jitter;
                const rz = lake.z + Math.sin(ang) * (lake.radiusZ || 12) * jitter;
                if (environment.generator.isNearRoad?.(rx, rz, 3.2)) continue;
                const ry = this.getSurfaceHeight(rx, rz, environment);
                reedPts.push({ x: rx, y: ry - 0.12, z: rz, rot: ang, scale: 0.88 + (k % 3) * 0.2 });
            }
        }

        // Close-up camera-centered dense grass carpet (LOD0 close + LOD1 mid-range, smooth GPU zoom fade)
        const grassGeo = this._buildGrassTuftGeo();
        const grassUniforms = { uTime: { value: 0 }, uZoomFade: { value: 1.0 } };
        const grassMat = new THREE.MeshLambertMaterial({
            color: 0xffffff,
            vertexColors: true,
            side: THREE.DoubleSide
        });
        grassMat.onBeforeCompile = (shader) => {
            shader.uniforms.uTime = grassUniforms.uTime;
            shader.uniforms.uZoomFade = grassUniforms.uZoomFade;
            shader.vertexShader = `uniform float uTime;\nuniform float uZoomFade;\n` + shader.vertexShader;
            shader.vertexShader = shader.vertexShader.replace(
                '#include <begin_vertex>',
                `#include <begin_vertex>
                transformed *= uZoomFade;
                float sway = sin(uTime * 2.1 + instanceMatrix[3][0] * 0.35 + instanceMatrix[3][2] * 0.29) * 0.09 * max(0.0, position.y) * uZoomFade;
                transformed.x += sway;
                transformed.z += sway * 0.5;`
            );
        };
        grassMat.customProgramCacheKey = () => 'closeup-grass-sway-v2';
        const grassCapacity = 10000;
        const grassMesh = new THREE.InstancedMesh(grassGeo, grassMat, grassCapacity);
        grassMesh.name = 'closeup-grass-carpet';
        grassMesh.frustumCulled = false;
        grassMesh.visible = false;
        grassMesh.count = 0;
        grassMesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(grassCapacity * 3).fill(1), 3);
        group.add(grassMesh);

        // LOD1 mid-range meadow tuft layer (bridges close-up grass into rolling terrain)
        const midUniforms = { uTime: { value: 0 }, uZoomFade: { value: 0.0 } };
        const midMat = new THREE.MeshLambertMaterial({
            color: 0xffffff,
            vertexColors: true,
            side: THREE.DoubleSide
        });
        midMat.onBeforeCompile = (shader) => {
            shader.uniforms.uTime = midUniforms.uTime;
            shader.uniforms.uZoomFade = midUniforms.uZoomFade;
            shader.vertexShader = `uniform float uTime;\nuniform float uZoomFade;\n` + shader.vertexShader;
            shader.vertexShader = shader.vertexShader.replace(
                '#include <begin_vertex>',
                `#include <begin_vertex>
                transformed *= uZoomFade;
                float sway = sin(uTime * 1.6 + instanceMatrix[3][0] * 0.25 + instanceMatrix[3][2] * 0.21) * 0.06 * max(0.0, position.y) * uZoomFade;
                transformed.x += sway;`
            );
        };
        midMat.customProgramCacheKey = () => 'midrange-grass-sway-v2';
        const midCapacity = 2500;
        const midMesh = new THREE.InstancedMesh(grassGeo, midMat, midCapacity);
        midMesh.name = 'midrange-grass-lod';
        midMesh.frustumCulled = false;
        midMesh.visible = false;
        midMesh.count = 0;
        midMesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(midCapacity * 3).fill(1), 3);
        group.add(midMesh);

        this._closeUpGrass = {
            mesh: grassMesh,
            capacity: grassCapacity,
            cellSize: 0.42,
            radius: 18,
            lastCellX: null,
            lastCellZ: null,
            waterLevel,
            worldClass,
            uniforms: grassUniforms,
            midMesh,
            midCapacity,
            midCellSize: 2.2,
            midRadius: 52,
            midLastCellX: null,
            midLastCellZ: null,
            midUniforms
        };

        if (reedPts.length > 0) {
            const { stalkGeo, headGeo } = this._buildReedClumpGeo();
            const stalkMat = new THREE.MeshLambertMaterial({ color: worldClass === 'alien' ? 0x0ea5e9 : 0x587d42 });
            const headMat = new THREE.MeshLambertMaterial({ color: worldClass === 'alien' ? 0xf43f5e : 0x4a2e1b });
            const stalkInst = this.dodPool.registerBatch('waterside-reed-stalks', stalkGeo, stalkMat, reedPts, {
                maxDist: 150,
                swayAmp: 0.11
            });
            const headInst = this.dodPool.registerBatch('waterside-cattail-heads', headGeo, headMat, reedPts, {
                maxDist: 150,
                swayAmp: 0.11
            });
            if (stalkInst) group.add(stalkInst);
            if (headInst) group.add(headInst);
        }

        if (fernPts.length > 0) {
            const fernGeo = this._buildFernRosetteGeo();
            const fernMat = new THREE.MeshLambertMaterial({ color: worldClass === 'alien' ? 0x8b5cf6 : 0x3b6e34 });
            const fernInst = this.dodPool.registerBatch('woodland-ferns', fernGeo, fernMat, fernPts, {
                maxDist: 38,
                swayAmp: 0.05
            });
            if (fernInst) group.add(fernInst);
        }

        if (flowerPts.length > 0) {
            const bloomGeos = [];
            for (let b = 0; b < 5; b++) {
                const a = (b / 5) * Math.PI * 2;
                const head = new THREE.IcosahedronGeometry(0.11, 0);
                head.translate(Math.cos(a) * 0.22, 0.34 + (b % 2) * 0.08, Math.sin(a) * 0.22);
                bloomGeos.push(head);
            }
            const bloomGeo = _mergeBufferGeometries(bloomGeos);
            const bloomMat = new THREE.MeshLambertMaterial({ color: 0xffffff });
            const meadowBlooms = [0xfacc15, 0xf8fafc, 0xef4444, 0xc084fc];
            const flowerColors = flowerPts.map((p, i) =>
                p.lu === 'uplands' ? (i % 2 === 0 ? 0x9333ea : 0xc084fc) : meadowBlooms[i % meadowBlooms.length]
            );
            const bloomInst = this.dodPool.registerBatch('wildflower-blooms', bloomGeo, bloomMat, flowerPts, {
                maxDist: 38,
                swayAmp: 0.07,
                colors: flowerColors
            });
            if (bloomInst) group.add(bloomInst);
        }
        this.root.add(group);
    }

    _updateCloseUpGrass(camera, target, elapsedTime) {
        const cg = this._closeUpGrass;
        const env = this._environment;
        if (!cg || !env) return;
        cg.uniforms.uTime.value = elapsedTime;
        cg.midUniforms.uTime.value = elapsedTime;
        if (!camera) {
            cg.mesh.visible = false;
            cg.mesh.count = 0;
            cg.midMesh.visible = false;
            cg.midMesh.count = 0;
            return;
        }
        const fx = target ? target.x : camera.position.x;
        const fz = target ? target.z : camera.position.z;
        const focusY = this.getSurfaceHeight(fx, fz, env);
        const camAlt = Math.max(0, camera.position.y - focusY);
        const smoothstep = (e0, e1, x) => {
            const t = Math.max(0, Math.min(1, (x - e0) / Math.max(1e-5, e1 - e0)));
            return t * t * (3 - 2 * t);
        };
        const lod0Fade = 1 - smoothstep(9, 18, camAlt);
        const lod1Fade = smoothstep(10, 16, camAlt) * (1 - smoothstep(28, 42, camAlt));
        cg.uniforms.uZoomFade.value = lod0Fade;
        cg.midUniforms.uZoomFade.value = lod1Fade;

        const hash2D = (ix, iz, salt = 0) => {
            let h = Math.imul(ix, 374761393) ^ Math.imul(iz, 668265263) ^ Math.imul(salt, 1442695041);
            h = Math.imul(h ^ (h >>> 13), 1274126177);
            return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
        };
        const dummy = new THREE.Object3D();
        const col = new THREE.Color();
        const albedo = this._terrainAlbedoData;
        const sampleFloorColor = (wx, wz, jitter) => {
            if (albedo) {
                const px = Math.max(0, Math.min(albedo.texSize - 1, Math.round((wx / albedo.size + 0.5) * (albedo.texSize - 1))));
                const py = Math.max(0, Math.min(albedo.texSize - 1, Math.round((0.5 - wz / albedo.size) * (albedo.texSize - 1))));
                const idx = (py * albedo.texSize + px) * 4;
                const boost = 1.06 + (jitter - 0.5) * 0.14;
                col.setRGB(
                    Math.min(1, (albedo.data[idx] / 255) * boost),
                    Math.min(1, (albedo.data[idx + 1] / 255) * boost),
                    Math.min(1, (albedo.data[idx + 2] / 255) * boost)
                );
            } else {
                col.setHex(0x6ba649);
            }
        };

        const gen = env.generator;
        const settlementPois = (env.pointsOfInterest || []).filter(p => ['settlement', 'research_station'].includes(p.type)).slice(0, 3);

        const updateTier = (mesh, capacity, cellSize, radius, lastKey, fade, scaleMult) => {
            if (fade < 0.02) {
                mesh.visible = false;
                mesh.count = 0;
                return;
            }
            mesh.visible = true;
            const cellX = Math.floor(fx / cellSize);
            const cellZ = Math.floor(fz / cellSize);
            if (cellX === cg[lastKey + 'X'] && cellZ === cg[lastKey + 'Z'] && mesh.count > 0) {
                return;
            }
            cg[lastKey + 'X'] = cellX;
            cg[lastKey + 'Z'] = cellZ;
            const halfN = Math.floor(radius / cellSize);
            let placed = 0;
            for (let iz = -halfN; iz <= halfN && placed < capacity; iz++) {
                const gz = cellZ + iz;
                for (let ix = -halfN; ix <= halfN && placed < capacity; ix++) {
                    const gx = cellX + ix;
                    const h1 = hash2D(gx, gz, 1);
                    const h2 = hash2D(gx, gz, 2);
                    const h3 = hash2D(gx, gz, 3);
                    const wx = (gx + 0.5 + (h1 - 0.5) * 1.9) * cellSize;
                    const wz = (gz + 0.5 + (h2 - 0.5) * 1.9) * cellSize;
                    const dist = Math.hypot(wx - fx, wz - fz);
                    if (dist > radius) continue;

                    const drift = Math.sin(wx * 0.19 + wz * 0.13) * Math.cos(wz * 0.23 - wx * 0.17);
                    if (drift < -0.45 && h3 < 0.65) continue;

                    const wy = this.getSurfaceHeight(wx, wz, env);
                    if (wy <= cg.waterLevel + 0.35 || wy > cg.waterLevel + 46) continue;
                    const slope = gen?.getSlope ? gen.getSlope(wx, wz) : 0;
                    if (slope > 0.55) continue;
                    if (gen?.isNearRoad?.(wx, wz, 3.2)) continue;
                    if (gen?.isNearRiver?.(wx, wz, 2.8)) continue;
                    if (gen?.isInLakeOrSea?.(wx, wz, 1.0)) continue;
                    if (settlementPois.some(p => Math.hypot(wx - p.x, wz - p.z) < 8.8)) continue;

                    const edgeFade = 1 - smoothstep(radius * 0.55, radius, dist);
                    const s = (0.85 + h3 * 0.55) * edgeFade * scaleMult;
                    if (s < 0.08) continue;

                    dummy.position.set(wx, wy - 0.05, wz);
                    dummy.rotation.set(0, h2 * Math.PI * 2, 0);
                    dummy.scale.set(s, s, s);
                    dummy.updateMatrix();
                    mesh.setMatrixAt(placed, dummy.matrix);
                    sampleFloorColor(wx, wz, h3);
                    mesh.setColorAt(placed, col);
                    placed++;
                }
            }
            mesh.count = placed;
            mesh.instanceMatrix.needsUpdate = true;
            if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
        };

        updateTier(cg.mesh, cg.capacity, cg.cellSize, cg.radius, 'lastCell', lod0Fade, 1.0);
        updateTier(cg.midMesh, cg.midCapacity, cg.midCellSize, cg.midRadius, 'midLastCell', lod1Fade, 1.65);
    }

    renderVegetation(environment) {
        const group = new THREE.Group();
        group.name = 'procedural-vegetation';

        const allPlants = [
            ...(environment.vegetation || []),
            ...(environment.denseFoliage || [])
        ];
        if (!allPlants.length) {
            this.root.add(group);
            return;
        }

        // Batch standard flora by variant into InstancedMesh wrapped in a 2-band THREE.LOD for low draw calls
        const byVariant = new Map();
        const customFlora = [];
        let heroTreeCount = 0;
        for (const plant of allPlants) {
            const variant = plant.variant || 'broadleaf';
            const isHero = variant === 'giant_mushroom' || variant === 'alien_tree' || variant === 'hedgerow' || variant === 'bush'
                || (Array.isArray(plant.branches) && plant.branches.length > 0 && heroTreeCount < 80);
            if (isHero) {
                if (Array.isArray(plant.branches) && plant.branches.length > 0) heroTreeCount++;
                customFlora.push(plant);
                continue;
            }
            if (!byVariant.has(variant)) byVariant.set(variant, []);
            byVariant.get(variant).push(plant);
        }

        const culture = environment.culture || null;
        for (const plant of customFlora) {
            if (plant.variant === 'giant_mushroom') {
                group.add(this._createGiantMushroom(plant, culture, environment));
            } else if (plant.variant === 'hedgerow' || plant.variant === 'bush') {
                group.add(this._createHedgerowOrBush(plant, culture, environment));
            } else {
                group.add(this._createFractalTree(plant, culture, environment));
            }
        }
        const dummy = new THREE.Object3D();

        for (const [variant, list] of byVariant.entries()) {
            const variantLod = buildLOD((levelSpec) => {
                const levelGroup = new THREE.Group();
                const isCrystal = variant.includes('crystal') || variant === 'frost_fan';
                const isLowFoliage = ['shrub', 'grass_clump', 'thorn_bush', 'lichen_mat'].includes(variant);
                const isFungus = variant === 'fungus';
                const trunkColor = isCrystal
                    ? 0x9381bd
                    : variant === 'cactus'
                        ? 0x557c44
                        : isFungus
                            ? 0xe6dec8
                            : isLowFoliage
                                ? (variant === 'thorn_bush' ? 0x6b7c42 : 0x45783c)
                                : 0x554027;
                let trunkGeo;
                if (isCrystal) {
                    trunkGeo = new THREE.CylinderGeometry(0.14, 0.36, 1, 6);
                    trunkGeo.translate(0, 0.5, 0);
                } else if (isLowFoliage) {
                    trunkGeo = new THREE.IcosahedronGeometry(0.55, 1);
                    trunkGeo.scale(1.2, 0.55, 1.2);
                    trunkGeo.translate(0, 0.25, 0);
                } else if (isFungus) {
                    trunkGeo = new THREE.CylinderGeometry(0.16, 0.24, 0.68, levelSpec.seg(10, 6));
                    trunkGeo.translate(0, 0.34, 0);
                } else {
                    trunkGeo = new THREE.CylinderGeometry(0.18, 0.3, 0.68, levelSpec.seg(8, 6));
                    trunkGeo.translate(0, 0.34, 0);
                }

                const trunkMat = createMaterialSkin({
                    materialId: isCrystal ? 'focusCrystal' : isLowFoliage ? 'cloth' : 'wood',
                    skinKind: isCrystal ? 'glassy' : isLowFoliage ? 'weave' : 'grain',
                    culture,
                    color: trunkColor,
                    texSize: levelSpec.texSize,
                    seed: `flora-trunk:${variant}`
                });

                const trunkInst = new THREE.InstancedMesh(trunkGeo, trunkMat, list.length);
                trunkInst.name = `${variant}-trunks`;

                let crownInst = null;
                const hasCrown = !isCrystal && !isLowFoliage && !['cactus', 'succulent'].includes(variant);
                if (hasCrown && levelSpec.keep(2)) {
                    const canopyColor = variant === 'palm' ? 0x4b8a4f : isFungus ? 0xc46f67 : 0x3f703c;
                    let crownGeo;
                    if (isFungus) {
                        crownGeo = new THREE.SphereGeometry(0.86, levelSpec.seg(14, 10), levelSpec.seg(7, 5), 0, Math.PI * 2, 0, Math.PI * 0.56);
                        crownGeo.scale(1, 0.52, 1);
                        crownGeo.translate(0, 0.62, 0);
                    } else {
                        crownGeo = new THREE.IcosahedronGeometry(0.68, 1);
                        crownGeo.translate(0, 0.76, 0);
                    }

                    const crownMat = createMaterialSkin({
                        skinKind: 'weave',
                        culture,
                        color: canopyColor,
                        texSize: Math.max(8, Math.floor(levelSpec.texSize / 2)),
                        seed: `flora-crown:${variant}`
                    });
                    crownInst = new THREE.InstancedMesh(crownGeo, crownMat, list.length);
                    crownInst.name = `${variant}-crowns`;
                }

                for (let i = 0; i < list.length; i++) {
                    const p = list[i];
                    const h = Math.max(0.5, Number(p.height) || 2);
                    const r = Math.max(0.25, Number(p.radius) || h * 0.25);
                    const treeH = isLowFoliage ? h : h * 1.45;
                    const groundY = this.getSurfaceHeight(p.position.x, p.position.z, environment);
                    const onRoad = environment.generator?.isNearRoad?.(p.position.x, p.position.z, 5.0);
                    if (onRoad || groundY <= (environment.generator?.waterLevel ?? -7) + 0.6) {
                        dummy.scale.set(0, 0, 0);
                        dummy.updateMatrix();
                        trunkInst.setMatrixAt(i, dummy.matrix);
                        if (crownInst) crownInst.setMatrixAt(i, dummy.matrix);
                    } else {
                        dummy.position.set(p.position.x, groundY - 0.25, p.position.z);
                        dummy.rotation.set(0, this.seedAngle(p.seed), 0);
                        const trunkXZ = isLowFoliage ? r * 1.6 : Math.min(r * 0.85, treeH * 0.14);
                        dummy.scale.set(trunkXZ, treeH, trunkXZ);
                        dummy.updateMatrix();
                        trunkInst.setMatrixAt(i, dummy.matrix);
                        if (crownInst) {
                            dummy.scale.set(r * 1.85, treeH, r * 1.85);
                            dummy.updateMatrix();
                            crownInst.setMatrixAt(i, dummy.matrix);
                        }
                    }
                }
                trunkInst.instanceMatrix.needsUpdate = true;
                levelGroup.add(trunkInst);
                if (crownInst) {
                    crownInst.instanceMatrix.needsUpdate = true;
                    levelGroup.add(crownInst);
                }
                return levelGroup;
            }, { size: 4, levels: 3, name: `flora-lod-${variant}` });

            group.add(variantLod);
        }

        // Distribute pre-merged 5-tree woodland clump models across forest/valley/wetland zones
        const worldClass = environment.generator?.biome?.worldClass || 'earth';
        const treeDensity = environment.generator?.biome?.treeDensity ?? 0;
        if (worldClass !== 'alien' && treeDensity > 0.2 && environment.landUseGrid?.getLandUseAt) {
            const clumpKinds = ['broadleaf_clump', 'conifer_clump', 'mixed_clump'];
            const clumpBuckets = { broadleaf_clump: [], conifer_clump: [], mixed_clump: [] };
            const worldSize = environment.generator.worldSize || 1000;
            const waterLevel = environment.generator.waterLevel ?? -4;
            const targetClumps = Math.round(200 * treeDensity);
            for (let i = 0; i < targetClumps * 3 && (clumpBuckets.broadleaf_clump.length + clumpBuckets.conifer_clump.length + clumpBuckets.mixed_clump.length) < targetClumps; i++) {
                const hx = ((ProcGenHash(`clump-x:${environment.generator.seed}:${i}`) - 0.5) * worldSize * 0.86);
                const hz = ((ProcGenHash(`clump-z:${environment.generator.seed}:${i}`) - 0.5) * worldSize * 0.86);
                const hy = this.getSurfaceHeight(hx, hz, environment);
                if (hy <= waterLevel + 1.0 || hy - waterLevel > 26) continue;
                if (environment.generator.isInLakeOrSea?.(hx, hz, 1.5)) continue;
                if (environment.generator.isNearRoad?.(hx, hz, 6.0)) continue;
                const slope = environment.generator.getSlope ? environment.generator.getSlope(hx, hz) : 0;
                if (slope > 0.48) continue;
                const lu = environment.landUseGrid.getLandUseAt(hx, hz);
                if (!['forest', 'rainforest', 'valley', 'wetland'].includes(lu)) continue;
                const kind = lu === 'forest' && i % 3 === 0 ? 'conifer_clump' : clumpKinds[i % clumpKinds.length];
                clumpBuckets[kind].push({ x: hx, y: hy - 0.25, z: hz, rot: ProcGenHash(`clump-r:${i}`) * Math.PI * 2, scale: 0.8 + ProcGenHash(`clump-s:${i}`) * 0.55 });
            }
            for (const kind of clumpKinds) {
                const pts = clumpBuckets[kind];
                if (!pts.length) continue;
                const proto = this._buildTreeClumpPrototype(kind);
                const trunkMat = createMaterialSkin({ skinKind: 'grain', culture, color: 0x554027, texSize: 64, seed: `clump-t:${kind}` });
                const leafMat = createMaterialSkin({ skinKind: 'weave', culture, color: kind === 'conifer_clump' ? 0x2f5e36 : 0x3f703c, texSize: 64, seed: `clump-l:${kind}` });
                const tInst = new THREE.InstancedMesh(proto.trunkGeo, trunkMat, pts.length);
                const lInst = new THREE.InstancedMesh(proto.canopyGeo, leafMat, pts.length);
                tInst.name = `${kind}-trunks`;
                lInst.name = `${kind}-canopies`;
                for (let i = 0; i < pts.length; i++) {
                    dummy.position.set(pts[i].x, pts[i].y, pts[i].z);
                    dummy.rotation.set(0, pts[i].rot, 0);
                    dummy.scale.setScalar(pts[i].scale);
                    dummy.updateMatrix();
                    tInst.setMatrixAt(i, dummy.matrix);
                    lInst.setMatrixAt(i, dummy.matrix);
                }
                tInst.instanceMatrix.needsUpdate = true;
                lInst.instanceMatrix.needsUpdate = true;
                group.add(tInst, lInst);
            }
        }

        this.root.add(group);
    }

    _buildTreeClumpPrototype(kind = 'broadleaf_clump') {
        const trunkGeos = [];
        const canopyGeos = [];
        const offsets = [
            [0, 0, 1.0],
            [2.6, 1.8, 0.85],
            [-2.4, 2.1, 0.9],
            [1.9, -2.5, 0.78],
            [-2.1, -2.0, 0.88]
        ];
        for (let i = 0; i < offsets.length; i++) {
            const [ox, oz, s] = offsets[i];
            const isConifer = kind === 'conifer_clump' || (kind === 'mixed_clump' && i % 2 === 1);
            const h = (isConifer ? 12.5 : 10.5) * s;
            const trunk = new THREE.CylinderGeometry(0.11 * s, 0.22 * s, h * 0.65, 6);
            trunk.translate(ox, h * 0.325, oz);
            trunkGeos.push(trunk);

            if (isConifer) {
                for (let t = 0; t < 3; t++) {
                    const ty = h * (0.38 + t * 0.22);
                    const tr = (1.5 - t * 0.35) * s;
                    const bough = new THREE.IcosahedronGeometry(tr, 1);
                    bough.scale(1.1, 0.45, 1.1);
                    bough.translate(ox, ty, oz);
                    canopyGeos.push(bough);
                }
            } else {
                const lobe = new THREE.IcosahedronGeometry(1.65 * s, 1);
                lobe.scale(1.15, 0.85, 1.05);
                lobe.translate(ox, h * 0.72, oz);
                canopyGeos.push(lobe);
            }
        }
        return {
            trunkGeo: _mergeBufferGeometries(trunkGeos),
            canopyGeo: _mergeBufferGeometries(canopyGeos)
        };
    }

    _createGiantMushroom(plant, culture, environment = null) {
        const group = new THREE.Group();
        const groundY = this.getSurfaceHeight(plant.position.x, plant.position.z, environment);
        group.position.set(plant.position.x, groundY - 0.2, plant.position.z);
        group.name = plant.id || 'giant_mushroom';
        const stipeH = plant.stipe?.height || plant.height * 0.72;
        const stipeRBot = plant.stipe?.radiusBottom || plant.radius * 0.42;
        const stipeRTop = plant.stipe?.radiusTop || plant.radius * 0.28;
        const capR = plant.cap?.radius || plant.height * 0.45;
        const capH = plant.cap?.height || plant.height * 0.28;
        const capColor = plant.color || 0xd94e7a;

        const stipeMat = createMaterialSkin({ skinKind: 'grain', culture, color: 0xe6dec8, texSize: 128, seed: plant.seed });
        const stipe = new THREE.Mesh(new THREE.CylinderGeometry(stipeRTop, stipeRBot, stipeH, 12), stipeMat);
        stipe.position.y = stipeH * 0.5;
        group.add(stipe);

        const capMat = createMaterialSkin({ skinKind: 'speckle', culture, color: capColor, texSize: 128, seed: `${plant.seed}:cap` });
        const capProfile = [
            new THREE.Vector2(capR * 0.32, capH * 0.14),
            new THREE.Vector2(capR * 0.94, 0),
            new THREE.Vector2(capR, capH * 0.16),
            new THREE.Vector2(capR * 0.82, capH * 0.62),
            new THREE.Vector2(capR * 0.42, capH * 0.92),
            new THREE.Vector2(0, capH)
        ];
        const cap = new THREE.Mesh(new THREE.LatheGeometry(capProfile, 16), capMat);
        cap.position.y = stipeH - capH * 0.08;
        group.add(cap);

        const gillCount = plant.gillCount || 16;
        const gillMat = new THREE.MeshLambertMaterial({ color: 0x3b2c35 });
        for (let g = 0; g < gillCount; g++) {
            const angle = (g / gillCount) * Math.PI * 2;
            const gill = new THREE.Mesh(new THREE.BoxGeometry(capR * 0.85, 0.06, 0.05), gillMat);
            gill.position.set(Math.cos(angle) * capR * 0.42, stipeH - 0.02, Math.sin(angle) * capR * 0.42);
            gill.rotation.y = -angle;
            group.add(gill);
        }
        return group;
    }

    _createFractalTree(plant, culture, environment = null) {
        const group = new THREE.Group();
        group.name = plant.id || plant.variant;
        const groundY = this.getSurfaceHeight(plant.position.x, plant.position.z, environment);
        const dy = groundY - plant.position.y - 0.35;
        const isAlien = plant.variant === 'alien_tree';
        const trunkColor = isAlien ? 0x3a2645 : 0x554027;
        const leafColor = plant.color || (plant.variant === 'palm' ? 0x4b8a4f : 0x3f703c);
        const branchMat = createMaterialSkin({ skinKind: 'grain', culture, color: trunkColor, texSize: 128, seed: plant.seed });
        const leafMat = createMaterialSkin({ skinKind: isAlien ? 'glassy' : 'weave', culture, color: leafColor, texSize: 128, seed: `${plant.seed}:leaf` });

        const up = new THREE.Vector3(0, 1, 0);
        const branchGeos = [];
        const leafGeos = [];
        const quat = new THREE.Quaternion();
        for (const seg of plant.branches || []) {
            const start = new THREE.Vector3(seg.start.x, seg.start.y + (dy || 0), seg.start.z);
            const end = new THREE.Vector3(seg.end.x, seg.end.y + (dy || 0), seg.end.z);
            const dir = new THREE.Vector3().subVectors(end, start);
            const len = dir.length();
            if (len <= 0.001) continue;
            const geo = new THREE.CylinderGeometry(seg.radiusTop, seg.radiusBottom, len, 5);
            quat.setFromUnitVectors(up, dir.clone().normalize());
            geo.applyQuaternion(quat);
            const mid = start.clone().addScaledVector(dir, 0.5);
            geo.translate(mid.x, mid.y, mid.z);
            branchGeos.push(geo);
        }
        const mergedBranchGeo = _mergeBufferGeometries(branchGeos);
        if (mergedBranchGeo) {
            group.add(new THREE.Mesh(mergedBranchGeo, branchMat));
        }

        for (const cluster of plant.leafClusters || []) {
            const r = cluster.radius || 0.8;
            if (cluster.shape === 'gasket') {
                const offsets = [[0, r * 0.4, 0], [-r * 0.35, -r * 0.2, 0], [r * 0.35, -r * 0.2, 0]];
                for (const [ox, oy, oz] of offsets) {
                    const subGeo = new THREE.OctahedronGeometry(r * 0.45, 0);
                    subGeo.translate(cluster.x + ox, cluster.y + (dy || 0) + oy, cluster.z + oz);
                    leafGeos.push(subGeo);
                }
                continue;
            }
            const geo = cluster.shape === 'cube'
                ? new THREE.BoxGeometry(r * 1.4, r * 1.4, r * 1.4)
                : cluster.shape === 'pyramid'
                    ? new THREE.ConeGeometry(r, r * 1.6, 4)
                    : cluster.shape === 'crystal'
                        ? new THREE.OctahedronGeometry(r, 0)
                        : new THREE.IcosahedronGeometry(r, 1);
            geo.translate(cluster.x, cluster.y + (dy || 0), cluster.z);
            leafGeos.push(geo);
        }
        const mergedLeafGeo = _mergeBufferGeometries(leafGeos);
        if (mergedLeafGeo) {
            group.add(new THREE.Mesh(mergedLeafGeo, leafMat));
        }
        return group;
    }

    renderClutter(environment) {
        const clutterItems = environment.clutter || [];
        if (!clutterItems.length) return;
        const group = new THREE.Group();
        group.name = 'procedural-clutter';
        const culture = environment.culture || null;

        for (const item of clutterItems) {
            if (environment.generator?.isNearRoad?.(item.position.x, item.position.z, 4.5)) continue;
            const mat = createMaterialSkin({
                skinKind: item.kind === 'crystal_cluster' ? 'glassy' : 'speckle',
                culture,
                color: item.color || 0x8b5cf6,
                texSize: 128,
                seed: item.seed
            });
            const itemGroup = new THREE.Group();
            const groundY = this.getSurfaceHeight(item.position.x, item.position.z, environment);
            itemGroup.position.set(item.position.x, groundY - 0.15, item.position.z);
            itemGroup.rotation.y = item.rotation || 0;
            const s = item.scale || 1;

            if (item.kind === 'tentacle') {
                const segs = item.params?.segments || 4;
                const twist = item.params?.twist || 0.3;
                for (let i = 0; i < segs; i++) {
                    const seg = new THREE.Mesh(new THREE.CylinderGeometry(0.18 * s * (1 - i / (segs + 1)), 0.24 * s * (1 - i / (segs + 2)), 0.9 * s, 5), mat);
                    seg.position.set(Math.sin(i * twist) * 0.35 * s, (i + 0.5) * 0.8 * s, Math.cos(i * twist) * 0.2 * s);
                    seg.rotation.z = Math.sin(i * twist) * 0.35;
                    itemGroup.add(seg);
                }
            } else if (item.kind === 'alien_blob') {
                const blob = new THREE.Mesh(new THREE.DodecahedronGeometry(0.75 * s, 0), mat);
                blob.scale.set(1.2, 0.7, 1.1);
                blob.position.y = 0.45 * s;
                itemGroup.add(blob);
            } else if (item.kind === 'weird_pool') {
                const pool = new THREE.Mesh(
                    new THREE.CylinderGeometry(1.4 * s, 1.5 * s, 0.12, 10),
                    new THREE.MeshBasicMaterial({ color: item.color || 0x06b6d4, transparent: true, opacity: 0.75 })
                );
                pool.position.y = 0.08;
                itemGroup.add(pool);
            } else if (item.kind === 'crystal_cluster') {
                for (let i = 0; i < 3; i++) {
                    const shard = new THREE.Mesh(new THREE.CylinderGeometry(0.08 * s, 0.28 * s, 1.3 * s, 6), mat);
                    shard.position.set((i - 1) * 0.35 * s, 0.6 * s, 0);
                    shard.rotation.z = (i - 1) * 0.28;
                    itemGroup.add(shard);
                }
            } else if (item.kind === 'fractal_arch') {
                const span = (item.params?.archSpan || 3) * s;
                const arch = new THREE.Mesh(new THREE.TorusGeometry(span * 0.5, 0.28 * s, 5, 10, Math.PI), mat);
                itemGroup.add(arch);
            } else {
                const boulder = new THREE.Mesh(new THREE.IcosahedronGeometry(0.7 * s, 1), mat);
                boulder.scale.set(1.15, 0.72, 0.95);
                boulder.position.y = 0.4 * s;
                itemGroup.add(boulder);
            }
            group.add(itemGroup);
        }
        this.root.add(group);
    }

    createPlant(plant) {
        const group = new THREE.Group();
        group.position.set(plant.position.x, plant.position.y, plant.position.z);
        group.name = plant.variant;
        group.rotation.y = this.seedAngle(plant.seed);
        const trunkColor = plant.variant.includes('crystal') ? 0x9381bd : plant.variant === 'cactus' ? 0x557c44 : 0x554027;
        const trunk = new THREE.Mesh(
            new THREE.CylinderGeometry(plant.radius * 0.26, plant.radius * 0.42, plant.height * 0.68, 5),
            createMaterialSkin({ skinKind: 'grain', color: trunkColor, texSize: 128, seed: plant.seed })
        );
        trunk.position.y = plant.height * 0.34;
        group.add(trunk);
        group.userData.procedural = true;
        return group;
    }

    renderBuildings(environment) {
        const group = new THREE.Group();
        group.name = 'procedural-buildings';
        const allBuildings = [
            ...(environment.buildings || []),
            ...((environment.settlementLayouts || []).flatMap(s => s.buildings || []))
        ];
        const waterLevel = environment.generator?.waterLevel ?? -7;
        for (const building of allBuildings) {
            if (building?.position && environment.getTerrainHeight) {
                const bx = building.position.x;
                const bz = building.position.z;
                const gy = this.getSurfaceHeight(bx, bz, environment);
                if (gy <= waterLevel + 0.6) continue;
                let maxHX = (building.size?.x || 6) * 0.5;
                let maxHZ = (building.size?.z || 6) * 0.5;
                for (const w of building.wings || []) {
                    maxHX = Math.max(maxHX, Math.abs(w.offsetX || 0) + (w.width || 4) * 0.5);
                    maxHZ = Math.max(maxHZ, Math.abs(w.offsetZ || 0) + (w.depth || 4) * 0.5);
                }
                const footprintR = Math.hypot(maxHX + 1.5, maxHZ + 1.5);
                if (environment.generator?.isNearRoad?.(bx, bz, footprintR + 2.5)) continue;
                const rot = building.rotation || 0;
                const cosR = Math.cos(rot);
                const sinR = Math.sin(rot);
                let maxY = gy;
                // Sample a 5x5 grid across the entire rotated building + wings bounding box on the rendered mesh
                for (let ix = -2; ix <= 2; ix++) {
                    for (let iz = -2; iz <= 2; iz++) {
                        const lx = (ix / 2) * maxHX;
                        const lz = (iz / 2) * maxHZ;
                        // Three.js +Y rotation: wx = bx + lx*cos(rot) + lz*sin(rot), wz = bz - lx*sin(rot) + lz*cos(rot)
                        const wx = bx + lx * cosR + lz * sinR;
                        const wz = bz - lx * sinR + lz * cosR;
                        const cy = this.getSurfaceHeight(wx, wz, environment);
                        if (cy > maxY) maxY = cy;
                    }
                }
                building.position.y = maxY;
                const frontGroundY = this.getSurfaceHeight(bx + sinR * (maxHZ + 1.4), bz + cosR * (maxHZ + 1.4), environment);
                building._entranceDrop = Math.max(0, Math.min(6.0, maxY - frontGroundY));
            }
            group.add(this.createBuilding(building, environment.culture || null));
        }
        this.root.add(group);
    }




    createBuilding(building, culture = null) {
        const { x, y, z } = building.size;
        const maxDim = Math.max(4, x, y, z);

        const lod = buildLOD((levelSpec) => {
            const group = new THREE.Group();
            const { isTimberFrame, wallMaterial, groundStoneMaterial, timberMaterial, roofMaterial, foundationMaterial, trimMaterial, accentMaterial, windowMaterial, doorMaterial } = createCultureBuildingSkin(culture, {
                style: building.style,
                seed: building.seed || building.id,
                texSize: levelSpec.texSize
            });
            const useTimberFrame = Boolean(isTimberFrame || building.type === 'timber_guildhall');

            const seg = levelSpec.seg(8, 4);

            const isCylindrical = ['dome', 'buried_dome', 'observatory', 'tower', 'ruined_tower', 'silo'].includes(building.type);
            // Deep exact-footprint foundation plinth so downhill corners never float on slopes
            const skirtGeo = isCylindrical
                ? new THREE.CylinderGeometry(x * 0.44, x * 0.46, 10.0, 12)
                : new THREE.BoxGeometry(x, 10.0, z);
            const skirt = new THREE.Mesh(skirtGeo, foundationMaterial);
            skirt.position.y = -4.82;
            group.add(skirt);

            // Multi-story massing
            const stories = Array.isArray(building.stories) && building.stories.length ? building.stories : null;
            let topY = y;
            let topW = x;
            let topD = z;
            let topOffsetX = 0;
            if (stories && !['dome', 'buried_dome', 'observatory', 'arch', 'tower', 'ruined_tower'].includes(building.type)) {
                let prevW = x;
                let prevD = z;
                for (const story of stories) {
                    const storyW = useTimberFrame && story.level >= 1 ? story.width + story.level * 0.55 : story.width;
                    const storyD = useTimberFrame && story.level >= 1 ? story.depth + story.level * 0.55 : story.depth;
                    const sx = story.offsetX || 0;
                    const sz = story.offsetZ || 0;
                    const sy = story.y + story.height * 0.5;
                    const storyMat = useTimberFrame && story.level === 0 ? groundStoneMaterial : wallMaterial;
                    const box = new THREE.Mesh(new THREE.BoxGeometry(storyW, story.height, storyD), storyMat);
                    box.position.set(sx, sy, sz);
                    group.add(box);

                    if (useTimberFrame && levelSpec.keep(2)) {
                        const postT = 0.22;
                        const beamH = 0.20;
                        // 4 corner posts
                        for (const pxSign of [-1, 1]) {
                            for (const pzSign of [-1, 1]) {
                                const post = new THREE.Mesh(new THREE.BoxGeometry(postT, story.height, postT), timberMaterial);
                                post.position.set(sx + pxSign * (storyW * 0.5 - postT * 0.35), sy, sz + pzSign * (storyD * 0.5 - postT * 0.35));
                                group.add(post);
                            }
                        }
                        // Top & bottom horizontal wall-plate / sill beams
                        for (const yOff of [-story.height * 0.5 + beamH * 0.5, story.height * 0.5 - beamH * 0.5]) {
                            for (const zSign of [-1, 1]) {
                                const beamX = new THREE.Mesh(new THREE.BoxGeometry(storyW + 0.08, beamH, postT), timberMaterial);
                                beamX.position.set(sx, sy + yOff, sz + zSign * (storyD * 0.5 + 0.02));
                                group.add(beamX);
                            }
                            for (const xSign of [-1, 1]) {
                                const beamZ = new THREE.Mesh(new THREE.BoxGeometry(postT, beamH, storyD + 0.08), timberMaterial);
                                beamZ.position.set(sx + xSign * (storyW * 0.5 + 0.02), sy + yOff, sz);
                                group.add(beamZ);
                            }
                        }

                        if (story.level === 0) {
                            // Large ground-floor glass windows with timber lintels
                            const winW = Math.min(1.5, storyW * 0.22);
                            const winH = story.height * 0.58;
                            for (const zSign of [-1, 1]) {
                                for (const xFrac of [-0.28, 0.28]) {
                                    const win = new THREE.Mesh(new THREE.BoxGeometry(winW, winH, 0.08), windowMaterial);
                                    win.position.set(sx + xFrac * storyW, sy - 0.1, sz + zSign * (storyD * 0.5 + 0.05));
                                    group.add(win);
                                    const lintel = new THREE.Mesh(new THREE.BoxGeometry(winW + 0.22, 0.14, 0.14), timberMaterial);
                                    lintel.position.set(sx + xFrac * storyW, sy - 0.1 + winH * 0.5 + 0.07, sz + zSign * (storyD * 0.5 + 0.04));
                                    group.add(lintel);
                                }
                            }
                        } else {
                            // Structural bay posts every ~2.4m + diagonal corner braces + jetty corbels
                            const bayCountX = Math.max(1, Math.floor(storyW / 2.4));
                            for (let b = 1; b < bayCountX; b++) {
                                const bx = sx - storyW * 0.5 + (b / bayCountX) * storyW;
                                for (const zSign of [-1, 1]) {
                                    const stud = new THREE.Mesh(new THREE.BoxGeometry(0.16, story.height, 0.14), timberMaterial);
                                    stud.position.set(bx, sy, sz + zSign * (storyD * 0.5 + 0.02));
                                    group.add(stud);
                                }
                            }
                            const braceLen = Math.hypot(1.1, story.height * 0.72);
                            for (const zSign of [-1, 1]) {
                                for (const xSign of [-1, 1]) {
                                    const brace = new THREE.Mesh(new THREE.BoxGeometry(0.14, braceLen, 0.14), timberMaterial);
                                    brace.position.set(sx + xSign * (storyW * 0.5 - 0.65), sy, sz + zSign * (storyD * 0.5 + 0.02));
                                    brace.rotation.z = xSign * 0.65;
                                    group.add(brace);
                                }
                            }
                            // Angled corbel brackets supporting the cantilevered jetty overhang
                            if (storyW > prevW + 0.1) {
                                const corbelCount = Math.max(2, Math.floor(storyW / 2.2));
                                for (let c = 0; c < corbelCount; c++) {
                                    const cx = sx - storyW * 0.42 + (c / Math.max(1, corbelCount - 1)) * storyW * 0.84;
                                    for (const zSign of [-1, 1]) {
                                        const corbel = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.42, 0.34), timberMaterial);
                                        corbel.position.set(cx, story.y - 0.18, sz + zSign * (prevD * 0.5 + 0.12));
                                        corbel.rotation.x = zSign * 0.45;
                                        group.add(corbel);
                                    }
                                }
                            }
                        }
                    }
                    prevW = storyW;
                    prevD = storyD;
                    topY = story.y + story.height;
                    topW = storyW;
                    topD = storyD;
                    topOffsetX = sx;
                }
            } else {
                const mainGeometry = building.type === 'dome' || building.type === 'buried_dome'
                    ? new THREE.SphereGeometry(Math.max(x, z) * 0.55, seg, levelSpec.seg(5, 3), 0, Math.PI * 2, 0, Math.PI / 2)
                    : building.type === 'observatory'
                        ? new THREE.CylinderGeometry(x * 0.45, x * 0.55, y, seg)
                        : building.type === 'arch'
                            ? new THREE.BoxGeometry(x * 0.34, y, z)
                            : building.type === 'silo'
                                ? new THREE.CylinderGeometry(x * 0.42, x * 0.42, y, 12)
                                : (building.type === 'tower' || building.type === 'ruined_tower')
                                    ? new THREE.CylinderGeometry(x * 0.36, x * 0.44, y, 10)
                                    : new THREE.BoxGeometry(x, y, z);

                const main = new THREE.Mesh(mainGeometry, wallMaterial);
                main.position.y = y * 0.5;
                group.add(main);
            }

            // Wings
            if (levelSpec.keep(2) && Array.isArray(building.wings)) {
                const wingRoofStyle = building.roof?.style === 'hipped' ? 'hipped' : 'gabled';
                for (const wing of building.wings) {
                    const wh = Math.min(wing.height, Math.max(2.6, topY - 0.7));
                    const wingFoundation = new THREE.Mesh(new THREE.BoxGeometry(wing.width, 8.0, wing.depth), foundationMaterial);
                    wingFoundation.position.set(wing.offsetX, -3.82, wing.offsetZ);
                    group.add(wingFoundation);

                    const wingMesh = new THREE.Mesh(new THREE.BoxGeometry(wing.width, wh, wing.depth), wallMaterial);
                    wingMesh.position.set(wing.offsetX, wh * 0.5, wing.offsetZ);
                    group.add(wingMesh);
                    if (building.roof && !['dome', 'buried_dome', 'arch', 'ruined_tower'].includes(building.type)) {
                        const wOverhang = building.roof.overhang || 0.25;
                        const wrw = wing.width + wOverhang * 2;
                        const wrd = wing.depth + wOverhang * 2;
                        const wrh = Math.max(0.7, Math.min(wing.width, wing.depth) * (building.roof.pitch || 0.35));
                        const attachedOnX = Math.abs(wing.offsetX) >= Math.abs(wing.offsetZ);
                        const slopeDir = attachedOnX
                            ? (wing.offsetX >= 0 ? '+x' : '-x')
                            : (wing.offsetZ >= 0 ? '+z' : '-z');
                        const useShed = wh < topY - 0.3;
                        const wingRoofGeo = useShed
                            ? this._buildShedRoofGeo(wrw, wrh * 0.75, wrd, slopeDir)
                            : wingRoofStyle === 'hipped'
                                ? this._buildHippedRoofGeo(wrw, wrh, wrd)
                                : this._buildGabledRoofGeo(wrw, wrh, wrd, attachedOnX ? 'x' : 'z');
                        const wingRoof = new THREE.Mesh(wingRoofGeo, roofMaterial);
                        wingRoof.position.set(wing.offsetX, wh, wing.offsetZ);
                        group.add(wingRoof);
                    }
                }
            }

            // Doors & windows on box/multi-story buildings
            if (levelSpec.keep(2) && !['dome', 'buried_dome', 'observatory', 'arch', 'tower', 'ruined_tower'].includes(building.type)) {
                const doorMesh = new THREE.Mesh(new THREE.BoxGeometry(0.95, 2.05, 0.12), doorMaterial);
                doorMesh.position.set(0, 1.02, z * 0.5 + 0.03);
                group.add(doorMesh);

                // Entrance extension: exterior stone steps + porch / columned portico / cantilevered canopy / veranda / airlock
                if (building.entrance) {
                    const ent = building.entrance;
                    const ew = ent.width || 3.0;
                    const ed = ent.depth || 1.8;
                    const eh = ent.height || 3.0;
                    const frontZ = z * 0.5;
                    const frontBlockedByWing = (building.wings || []).some(w =>
                        Math.abs(w.offsetX || 0) < (w.width || 4) * 0.5 + ew * 0.5 &&
                        ((w.offsetZ || 0) + (w.depth || 4) * 0.5) > frontZ - 0.4
                    );

                    // Full exterior staircase reaching down to ground level on slopes
                    const totalDrop = Math.max(0.32, building._entranceDrop || 0);
                    const stepCount = Math.max(ent.steps || 3, Math.ceil(totalDrop / 0.24));
                    const stairRun = stepCount * 0.32;
                    const stairCarriage = new THREE.Mesh(new THREE.BoxGeometry(ew + 0.3, totalDrop + 1.2, stairRun + ed), foundationMaterial);
                    stairCarriage.position.set(0, -(totalDrop + 1.2) * 0.5, frontZ + (stairRun + ed) * 0.5);
                    group.add(stairCarriage);

                    for (let stIdx = 0; stIdx < stepCount; stIdx++) {
                        const frac = (stIdx + 1) / stepCount;
                        const treadD = ed + (stepCount - stIdx) * 0.32;
                        const treadY = -totalDrop + frac * totalDrop;
                        const stepMesh = new THREE.Mesh(new THREE.BoxGeometry(ew + (stepCount - stIdx) * 0.14, 0.24, treadD), foundationMaterial);
                        stepMesh.position.set(0, treadY - 0.12, frontZ + treadD * 0.5);
                        group.add(stepMesh);
                    }

                    if (!frontBlockedByWing) {

                    if (ent.kind === 'columned_portico') {
                        const colCount = 4;
                        for (let c = 0; c < colCount; c++) {
                            const cx = -ew * 0.44 + (c / (colCount - 1)) * (ew * 0.88);
                            const col = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.22, eh, 10), foundationMaterial);
                            col.position.set(cx, eh * 0.5, frontZ + ed - 0.22);
                            group.add(col);
                        }
                        const entablature = new THREE.Mesh(new THREE.BoxGeometry(ew + 0.3, 0.36, ed + 0.15), foundationMaterial);
                        entablature.position.set(0, eh + 0.18, frontZ + ed * 0.5);
                        group.add(entablature);
                        const pediment = new THREE.Mesh(this._buildGabledRoofGeo(ew + 0.5, Math.max(0.9, ew * 0.22), ed + 0.25, 'z'), roofMaterial);
                        pediment.position.set(0, eh + 0.36, frontZ + ed * 0.5);
                        group.add(pediment);
                    } else if (ent.kind === 'veranda_boardwalk') {
                        const postCount = Math.max(3, Math.round(ew / 2.6) + 1);
                        for (let c = 0; c < postCount; c++) {
                            const cx = -ew * 0.46 + (c / Math.max(1, postCount - 1)) * (ew * 0.92);
                            const post = new THREE.Mesh(new THREE.BoxGeometry(0.16, eh, 0.16), trimMaterial);
                            post.position.set(cx, eh * 0.5, frontZ + ed - 0.15);
                            group.add(post);
                        }
                        const verandaRoof = new THREE.Mesh(this._buildShedRoofGeo(ew + 0.4, 0.75, ed + 0.25, '+z'), roofMaterial);
                        verandaRoof.position.set(0, eh, frontZ + ed * 0.5);
                        group.add(verandaRoof);
                    } else if (ent.kind === 'cantilevered_canopy') {
                        const slab = new THREE.Mesh(new THREE.BoxGeometry(ew + 0.4, 0.22, ed + 0.2), roofMaterial);
                        slab.position.set(0, eh * 0.86, frontZ + ed * 0.5);
                        group.add(slab);
                    } else if (ent.kind === 'airlock_vestibule') {
                        const airlock = new THREE.Mesh(new THREE.BoxGeometry(ew, eh * 0.88, ed), wallMaterial);
                        airlock.position.set(0, eh * 0.44, frontZ + ed * 0.5);
                        group.add(airlock);
                        const beacon = new THREE.Mesh(new THREE.BoxGeometry(ew * 0.65, 0.14, 0.12), windowMaterial);
                        beacon.position.set(0, eh * 0.82, frontZ + ed + 0.03);
                        group.add(beacon);
                    } else {
                        // gabled_porch / arched_stoop
                        for (const side of [-1, 1]) {
                            const post = new THREE.Mesh(new THREE.BoxGeometry(0.20, eh * 0.88, 0.20), trimMaterial);
                            post.position.set(side * (ew * 0.44), eh * 0.44, frontZ + ed - 0.16);
                            group.add(post);
                        }
                        const porchRoof = new THREE.Mesh(this._buildGabledRoofGeo(ew + 0.4, 0.85, ed + 0.25, 'z'), roofMaterial);
                        porchRoof.position.set(0, eh * 0.88, frontZ + ed * 0.5);
                        group.add(porchRoof);
                    }
                    }
                }

                const storyList = stories || [{ width: x, height: y, depth: z, y: 0 }];
                for (let sIdx = 0; sIdx < storyList.length; sIdx++) {
                    const st = storyList[sIdx];
                    const winY = st.y + st.height * 0.55;
                    const winGeo = new THREE.BoxGeometry(0.85, 0.95, 0.1);
                    const winSideGeo = new THREE.BoxGeometry(0.1, 0.95, 0.85);
                    const xSlots = Math.max(1, Math.floor((st.width - 1.2) / 2.6));
                    for (let wi = 0; wi < xSlots; wi++) {
                        const wx = xSlots === 1 ? 0 : -((xSlots - 1) * 1.1) + wi * 2.2;
                        if (sIdx === 0 && Math.abs(wx) < 0.8) continue; // skip front door
                        const wFront = new THREE.Mesh(winGeo, windowMaterial);
                        wFront.position.set(wx, winY, st.depth * 0.5 + 0.03);
                        group.add(wFront);
                        const wBack = new THREE.Mesh(winGeo, windowMaterial);
                        wBack.position.set(wx, winY, -st.depth * 0.5 - 0.03);
                        group.add(wBack);
                    }
                    const zSlots = Math.max(1, Math.floor((st.depth - 1.2) / 2.6));
                    for (let zi = 0; zi < zSlots; zi++) {
                        const wz = zSlots === 1 ? 0 : -((zSlots - 1) * 1.1) + zi * 2.2;
                        const wRight = new THREE.Mesh(winSideGeo, windowMaterial);
                        wRight.position.set(st.width * 0.5 + 0.03, winY, wz);
                        group.add(wRight);
                        const wLeft = new THREE.Mesh(winSideGeo, windowMaterial);
                        wLeft.position.set(-st.width * 0.5 - 0.03, winY, wz);
                        group.add(wLeft);
                    }
                }
            }

            // Procedural roof (always flush with topY, topW, topD)
            if (building.roof && !['dome', 'buried_dome', 'arch', 'ruined_tower'].includes(building.type)) {
                const rStyle = building.roof.style;
                const overhang = building.roof.overhang || 0.3;
                const rw = topW + overhang * 2;
                const rd = topD + overhang * 2;
                const rh = Math.max(1.2, Math.min(topW, topD) * (building.roof.pitch || 0.4));
                let roofMesh = null;

                if (rStyle === 'gabled') {
                    roofMesh = new THREE.Mesh(this._buildGabledRoofGeo(rw, rh, rd), roofMaterial);
                    roofMesh.position.set(topOffsetX, topY, 0);
                } else if (rStyle === 'hipped') {
                    roofMesh = new THREE.Mesh(this._buildHippedRoofGeo(rw, rh, rd), roofMaterial);
                    roofMesh.position.set(topOffsetX, topY, 0);
                } else if (rStyle === 'sawtooth') {
                    // Industrial north-light multi-bay sawtooth roof with glazed vertical skylight strips
                    const sawGroup = new THREE.Group();
                    const bays = Math.max(3, Math.min(5, Math.round(rd / 3.8)));
                    const bayD = rd / bays;
                    const sawH = Math.min(2.1, bayD * 0.52);
                    for (let b = 0; b < bays; b++) {
                        const bz = -rd * 0.5 + (b + 0.5) * bayD;
                        const bayGeo = this._buildShedRoofGeo(rw, sawH, bayD, '-z');
                        const bayMesh = new THREE.Mesh(bayGeo, roofMaterial);
                        bayMesh.position.set(0, 0, bz);
                        sawGroup.add(bayMesh);
                        const skylight = new THREE.Mesh(new THREE.BoxGeometry(rw * 0.92, sawH * 0.72, 0.10), windowMaterial);
                        skylight.position.set(0, sawH * 0.45, bz - bayD * 0.5 + 0.04);
                        sawGroup.add(skylight);
                    }
                    sawGroup.position.set(topOffsetX, topY, 0);
                    roofMesh = sawGroup;
                } else if (rStyle === 'clerestory') {
                    // Heavy hall / foundry / arcade roof with raised central clerestory monitor lantern
                    const clGroup = new THREE.Group();
                    const lowerRoof = new THREE.Mesh(this._buildHippedRoofGeo(rw, rh * 0.58, rd), roofMaterial);
                    clGroup.add(lowerRoof);
                    const monW = rw * 0.62;
                    const monD = rd * 0.44;
                    const monH = 1.35;
                    const monitor = new THREE.Mesh(new THREE.BoxGeometry(monW, monH, monD), wallMaterial);
                    monitor.position.set(0, rh * 0.45 + monH * 0.5, 0);
                    clGroup.add(monitor);
                    for (const side of [-1, 1]) {
                        const clWin = new THREE.Mesh(new THREE.BoxGeometry(monW * 0.88, monH * 0.55, 0.10), windowMaterial);
                        clWin.position.set(0, rh * 0.45 + monH * 0.55, side * (monD * 0.5 + 0.03));
                        clGroup.add(clWin);
                    }
                    const monCap = new THREE.Mesh(this._buildGabledRoofGeo(monW + 0.35, 0.65, monD + 0.35, 'x'), roofMaterial);
                    monCap.position.set(0, rh * 0.45 + monH, 0);
                    clGroup.add(monCap);
                    clGroup.position.set(topOffsetX, topY, 0);
                    roofMesh = clGroup;
                } else if (rStyle === 'dome') {
                    roofMesh = new THREE.Mesh(new THREE.SphereGeometry(Math.min(rw, rd) * 0.48, seg, 4, 0, Math.PI * 2, 0, Math.PI / 2), accentMaterial);
                    roofMesh.position.y = topY;
                } else if (rStyle === 'spire') {
                    const spireR = Math.min(rw, rd) * 0.36;
                    const collar = new THREE.Mesh(new THREE.CylinderGeometry(spireR * 1.05, spireR * 1.15, rh * 0.25, 8), roofMaterial);
                    collar.position.y = topY + rh * 0.125;
                    group.add(collar);
                    roofMesh = new THREE.Mesh(new THREE.ConeGeometry(spireR, rh * 1.9, 8), accentMaterial);
                    roofMesh.position.y = topY + rh * 0.25 + rh * 0.95;
                } else if (rStyle === 'pagoda') {
                    const pagR = Math.max(rw, rd) * 0.68;
                    const pagProfile = [
                        new THREE.Vector2(pagR * 0.96, 0),
                        new THREE.Vector2(pagR, rh * 0.26),
                        new THREE.Vector2(pagR * 0.65, rh * 0.22),
                        new THREE.Vector2(pagR * 0.28, rh * 0.62),
                        new THREE.Vector2(0, rh * 0.95)
                    ];
                    roofMesh = new THREE.Mesh(new THREE.LatheGeometry(pagProfile, 12), accentMaterial);
                    roofMesh.position.y = topY;
                } else if (rStyle === 'mushroom_cap') {
                    roofMesh = new THREE.Mesh(new THREE.SphereGeometry(Math.max(rw, rd) * 0.56, seg, 4, 0, Math.PI * 2, 0, Math.PI * 0.55), accentMaterial);
                    roofMesh.scale.y = 0.55;
                    roofMesh.position.y = topY;
                } else if (rStyle === 'crystal_crest') {
                    roofMesh = new THREE.Mesh(new THREE.OctahedronGeometry(Math.min(rw, rd) * 0.45, 0), accentMaterial);
                    roofMesh.scale.y = 1.4;
                    roofMesh.position.y = topY + rh * 0.4;
                } else if (rStyle === 'flat_parapet') {
                    const parapetGroup = new THREE.Group();
                    const deck = new THREE.Mesh(new THREE.BoxGeometry(rw, 0.25, rd), roofMaterial);
                    deck.position.y = 0.125;
                    parapetGroup.add(deck);
                    const pH = 0.55;
                    const pT = 0.3;
                    const pN = new THREE.Mesh(new THREE.BoxGeometry(rw, pH, pT), foundationMaterial);
                    pN.position.set(0, pH * 0.5, -rd * 0.5 + pT * 0.5);
                    const pS = new THREE.Mesh(new THREE.BoxGeometry(rw, pH, pT), foundationMaterial);
                    pS.position.set(0, pH * 0.5, rd * 0.5 - pT * 0.5);
                    const pE = new THREE.Mesh(new THREE.BoxGeometry(pT, pH, rd), foundationMaterial);
                    pE.position.set(rw * 0.5 - pT * 0.5, pH * 0.5, 0);
                    const pW = new THREE.Mesh(new THREE.BoxGeometry(pT, pH, rd), foundationMaterial);
                    pW.position.set(-rw * 0.5 + pT * 0.5, pH * 0.5, 0);
                    parapetGroup.add(pN, pS, pE, pW);
                    parapetGroup.position.set(topOffsetX, topY, 0);
                    roofMesh = parapetGroup;
                }
                if (roofMesh) group.add(roofMesh);
            }

            if (levelSpec.keep(2) && ['dome', 'observatory', 'laboratory', 'power_station'].includes(building.type)) {
                const top = new THREE.Mesh(new THREE.CylinderGeometry(x * 0.52, x * 0.52, 0.35, seg), trimMaterial);
                top.position.y = topY + 0.2;
                group.add(top);
            }

            if (levelSpec.keep(1)) {
                for (const attachment of building.attachments || []) {
                    if (attachment.type === 'antenna') {
                        const antenna = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.18, attachment.height, 4), trimMaterial);
                        antenna.position.y = topY + attachment.height * 0.5;
                        group.add(antenna);
                    } else if (attachment.type === 'awning') {
                        const awning = new THREE.Mesh(new THREE.BoxGeometry(topW * 0.8, 0.12, topD * 0.28), accentMaterial);
                        awning.position.set(0, topY * 0.45, topD * 0.52);
                        group.add(awning);
                    } else if (attachment.type === 'chimney') {
                        const sideSign = attachment.side === 'left' ? -1 : 1;
                        const ridgeAlongX = topW >= topD;
                        const cx = (typeof topOffsetX === 'number' ? topOffsetX : 0) + (ridgeAlongX ? sideSign * Math.min(topW * 0.22, 1.8) : 0);
                        const cz = (typeof topOffsetZ === 'number' ? topOffsetZ : 0) + (ridgeAlongX ? 0 : sideSign * Math.min(topD * 0.22, 1.8));
                        const roofH = Math.max(1.2, Math.min(topW, topD) * (building.roof?.pitch || 0.4));
                        const baseY = topY - 0.6;
                        const peakY = topY + roofH + 1.05;
                        const stackH = peakY - baseY;
                        const stack = new THREE.Mesh(new THREE.BoxGeometry(0.8, stackH, 0.8), foundationMaterial);
                        stack.position.set(cx, baseY + stackH * 0.5, cz);
                        group.add(stack);
                        const coping = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.14, 0.95), trimMaterial);
                        coping.position.set(cx, peakY + 0.04, cz);
                        group.add(coping);
                        const potCount = attachment.pots || 1;
                        for (let p = 0; p < potCount; p++) {
                            const pot = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.13, 0.35, 8), roofMaterial);
                            pot.position.set(cx + (potCount === 2 ? (p === 0 ? -0.18 : 0.18) : 0), peakY + 0.24, cz);
                            group.add(pot);
                        }
                    } else if (attachment.type === 'exhausts') {
                        const stackH = attachment.height || 14;
                        const sx = topW * 0.5 + 1.2;
                        const plinth = new THREE.Mesh(new THREE.BoxGeometry(1.8, 1.4, 1.8), foundationMaterial);
                        plinth.position.set(sx, 0.7, 0);
                        group.add(plinth);
                        const stack = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.75, stackH, 8), foundationMaterial);
                        stack.position.set(sx, 1.4 + stackH * 0.5, 0);
                        group.add(stack);
                    } else if (attachment.type === 'process_tanks') {
                        // Refinery vertical fractionating tanks + overhead pipe bridge (no brick chimney!)
                        const tx = topW * 0.5 + 2.6;
                        for (let t = 0; t < 2; t++) {
                            const tz = (t - 0.5) * 4.2;
                            const tankH = y * (0.95 + t * 0.25);
                            const tank = new THREE.Mesh(new THREE.CylinderGeometry(1.55, 1.55, tankH + 4.0, 12), trimMaterial);
                            tank.position.set(tx, tankH * 0.5 - 2.0, tz);
                            group.add(tank);
                            const cap = new THREE.Mesh(new THREE.SphereGeometry(1.55, 12, 6, 0, Math.PI * 2, 0, Math.PI * 0.5), roofMaterial);
                            cap.position.set(tx, tankH, tz);
                            group.add(cap);
                        }
                        const pipeBridge = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.28, 3.2, 8), roofMaterial);
                        pipeBridge.rotation.z = Math.PI * 0.5;
                        pipeBridge.position.set(topW * 0.5 + 1.3, y * 0.72, -2.1);
                        group.add(pipeBridge);
                    } else if (attachment.type === 'grain_silos') {
                        const sx = -topW * 0.5 - 2.4;
                        for (let t = 0; t < 2; t++) {
                            const sz = (t - 0.5) * 3.8;
                            const siloH = y * 1.25;
                            const cyl = new THREE.Mesh(new THREE.CylinderGeometry(1.45, 1.45, siloH + 4.0, 12), trimMaterial);
                            cyl.position.set(sx, siloH * 0.5 - 2.0, sz);
                            group.add(cyl);
                            const cone = new THREE.Mesh(new THREE.ConeGeometry(1.55, 1.2, 12), roofMaterial);
                            cone.position.set(sx, siloH + 0.6, sz);
                            group.add(cone);
                        }
                    } else if (attachment.type === 'cupola') {
                        const roofPeak = topY + Math.max(1.2, Math.min(topW, topD) * (building.roof?.pitch || 0.4));
                        const lantern = new THREE.Mesh(new THREE.CylinderGeometry(0.85, 0.92, 1.6, 8), wallMaterial);
                        lantern.position.set(topOffsetX, roofPeak + 0.6, 0);
                        group.add(lantern);
                        const cupolaCap = new THREE.Mesh(new THREE.SphereGeometry(0.92, 10, 6, 0, Math.PI * 2, 0, Math.PI * 0.55), roofMaterial);
                        cupolaCap.position.set(topOffsetX, roofPeak + 1.4, 0);
                        group.add(cupolaCap);
                    } else if (attachment.type === 'roof_equipment') {
                        const unit = new THREE.Mesh(new THREE.BoxGeometry(1.6, 0.85, 1.4), trimMaterial);
                        unit.position.set(topOffsetX + topW * 0.22, topY + 0.45, topD * 0.15);
                        group.add(unit);
                    }
                }
            }
            return group;
        }, { size: maxDim * 0.25, levels: 4, name: building.type || 'building' });

        lod.position.set(building.position.x, building.position.y, building.position.z);
        lod.rotation.y = building.rotation || 0;
        lod.userData.buildingId = building.id;
        return lod;
    }

    _buildGabledRoofGeo(rw, rh, rd, ridgeAxis = null) {
        const hw = rw * 0.5;
        const hd = rd * 0.5;
        const useX = ridgeAxis ? ridgeAxis === 'x' : rw >= rd;
        let positions;
        if (useX) {
            // Ridge along X axis
            positions = new Float32Array([
                // Front slope
                -hw, 0, hd,   hw, 0, hd,   hw, rh, 0,
                -hw, 0, hd,   hw, rh, 0,  -hw, rh, 0,
                // Back slope
                hw, 0, -hd,  -hw, 0, -hd, -hw, rh, 0,
                hw, 0, -hd,  -hw, rh, 0,   hw, rh, 0,
                // Left gable
                -hw, 0, -hd, -hw, 0, hd,  -hw, rh, 0,
                // Right gable
                hw, 0, hd,    hw, 0, -hd,  hw, rh, 0
            ]);
        } else {
            // Ridge along Z axis
            positions = new Float32Array([
                // Left slope
                -hw, 0, -hd, -hw, 0, hd,   0, rh, hd,
                -hw, 0, -hd,  0, rh, hd,   0, rh, -hd,
                // Right slope
                hw, 0, hd,    hw, 0, -hd,  0, rh, -hd,
                hw, 0, hd,    0, rh, -hd,  0, rh, hd,
                // Front gable
                -hw, 0, hd,   hw, 0, hd,   0, rh, hd,
                // Back gable
                hw, 0, -hd,  -hw, 0, -hd,  0, rh, -hd
            ]);
        }
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
        geo.computeVertexNormals();
        return geo;
    }

    _buildShedRoofGeo(rw, rh, rd, slopeDir = '+z') {
        const hw = rw * 0.5;
        const hd = rd * 0.5;
        // High edge touches the main building wall; low edge slopes outward in slopeDir
        const hNW = (slopeDir === '+z' || slopeDir === '+x') ? rh : 0;
        const hNE = (slopeDir === '+z' || slopeDir === '-x') ? rh : 0;
        const hSW = (slopeDir === '-z' || slopeDir === '+x') ? rh : 0;
        const hSE = (slopeDir === '-z' || slopeDir === '-x') ? rh : 0;
        const positions = new Float32Array([
            // Top sloped plane
            -hw, hSW, hd,   hw, hSE, hd,   hw, hNE, -hd,
            -hw, hSW, hd,   hw, hNE, -hd, -hw, hNW, -hd,
            // Front face (+Z)
            -hw, 0, hd,     hw, 0, hd,     hw, hSE, hd,
            -hw, 0, hd,     hw, hSE, hd,  -hw, hSW, hd,
            // Back face (-Z)
            hw, 0, -hd,    -hw, 0, -hd,   -hw, hNW, -hd,
            hw, 0, -hd,    -hw, hNW, -hd,  hw, hNE, -hd,
            // Left face (-X)
            -hw, 0, -hd,   -hw, 0, hd,    -hw, hSW, hd,
            -hw, 0, -hd,   -hw, hSW, hd,  -hw, hNW, -hd,
            // Right face (+X)
            hw, 0, hd,      hw, 0, -hd,    hw, hNE, -hd,
            hw, 0, hd,      hw, hNE, -hd,  hw, hSE, hd
        ]);
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
        geo.computeVertexNormals();
        return geo;
    }

    _createHedgerowOrBush(plant, culture, environment = null) {
        const group = new THREE.Group();
        group.name = plant.id || plant.variant;
        const groundY = this.getSurfaceHeight(plant.position.x, plant.position.z, environment);
        const isHedge = plant.variant === 'hedgerow';
        group.position.set(plant.position.x, groundY - (isHedge ? 0.15 : 0.1), plant.position.z);
        if (isHedge) {
            group.rotation.y = this.seedAngle(plant.seed);
        }

        const leafMat = createMaterialSkin({
            skinKind: 'weave',
            culture,
            color: isHedge ? 0x3b6b35 : 0x487a3e,
            texSize: 128,
            seed: `${plant.seed}:foliage`
        });

        const h = plant.height || (isHedge ? 1.6 : 1.3);
        const lobeCount = isHedge ? 5 : 4;
        const span = isHedge ? (plant.length || 4.2) : 1.2;
        for (let i = 0; i < lobeCount; i++) {
            const frac = lobeCount > 1 ? i / (lobeCount - 1) - 0.5 : 0;
            const r = (isHedge ? 0.65 : 0.55) * (0.85 + (i % 2) * 0.25);
            const lobe = new THREE.Mesh(new THREE.IcosahedronGeometry(r, 1), leafMat);
            if (isHedge) {
                lobe.position.set(frac * span, h * 0.42, ((i % 2) - 0.5) * 0.22);
                lobe.scale.set(1.15, 0.85, 0.95);
            } else {
                const angle = (i / lobeCount) * Math.PI * 2;
                lobe.position.set(Math.cos(angle) * 0.35, h * 0.4, Math.sin(angle) * 0.35);
                lobe.scale.set(1.05, 0.82, 1.05);
            }
            group.add(lobe);
        }
        return group;
    }

    _buildHippedRoofGeo(rw, rh, rd) {
        const hw = rw * 0.5;
        const hd = rd * 0.5;
        let positions;
        if (rw >= rd) {
            const rLen = Math.max(0.05, (rw - rd) * 0.5);
            positions = new Float32Array([
                // Front slope
                -hw, 0, hd,   hw, 0, hd,   rLen, rh, 0,
                -hw, 0, hd,   rLen, rh, 0, -rLen, rh, 0,
                // Back slope
                hw, 0, -hd,  -hw, 0, -hd, -rLen, rh, 0,
                hw, 0, -hd,  -rLen, rh, 0,  rLen, rh, 0,
                // Left hip
                -hw, 0, -hd, -hw, 0, hd,  -rLen, rh, 0,
                // Right hip
                hw, 0, hd,    hw, 0, -hd,  rLen, rh, 0
            ]);
        } else {
            const rLen = Math.max(0.05, (rd - rw) * 0.5);
            positions = new Float32Array([
                // Left slope
                -hw, 0, -hd, -hw, 0, hd,   0, rh, rLen,
                -hw, 0, -hd,  0, rh, rLen, 0, rh, -rLen,
                // Right slope
                hw, 0, hd,    hw, 0, -hd,  0, rh, -rLen,
                hw, 0, hd,    0, rh, -rLen, 0, rh, rLen,
                // Front hip
                -hw, 0, hd,   hw, 0, hd,   0, rh, rLen,
                // Back hip
                hw, 0, -hd,  -hw, 0, -hd,  0, rh, -rLen
            ]);
        }
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
        geo.computeVertexNormals();
        return geo;
    }

    _buildShedRoofGeo(rw, rh, rd, slopeDir = '+z') {
        const hw = rw * 0.5;
        const hd = rd * 0.5;
        // High edge touches the main building wall; low edge slopes outward in slopeDir
        const hNW = (slopeDir === '+z' || slopeDir === '+x') ? rh : 0;
        const hNE = (slopeDir === '+z' || slopeDir === '-x') ? rh : 0;
        const hSW = (slopeDir === '-z' || slopeDir === '+x') ? rh : 0;
        const hSE = (slopeDir === '-z' || slopeDir === '-x') ? rh : 0;
        const positions = new Float32Array([
            // Top sloped plane
            -hw, hSW, hd,   hw, hSE, hd,   hw, hNE, -hd,
            -hw, hSW, hd,   hw, hNE, -hd, -hw, hNW, -hd,
            // Front face (+Z)
            -hw, 0, hd,     hw, 0, hd,     hw, hSE, hd,
            -hw, 0, hd,     hw, hSE, hd,  -hw, hSW, hd,
            // Back face (-Z)
            hw, 0, -hd,    -hw, 0, -hd,   -hw, hNW, -hd,
            hw, 0, -hd,    -hw, hNW, -hd,  hw, hNE, -hd,
            // Left face (-X)
            -hw, 0, -hd,   -hw, 0, hd,    -hw, hSW, hd,
            -hw, 0, -hd,   -hw, hSW, hd,  -hw, hNW, -hd,
            // Right face (+X)
            hw, 0, hd,      hw, 0, -hd,    hw, hNE, -hd,
            hw, 0, hd,      hw, hNE, -hd,  hw, hSE, hd
        ]);
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
        geo.computeVertexNormals();
        return geo;
    }

    _createHedgerowOrBush(plant, culture, environment = null) {
        const group = new THREE.Group();
        group.name = plant.id || plant.variant;
        const groundY = this.getSurfaceHeight(plant.position.x, plant.position.z, environment);
        const isHedge = plant.variant === 'hedgerow';
        group.position.set(plant.position.x, groundY - (isHedge ? 0.15 : 0.1), plant.position.z);
        if (isHedge) {
            group.rotation.y = this.seedAngle(plant.seed);
        }

        const leafMat = createMaterialSkin({
            skinKind: 'weave',
            culture,
            color: isHedge ? 0x3b6b35 : 0x487a3e,
            texSize: 128,
            seed: `${plant.seed}:foliage`
        });

        const h = plant.height || (isHedge ? 1.6 : 1.3);
        const lobeCount = isHedge ? 5 : 4;
        const span = isHedge ? (plant.length || 4.2) : 1.2;
        for (let i = 0; i < lobeCount; i++) {
            const frac = lobeCount > 1 ? i / (lobeCount - 1) - 0.5 : 0;
            const r = (isHedge ? 0.65 : 0.55) * (0.85 + (i % 2) * 0.25);
            const lobe = new THREE.Mesh(new THREE.IcosahedronGeometry(r, 1), leafMat);
            if (isHedge) {
                lobe.position.set(frac * span, h * 0.42, ((i % 2) - 0.5) * 0.22);
                lobe.scale.set(1.15, 0.85, 0.95);
            } else {
                const angle = (i / lobeCount) * Math.PI * 2;
                lobe.position.set(Math.cos(angle) * 0.35, h * 0.4, Math.sin(angle) * 0.35);
                lobe.scale.set(1.05, 0.82, 1.05);
            }
            group.add(lobe);
        }
        return group;
    }

    renderPaths(environment) {
        const pathItems = environment.paths || [];
        const roads = environment.roads || [];
        if (!pathItems.length && !roads.length) return;
        const group = new THREE.Group();
        group.name = 'procedural-paths';
        const roadMat = createMaterialSkin({
            materialId: 'stone',
            skinKind: 'speckle',
            color: 0x4b5058,
            accent: 0x3a3f46,
            culture: environment.culture || null,
            texSize: 128,
            seed: `${environment.generator.seed}:roads`
        });
        roadMat.side = THREE.DoubleSide;
        roadMat.polygonOffset = true;
        roadMat.polygonOffsetFactor = -6;
        roadMat.polygonOffsetUnits = -6;
        if (roadMat.map) roadMat.map.repeat.set(2, 16);

        const waterLevel = environment.generator?.waterLevel ?? 0;
        const bridgeMat = new THREE.MeshLambertMaterial({ color: 0x6d5640 });
        for (const road of roads) {
            const rawPts = road.points || [];
            if (rawPts.length < 2) continue;
            const curve = new THREE.CatmullRomCurve3(
                rawPts.map(p => new THREE.Vector3(p.x, p.y || 0, p.z))
            );
            const totalLen = curve.getLength();
            const sampleCount = Math.max(rawPts.length * 2, Math.min(800, Math.ceil(totalLen / 1.5)));
            const pts = curve.getPoints(sampleCount);
            const halfW = (road.width || 4) * 0.5;
            const positions = [];
            const uvs = [];
            const indices = [];
            const samples = [];
            const rawBridge = [];
            for (let i = 0; i < pts.length; i++) {
                const curr = pts[i];
                const next = pts[Math.min(pts.length - 1, i + 1)];
                const prev = pts[Math.max(0, i - 1)];
                const dx = next.x - prev.x;
                const dz = next.z - prev.z;
                const len = Math.hypot(dx, dz) || 1;
                const nx = -dz / len;
                const nz = dx / len;
                const lx = curr.x + nx * halfW;
                const lz = curr.z + nz * halfW;
                const rx = curr.x - nx * halfW;
                const rz = curr.z - nz * halfW;
                const gl = this.getSurfaceHeight(lx, lz, environment);
                const gr = this.getSurfaceHeight(rx, rz, environment);
                const gc = this.getSurfaceHeight(curr.x, curr.z, environment);
                const rawIdx = Math.min(rawPts.length - 1, Math.round((i / Math.max(1, pts.length - 1)) * (rawPts.length - 1)));
                const isWater = Boolean(rawPts[rawIdx]?.isBridge) || Math.min(gl, gr) < waterLevel + 0.3;
                samples.push({ curr, prev, nx, nz, lx, lz, rx, rz, gl, gr, gc });
                rawBridge.push(isWater);
            }

            // Only mark contiguous water-crossing spans as bridges if they start AND end on dry land
            const bridgeFlags = new Array(pts.length).fill(false);
            let idx = 0;
            while (idx < rawBridge.length) {
                if (!rawBridge[idx]) {
                    idx++;
                    continue;
                }
                const start = idx;
                while (idx < rawBridge.length && rawBridge[idx]) idx++;
                const end = idx - 1;
                if (start > 0 && end < rawBridge.length - 1 && (end - start) <= 65) {
                    for (let k = start; k <= end; k++) bridgeFlags[k] = true;
                }
            }

            const shoulderW = 1.2;
            for (let i = 0; i < samples.length; i++) {
                const { curr, prev, nx, nz, lx, lz, rx, rz, gl, gr, gc } = samples[i];
                const isBridge = bridgeFlags[i];
                const deckY = Math.max(waterLevel + 1.8, curr.y, Math.max(gl, gr, gc) + 0.45);
                // 5-vertex-wide 3D roadbed: left toe, left edge, crowned center, right edge, right toe
                const ly = isBridge ? deckY : gl + 0.14;
                const cy = isBridge ? deckY : Math.max(gc, (gl + gr) * 0.5) + 0.18;
                const ry = isBridge ? deckY : gr + 0.14;
                const lToeY = isBridge ? deckY - 0.35 : gl - 0.55;
                const rToeY = isBridge ? deckY - 0.35 : gr - 0.55;
                positions.push(
                    lx + nx * shoulderW, lToeY, lz + nz * shoulderW,
                    lx, ly, lz,
                    curr.x, cy, curr.z,
                    rx, ry, rz,
                    rx - nx * shoulderW, rToeY, rz - nz * shoulderW
                );
                const v = i / Math.max(1, pts.length - 1);
                uvs.push(0, v, 0.2, v, 0.5, v, 0.8, v, 1, v);
                if (i < pts.length - 1) {
                    const base = i * 5;
                    indices.push(
                        base + 0, base + 1, base + 5, base + 1, base + 6, base + 5,
                        base + 1, base + 2, base + 6, base + 2, base + 7, base + 6,
                        base + 2, base + 3, base + 7, base + 3, base + 8, base + 7,
                        base + 3, base + 4, base + 8, base + 4, base + 9, base + 8
                    );
                }
                if (isBridge && i > 0 && bridgeFlags[i - 1]) {
                    const segLen = Math.hypot(curr.x - prev.x, curr.z - prev.z);
                    const angle = Math.atan2(curr.x - prev.x, curr.z - prev.z);
                    const midX = (curr.x + prev.x) * 0.5;
                    const midZ = (curr.z + prev.z) * 0.5;
                    for (const side of [-1, 1]) {
                        const rail = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.9, segLen + 0.15), bridgeMat);
                        rail.position.set(midX + nx * halfW * side, deckY + 0.45, midZ + nz * halfW * side);
                        rail.rotation.y = angle;
                        group.add(rail);
                    }
                    if (i % 4 === 0) {
                        const bedY = Math.min(gl, gr, waterLevel - 1.5);
                        const pierH = Math.max(1.0, deckY - bedY);
                        for (const side of [-0.85, 0.85]) {
                            const pier = new THREE.Mesh(new THREE.BoxGeometry(0.45, pierH, 0.45), bridgeMat);
                            pier.position.set(curr.x + nx * halfW * side, bedY + pierH * 0.5, curr.z + nz * halfW * side);
                            group.add(pier);
                        }
                    }
                }
            }
            const ribbonGeo = new THREE.BufferGeometry();
            ribbonGeo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
            ribbonGeo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
            ribbonGeo.setIndex(indices);
            ribbonGeo.computeVertexNormals();
            const ribbon = new THREE.Mesh(ribbonGeo, roadMat);
            ribbon.name = road.name || 'road-ribbon';
            ribbon.renderOrder = 3;
            group.add(ribbon);
        }

        // Seamless terrain-conforming junction & endpoint caps so angled road intersections never show V-notches
        const junctionPts = [];
        for (const road of roads) {
            const rawPts = road.points || [];
            if (rawPts.length < 2) continue;
            const halfW = (road.width || 4) * 0.5;
            for (const pt of [rawPts[0], rawPts[rawPts.length - 1]]) {
                const existing = junctionPts.find(j => Math.hypot(j.x - pt.x, j.z - pt.z) < 1.5);
                if (existing) {
                    existing.r = Math.max(existing.r, halfW);
                } else {
                    junctionPts.push({ x: pt.x, z: pt.z, r: halfW });
                }
            }
        }
        const capSegs = 16;
        for (const junc of junctionPts) {
            const cPos = [junc.x, this.getSurfaceHeight(junc.x, junc.z, environment) + 0.18, junc.z];
            const cUvs = [0.5, 0.5];
            const cIdx = [];
            for (let s = 0; s < capSegs; s++) {
                const a = (s / capSegs) * Math.PI * 2;
                const cosA = Math.cos(a);
                const sinA = Math.sin(a);
                const ix = junc.x + cosA * junc.r;
                const iz = junc.z + sinA * junc.r;
                const ox = junc.x + cosA * (junc.r + 1.2);
                const oz = junc.z + sinA * (junc.r + 1.2);
                cPos.push(
                    ix, this.getSurfaceHeight(ix, iz, environment) + 0.14, iz,
                    ox, this.getSurfaceHeight(ox, oz, environment) - 0.55, oz
                );
                cUvs.push(0.5 + 0.5 * cosA, 0.5 + 0.5 * sinA, 0.5 + 0.5 * cosA, 0.5 + 0.5 * sinA);
                const currIn = 1 + s * 2;
                const currOut = currIn + 1;
                const nextS = (s + 1) % capSegs;
                const nextIn = 1 + nextS * 2;
                const nextOut = nextIn + 1;
                cIdx.push(0, nextIn, currIn);
                cIdx.push(currIn, nextIn, nextOut, currIn, nextOut, currOut);
            }
            const capGeo = new THREE.BufferGeometry();
            capGeo.setAttribute('position', new THREE.Float32BufferAttribute(cPos, 3));
            capGeo.setAttribute('uv', new THREE.Float32BufferAttribute(cUvs, 2));
            capGeo.setIndex(cIdx);
            capGeo.computeVertexNormals();
            const capMesh = new THREE.Mesh(capGeo, roadMat);
            capMesh.name = 'road-junction-cap';
            capMesh.renderOrder = 3;
            group.add(capMesh);
        }

        // Render settlement footpaths (door-to-road, door-to-door) in warm sandstone-gravel tone
        const pathMat = createMaterialSkin({
            materialId: 'stone',
            skinKind: 'speckle',
            color: 0x99856c,
            accent: 0x7a6851,
            culture: environment.culture || null,
            texSize: 64,
            seed: `${environment.generator.seed}:footpaths`
        });
        pathMat.side = THREE.DoubleSide;
        pathMat.polygonOffset = true;
        pathMat.polygonOffsetFactor = -4;
        pathMat.polygonOffsetUnits = -4;

        const footpathGeos = [];
        for (const p of pathItems) {
            if (!Array.isArray(p.points) || p.points.length < 2) continue;
            const curve = new THREE.CatmullRomCurve3(
                p.points.map(pt => new THREE.Vector3(pt.x, this.getSurfaceHeight(pt.x, pt.z, environment), pt.z))
            );
            const totalLen = curve.getLength();
            if (totalLen < 0.3) continue;
            const sampleCount = Math.max(6, Math.min(48, Math.ceil(totalLen / 1.5)));
            const pts = curve.getPoints(sampleCount);
            const halfW = (p.width || 1.6) * 0.5;
            const positions = [];
            const uvs = [];
            const indices = [];
            for (let i = 0; i < pts.length; i++) {
                const curr = pts[i];
                const next = pts[Math.min(pts.length - 1, i + 1)];
                const prev = pts[Math.max(0, i - 1)];
                const dx = next.x - prev.x;
                const dz = next.z - prev.z;
                const len = Math.hypot(dx, dz) || 1;
                const nx = -dz / len;
                const nz = dx / len;
                const lx = curr.x + nx * halfW;
                const lz = curr.z + nz * halfW;
                const rx = curr.x - nx * halfW;
                const rz = curr.z - nz * halfW;
                const gc = this.getSurfaceHeight(curr.x, curr.z, environment);
                const ly = Math.max(this.getSurfaceHeight(lx, lz, environment), gc - 0.06) + 0.14;
                const ry = Math.max(this.getSurfaceHeight(rx, rz, environment), gc - 0.06) + 0.14;
                positions.push(lx, ly, lz, rx, ry, rz);
                const v = i / Math.max(1, pts.length - 1);
                uvs.push(0, v * 4, 1, v * 4);
                if (i < pts.length - 1) {
                    const b = i * 2;
                    indices.push(b, b + 1, b + 2, b + 1, b + 3, b + 2);
                }
            }
            const geo = new THREE.BufferGeometry();
            geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
            geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
            geo.setIndex(indices);
            geo.computeVertexNormals();
            footpathGeos.push(geo);
        }
        const mergedFootpaths = _mergeBufferGeometries(footpathGeos);
        if (mergedFootpaths) {
            const fpMesh = new THREE.Mesh(mergedFootpaths, pathMat);
            fpMesh.name = 'settlement-footpaths';
            group.add(fpMesh);
        }

        this.root.add(group);
    }




    _createFieldCropTexture(crop, colorHex, accentHex) {
        const texSize = 128;
        const data = new Uint8Array(texSize * texSize * 4);
        const c1 = new THREE.Color(colorHex);
        const c2 = new THREE.Color(accentHex);
        const isFurrow = ['plowed_soil', 'wheat', 'barley', 'rapeseed', 'glow_grain'].includes(crop);
        for (let y = 0; y < texSize; y++) {
            for (let x = 0; x < texSize; x++) {
                const u = (x / texSize) * Math.PI * 2;
                const v = (y / texSize) * Math.PI * 2;
                const warp = Math.sin(u * 2 + Math.cos(v * 3)) * 0.35 + Math.cos(v * 4 - u * 2) * 0.2;
                const grain = (((Math.sin(x * 127.1 + y * 311.7) * 43758.5453) % 1) + 1) % 1;
                const wave = isFurrow
                    ? Math.max(0, Math.min(1, Math.sin((u + warp * 0.18) * 8) * 0.38 + 0.5 + (grain - 0.5) * 0.24))
                    : Math.max(0, Math.min(1, Math.sin(u * 3 + warp) * Math.cos(v * 4 - warp) * 0.35 + 0.5 + (grain - 0.5) * 0.25));
                const c = c1.clone().lerp(c2, wave * (isFurrow ? 0.85 : 0.42));
                const idx = (y * texSize + x) * 4;
                data[idx] = Math.round(c.r * 255);
                data[idx + 1] = Math.round(c.g * 255);
                data[idx + 2] = Math.round(c.b * 255);
                data[idx + 3] = 255;
            }
        }
        const tex = new THREE.DataTexture(data, texSize, texSize, THREE.RGBAFormat);
        tex.wrapS = THREE.RepeatWrapping;
        tex.wrapT = THREE.RepeatWrapping;
        tex.minFilter = THREE.LinearMipmapLinearFilter;
        tex.magFilter = THREE.LinearFilter;
        tex.generateMipmaps = true;
        tex.repeat.set(4, 4);
        tex.needsUpdate = true;
        return new THREE.MeshLambertMaterial({
            color: 0xffffff,
            map: tex,
            side: THREE.DoubleSide,
            polygonOffset: true,
            polygonOffsetFactor: -3,
            polygonOffsetUnits: -3
        });
    }

    _buildTerrainMappedWallStrip(ax, az, bx, bz, thickness, height, getH) {
        const dx = bx - ax;
        const dz = bz - az;
        const totalLen = Math.hypot(dx, dz);
        if (totalLen < 0.4) return null;
        const steps = Math.max(1, Math.ceil(totalLen / 1.4));
        const halfT = thickness * 0.5;
        const nx = (-dz / totalLen) * halfT;
        const nz = (dx / totalLen) * halfT;

        const positions = [];
        const uvs = [];
        const indices = [];

        // 4 vertices per cross-section k: 0=left-bot, 1=right-bot, 2=right-top, 3=left-top
        for (let k = 0; k <= steps; k++) {
            const t = k / steps;
            const px = ax + dx * t;
            const pz = az + dz * t;
            const yL = getH(px - nx, pz - nz);
            const yC = getH(px, pz);
            const yR = getH(px + nx, pz + nz);
            const botY = Math.min(yL, yC, yR) - 0.30;
            const topY = Math.max(yL, yC, yR) + height;
            positions.push(
                px - nx, botY, pz - nz,
                px + nx, botY, pz + nz,
                px + nx, topY, pz + nz,
                px - nx, topY, pz - nz
            );
            const u = (t * totalLen) * 0.35;
            uvs.push(u, 0, u, 0, u, 1, u, 1);

            if (k < steps) {
                const b = k * 4;
                const n = (k + 1) * 4;
                // Left face (0, 3, n+3, n+0)
                indices.push(b + 0, b + 3, n + 3, b + 0, n + 3, n + 0);
                // Right face (1, n+1, n+2, 2)
                indices.push(b + 1, n + 1, n + 2, b + 1, n + 2, b + 2);
                // Top coping face (3, 2, n+2, n+3)
                indices.push(b + 3, b + 2, n + 2, b + 3, n + 2, n + 3);
            }
        }
        // Start cap (k = 0) & End cap (k = steps)
        indices.push(0, 1, 2, 0, 2, 3);
        const e = steps * 4;
        indices.push(e + 1, e + 0, e + 3, e + 1, e + 3, e + 2);

        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
        geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
        geo.setIndex(indices);
        geo.computeVertexNormals();
        return geo;
    }

    _buildTerrainMappedBandStrip(ax, az, bx, bz, thickness, yOffsetLow, yOffsetHigh, getH) {
        const dx = bx - ax;
        const dz = bz - az;
        const totalLen = Math.hypot(dx, dz);
        if (totalLen < 0.25) return null;
        const steps = Math.max(1, Math.ceil(totalLen / 1.4));
        const halfT = thickness * 0.5;
        const nx = (-dz / totalLen) * halfT;
        const nz = (dx / totalLen) * halfT;
        const positions = [];
        const uvs = [];
        const indices = [];

        for (let k = 0; k <= steps; k++) {
            const t = k / steps;
            const px = ax + dx * t;
            const pz = az + dz * t;
            const yL = getH(px - nx, pz - nz);
            const yC = getH(px, pz);
            const yR = getH(px + nx, pz + nz);
            const botY = Math.min(yL, yC, yR) + yOffsetLow;
            const topY = Math.max(yL, yC, yR) + yOffsetHigh;
            positions.push(
                px - nx, botY, pz - nz,
                px + nx, botY, pz + nz,
                px + nx, topY, pz + nz,
                px - nx, topY, pz - nz
            );
            const u = t * totalLen * 0.5;
            uvs.push(u, 0, u, 0, u, 1, u, 1);
            if (k < steps) {
                const b = k * 4;
                const n = (k + 1) * 4;
                indices.push(
                    b + 0, b + 3, n + 3, b + 0, n + 3, n + 0,
                    b + 1, n + 1, n + 2, b + 1, n + 2, b + 2,
                    b + 3, b + 2, n + 2, b + 3, n + 2, n + 3,
                    b + 0, n + 0, n + 1, b + 0, n + 1, b + 1
                );
            }
        }
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
        geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
        geo.setIndex(indices);
        geo.computeVertexNormals();
        return geo;
    }

    renderFieldBoundaries(environment) {
        const boundaries = environment.fieldBoundaries || [];
        const fields = environment.fields || [];
        if (!boundaries.length && !fields.length) return;
        const group = new THREE.Group();
        group.name = 'field-boundaries';
        const culture = environment.culture || null;
        const getH = (x, z) => this.getSurfaceHeight(x, z, environment);

        // 1. Exact terrain-mesh-hugging 8x8 bilinear rectangular/strip crop surfaces
        const cropMatCache = new Map();
        const orchardPositions = [];
        const cropTuftPositions = [];

        for (const field of fields) {
            const corners = field.corners && field.corners.length === 4 ? field.corners : null;
            const verts = field.vertices || [];
            if (!corners && verts.length < 3) continue;
            if (!cropMatCache.has(field.crop)) {
                cropMatCache.set(field.crop, this._createFieldCropTexture(field.crop, field.color, field.accent));
            }
            const fieldMat = cropMatCache.get(field.crop);
            const cx = field.center.x;
            const cz = field.center.z;
            const cosF = Math.cos(field.furrowAngle || 0);
            const sinF = Math.sin(field.furrowAngle || 0);

            const positions = [];
            const uvs = [];
            const indices = [];

            if (corners) {
                const [c00, c10, c11, c01] = corners;
                const gridN = 8;
                for (let iv = 0; iv <= gridN; iv++) {
                    const v = iv / gridN;
                    const leftX = c00.x + (c01.x - c00.x) * v;
                    const leftZ = c00.z + (c01.z - c00.z) * v;
                    const rightX = c10.x + (c11.x - c10.x) * v;
                    const rightZ = c10.z + (c11.z - c10.z) * v;
                    for (let iu = 0; iu <= gridN; iu++) {
                        const u = iu / gridN;
                        const vx = leftX + (rightX - leftX) * u;
                        const vz = leftZ + (rightZ - leftZ) * u;
                        positions.push(vx, getH(vx, vz) + 0.16, vz);
                        const dx = (vx - cx) * 0.045;
                        const dz = (vz - cz) * 0.045;
                        uvs.push(0.5 + dx * cosF + dz * sinF, 0.5 - dx * sinF + dz * cosF);
                    }
                }
                const stride = gridN + 1;
                for (let iv = 0; iv < gridN; iv++) {
                    for (let iu = 0; iu < gridN; iu++) {
                        const a = iv * stride + iu;
                        const b = a + 1;
                        const c = (iv + 1) * stride + iu;
                        const d = c + 1;
                        indices.push(a, c, b, b, c, d);
                    }
                }

                // Place orchard trees or standing crop tufts strictly inside the 4-corner bilinear parcel
                if (field.crop === 'orchard') {
                    for (const u of [0.22, 0.50, 0.78]) {
                        for (const v of [0.22, 0.50, 0.78]) {
                            const tx = (c00.x * (1 - u) + c10.x * u) * (1 - v) + (c01.x * (1 - u) + c11.x * u) * v;
                            const tz = (c00.z * (1 - u) + c10.z * u) * (1 - v) + (c01.z * (1 - u) + c11.z * u) * v;
                            orchardPositions.push({ x: tx, y: getH(tx, tz) - 0.05, z: tz });
                        }
                    }
                } else if (field.crop === 'wheat' || field.crop === 'rapeseed' || field.crop === 'barley') {
                    for (const u of [0.20, 0.40, 0.60, 0.80]) {
                        for (const v of [0.25, 0.50, 0.75]) {
                            const tx = (c00.x * (1 - u) + c10.x * u) * (1 - v) + (c01.x * (1 - u) + c11.x * u) * v;
                            const tz = (c00.z * (1 - u) + c10.z * u) * (1 - v) + (c01.z * (1 - u) + c11.z * u) * v;
                            cropTuftPositions.push({ x: tx, y: getH(tx, tz) + 0.04, z: tz });
                        }
                    }
                }
            } else {
                const rings = 4;
                positions.push(cx, getH(cx, cz) + 0.11, cz);
                uvs.push(0.5, 0.5);
                for (let r = 1; r <= rings; r++) {
                    const frac = r / rings;
                    for (let s = 0; s < verts.length; s++) {
                        const vx = cx + (verts[s].x - cx) * frac;
                        const vz = cz + (verts[s].z - cz) * frac;
                        positions.push(vx, getH(vx, vz) + 0.16, vz);
                        const dx = (vx - cx) * 0.04;
                        const dz = (vz - cz) * 0.04;
                        uvs.push(0.5 + dx * cosF - dz * sinF, 0.5 + dx * sinF + dz * cosF);
                    }
                }
                const n = verts.length;
                for (let s = 0; s < n; s++) indices.push(0, 1 + ((s + 1) % n), 1 + s);
                for (let r = 1; r < rings; r++) {
                    const rs = 1 + (r - 1) * n;
                    const nrs = 1 + r * n;
                    for (let s = 0; s < n; s++) {
                        const next = (s + 1) % n;
                        indices.push(rs + s, rs + next, nrs + s, rs + next, nrs + next, nrs + s);
                    }
                }
            }

            const fieldGeo = new THREE.BufferGeometry();
            fieldGeo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
            fieldGeo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
            fieldGeo.setIndex(indices);
            fieldGeo.computeVertexNormals();
            const fieldMesh = new THREE.Mesh(fieldGeo, fieldMat);
            fieldMesh.name = field.id || 'crop-field';
            group.add(fieldMesh);
        }

        if (orchardPositions.length > 0) {
            const dummy = new THREE.Object3D();
            const tGeo = new THREE.CylinderGeometry(0.14, 0.22, 1.8, 6);
            tGeo.translate(0, 0.9, 0);
            const cGeo = new THREE.IcosahedronGeometry(1.15, 1);
            cGeo.translate(0, 2.2, 0);
            const tMat = createMaterialSkin({ skinKind: 'grain', culture, color: 0x554027, texSize: 64, seed: 'orchard-t' });
            const cMat = createMaterialSkin({ skinKind: 'weave', culture, color: 0x4b7d3b, texSize: 64, seed: 'orchard-c' });
            const tInst = new THREE.InstancedMesh(tGeo, tMat, orchardPositions.length);
            const cInst = new THREE.InstancedMesh(cGeo, cMat, orchardPositions.length);
            for (let i = 0; i < orchardPositions.length; i++) {
                dummy.position.set(orchardPositions[i].x, orchardPositions[i].y, orchardPositions[i].z);
                dummy.scale.setScalar(0.85 + (i % 3) * 0.12);
                dummy.updateMatrix();
                tInst.setMatrixAt(i, dummy.matrix);
                cInst.setMatrixAt(i, dummy.matrix);
            }
            tInst.instanceMatrix.needsUpdate = true;
            cInst.instanceMatrix.needsUpdate = true;
            group.add(tInst, cInst);
        }

        if (cropTuftPositions.length > 0) {
            const dummy = new THREE.Object3D();
            const tuftGeo = new THREE.BoxGeometry(1.8, 0.55, 1.8);
            tuftGeo.translate(0, 0.28, 0);
            const tuftMat = createMaterialSkin({ skinKind: 'weave', culture, color: 0xcfa84c, texSize: 64, seed: 'crop-tufts' });
            const tuftInst = new THREE.InstancedMesh(tuftGeo, tuftMat, cropTuftPositions.length);
            for (let i = 0; i < cropTuftPositions.length; i++) {
                dummy.position.set(cropTuftPositions[i].x, cropTuftPositions[i].y, cropTuftPositions[i].z);
                dummy.scale.setScalar(1);
                dummy.updateMatrix();
                tuftInst.setMatrixAt(i, dummy.matrix);
            }
            tuftInst.instanceMatrix.needsUpdate = true;
            group.add(tuftInst);
        }

        // 2. Terrain-mapped perimeter boundaries (sheared vertically onto getSurfaceHeight!)
        //    Group stone walls by geological rock color so walls match regional sandstone/slate/gritstone/granite/fieldstone
        const fenceMat = createMaterialSkin({ skinKind: 'grain', culture, color: 0x6b4c32, texSize: 64, seed: `${environment.generator.seed}:fence` });
        const hedgeMat = createMaterialSkin({ skinKind: 'weave', culture, color: 0x3b6b35, texSize: 64, seed: `${environment.generator.seed}:hedge` });

        const wallBuckets = new Map();
        const fenceGeos = [];
        const hedgeGeos = [];

        for (const b of boundaries) {
            const ax = b.start.x;
            const az = b.start.z;
            const bx = b.end.x;
            const bz = b.end.z;
            const totalLen = Math.hypot(bx - ax, bz - az);
            if (totalLen < 0.8) continue;

            if (b.kind === 'stone_wall') {
                const strip = this._buildTerrainMappedWallStrip(ax, az, bx, bz, 0.55, 1.12, getH);
                if (strip) {
                    const colorHex = b.color || 0x7d6552;
                    const accentHex = b.accent || 0x5c4838;
                    const key = `${colorHex}:${accentHex}`;
                    if (!wallBuckets.has(key)) wallBuckets.set(key, { colorHex, accentHex, geos: [] });
                    wallBuckets.get(key).geos.push(strip);
                }
            } else if (b.kind === 'fence') {
                // Vertical posts grounded on terrain mesh every ~3.2m + sloped horizontal rails hugging terrain
                const postSteps = Math.max(1, Math.ceil(totalLen / 3.2));
                for (let k = 0; k <= postSteps; k++) {
                    const t = k / postSteps;
                    const px = ax + (bx - ax) * t;
                    const pz = az + (bz - az) * t;
                    const py = getH(px, pz);
                    const post = new THREE.BoxGeometry(0.18, 1.28, 0.18);
                    post.translate(px, py + 0.46, pz);
                    fenceGeos.push(post);
                }
                const lowerRail = this._buildTerrainMappedBandStrip(ax, az, bx, bz, 0.10, 0.38, 0.50, getH);
                const upperRail = this._buildTerrainMappedBandStrip(ax, az, bx, bz, 0.10, 0.78, 0.90, getH);
                if (lowerRail) fenceGeos.push(lowerRail);
                if (upperRail) fenceGeos.push(upperRail);
            } else {
                const strip = this._buildTerrainMappedWallStrip(ax, az, bx, bz, 1.15, 1.45, getH);
                if (strip) hedgeGeos.push(strip);
            }
        }

        for (const [key, bucket] of wallBuckets.entries()) {
            const mergedWall = _mergeBufferGeometries(bucket.geos);
            if (mergedWall) {
                const wallMat = createMaterialSkin({
                    skinKind: 'blocks',
                    culture,
                    color: bucket.colorHex,
                    accent: bucket.accentHex,
                    texSize: 64,
                    seed: `${environment.generator.seed}:wall:${key}`
                });
                const wMesh = new THREE.Mesh(mergedWall, wallMat);
                wMesh.name = 'stone-field-wall';
                group.add(wMesh);
            }
        }
        const mergedFence = _mergeBufferGeometries(fenceGeos);
        if (mergedFence) group.add(new THREE.Mesh(mergedFence, fenceMat));
        const mergedHedge = _mergeBufferGeometries(hedgeGeos);
        if (mergedHedge) group.add(new THREE.Mesh(mergedHedge, hedgeMat));

        // 3. Slope-following 5-bar wooden farm gates in boundary & road-crossing openings
        const gates = environment.fieldGates || [];
        const gateGeos = [];
        for (const gate of gates) {
            const w = gate.width || 3.6;
            const halfG = w * 0.5;
            const sinA = Math.sin(gate.angle || 0);
            const cosA = Math.cos(gate.angle || 0);
            const xL = gate.x - sinA * halfG;
            const zL = gate.z - cosA * halfG;
            const xR = gate.x + sinA * halfG;
            const zR = gate.z + cosA * halfG;
            const yL = getH(xL, zL);
            const yR = getH(xR, zR);

            const postL = new THREE.BoxGeometry(0.24, 1.48, 0.24);
            postL.translate(xL, yL + 0.56, zL);
            gateGeos.push(postL);
            const postR = new THREE.BoxGeometry(0.24, 1.48, 0.24);
            postR.translate(xR, yR + 0.56, zR);
            gateGeos.push(postR);

            for (const barY of [0.32, 0.56, 0.80, 1.04]) {
                const bar = this._buildTerrainMappedBandStrip(xL, zL, xR, zR, 0.08, barY, barY + 0.09, getH);
                if (bar) gateGeos.push(bar);
            }
        }
        const mergedGates = _mergeBufferGeometries(gateGeos);
        if (mergedGates) {
            const gateMesh = new THREE.Mesh(mergedGates, fenceMat);
            gateMesh.name = 'field-gates';
            group.add(gateMesh);
        }

        this.root.add(group);
    }

    renderRocks(environment) {
        const group = new THREE.Group();
        group.name = 'procedural-rocks';
        const culture = environment.culture || null;
        for (const rock of environment.generator.rocks || []) {
            if (environment.generator.isNearRoad?.(rock.x, rock.z, (rock.size || 2) + 4.0)) continue;
            const cfg = ROCK_SKIN_CONFIG[rock.kind] || ROCK_SKIN_CONFIG.boulder;
            const geometry = rock.kind === 'crystal'
                ? new THREE.OctahedronGeometry(rock.size, 0)
                : new THREE.IcosahedronGeometry(rock.size, 1);
            const material = createMaterialSkin({
                materialId: cfg.materialId,
                skinKind: cfg.skinKind,
                culture,
                color: rock.color || cfg.color,
                accent: rock.accent || null,
                texSize: 128,
                seed: rock.seed
            });
            const mesh = new THREE.Mesh(geometry, material);
            mesh.position.set(rock.x, this.getSurfaceHeight(rock.x, rock.z, environment) + rock.size * 0.32, rock.z);
            mesh.scale.set(1, 0.62 + (this.seedAngle(rock.seed) % 0.5), 0.82);
            mesh.rotation.set(0.2, rock.rotation, 0.1);
            group.add(mesh);
        }
        this.root.add(group);
    }




    _createWaterShaderMaterial(generator) {
        const isLava = generator.biome.name === 'volcanic';
        const deepHex = generator.biome.liquid || 0x123e6b;
        const shallowHex = isLava ? 0xff7b29 : 0x3ec6e0;
        return new THREE.ShaderMaterial({
            uniforms: {
                uTime: { value: 0 },
                uShallowColor: { value: new THREE.Color(shallowHex) },
                uDeepColor: { value: new THREE.Color(deepHex) },
                uSkyColor: { value: new THREE.Color(0xbfe6ff) },
                uFoamColor: { value: new THREE.Color(isLava ? 0xffd166 : 0xf0f9ff) },
                uSunDir: { value: new THREE.Vector3(0.55, 0.78, 0.35).normalize() },
                uIsLava: { value: isLava ? 1.0 : 0.0 }
            },
            vertexShader: /* glsl */ `
                attribute float aDepth;
                uniform float uTime;
                varying vec3 vWorldPos;
                varying float vDepth;
                void main() {
                    vec4 wp = modelMatrix * vec4(position, 1.0);
                    float wave = sin(wp.x * 0.22 + uTime * 1.4) * cos(wp.z * 0.19 - uTime * 1.1) * 0.07 * smoothstep(0.0, 1.2, aDepth);
                    wp.y += wave;
                    vWorldPos = wp.xyz;
                    vDepth = aDepth;
                    gl_Position = projectionMatrix * viewMatrix * wp;
                }
            `,
            fragmentShader: /* glsl */ `
                uniform float uTime;
                uniform vec3 uShallowColor;
                uniform vec3 uDeepColor;
                uniform vec3 uSkyColor;
                uniform vec3 uFoamColor;
                uniform vec3 uSunDir;
                uniform float uIsLava;
                varying vec3 vWorldPos;
                varying float vDepth;

                float wavePattern(vec2 p) {
                    return sin(p.x * 1.7 + cos(p.y * 1.3)) * 0.5 + cos(p.y * 1.9 - sin(p.x * 1.1)) * 0.5;
                }

                void main() {
                    vec2 uv1 = vWorldPos.xz * 0.18 + vec2(uTime * 0.12, uTime * 0.08);
                    vec2 uv2 = vWorldPos.xz * 0.37 - vec2(uTime * 0.15, -uTime * 0.11);
                    float w1 = wavePattern(uv1);
                    float w2 = wavePattern(uv2);
                    float foamPattern = abs(w1 + w2) * 0.5;

                    float nx = (w1 - wavePattern(uv1 + vec2(0.08, 0.0))) * 0.45 + (w2 - wavePattern(uv2 + vec2(0.08, 0.0))) * 0.35;
                    float nz = (w1 - wavePattern(uv1 + vec2(0.0, 0.08))) * 0.45 + (w2 - wavePattern(uv2 + vec2(0.0, 0.08))) * 0.35;
                    vec3 N = normalize(vec3(nx, 1.0, nz));
                    vec3 V = normalize(cameraPosition - vWorldPos);

                    // Beer-Lambert exponential depth absorption
                    float absorption = 1.0 - exp(-max(vDepth, 0.0) * 0.42);
                    vec3 baseCol = mix(uShallowColor, uDeepColor, clamp(absorption, 0.0, 1.0));

                    // Faux shallow caustics
                    float caustic = smoothstep(0.55, 0.92, foamPattern) * (1.0 - clamp(absorption, 0.0, 1.0)) * 0.18;
                    baseCol += caustic * uFoamColor;

                    // Fresnel sky reflection
                    float fresnel = pow(1.0 - max(dot(N, V), 0.0), 3.0);
                    vec3 col = mix(baseCol, uSkyColor, fresnel * 0.55 * (1.0 - uIsLava * 0.7));

                    // Specular sun sparkles
                    vec3 R = reflect(-uSunDir, N);
                    float spec = pow(max(dot(R, V), 0.0), 64.0);
                    float sparkle = smoothstep(0.78, 0.95, foamPattern) * pow(max(dot(R, V), 0.0), 16.0);
                    col += (spec * 0.75 + sparkle * 0.85) * uFoamColor;

                    // Depth-based shoreline foam
                    float shoreBand = 1.0 - smoothstep(0.05, 0.85, max(vDepth, 0.0));
                    float shoreFoam = smoothstep(0.28, 0.65, shoreBand + foamPattern * 0.35) * shoreBand;
                    col = mix(col, uFoamColor, clamp(shoreFoam, 0.0, 1.0));

                    float alpha = mix(0.62, 0.92, clamp(absorption + shoreFoam * 0.5, 0.0, 1.0));
                    if (uIsLava > 0.5) alpha = 0.96;
                    gl_FragColor = vec4(col, alpha);
                }
            `,
            transparent: true,
            depthWrite: false,
            side: THREE.DoubleSide
        });
    }

    renderHydrology(environment) {
        const generator = environment.generator;
        const waterMaterial = this._createWaterShaderMaterial(generator);
        this.animatedLiquids.push({ uniforms: waterMaterial.uniforms, speed: generator.biome.name === 'volcanic' ? 1.4 : 1.0 });
        const waterGroup = new THREE.Group();
        waterGroup.name = generator.biome.name === 'volcanic' ? 'lava' : 'water';
        this.root.add(waterGroup);

        if (generator.biome.hasOcean || generator.planetData?.hasOcean === true) {
            const oceanGeo = new THREE.PlaneGeometry(generator.worldSize * 8, generator.worldSize * 8, 64, 64);
            oceanGeo.rotateX(-Math.PI / 2);
            const oPos = oceanGeo.attributes.position;
            const oDepth = new Float32Array(oPos.count);
            for (let i = 0; i < oPos.count; i++) {
                const wx = oPos.getX(i);
                const wz = oPos.getZ(i);
                const th = environment.getTerrainHeight ? environment.getTerrainHeight(wx, wz) : generator.waterLevel - 2;
                oDepth[i] = Math.max(0, generator.waterLevel - th);
            }
            oceanGeo.setAttribute('aDepth', new THREE.BufferAttribute(oDepth, 1));
            const ocean = new THREE.Mesh(oceanGeo, waterMaterial);
            ocean.position.y = generator.waterLevel;
            ocean.name = 'ocean-surface';
            waterGroup.add(ocean);
        } else {
            for (const lake of generator.features.filter(feature => feature.type === 'lake')) {
                const rx = lake.radiusX || 15;
                const rz = lake.radiusZ || 12;
                const ly = lake.level ?? generator.waterLevel;
                const lakeGeo = new THREE.CircleGeometry(1, 32);
                lakeGeo.rotateX(-Math.PI / 2);
                const lPos = lakeGeo.attributes.position;
                const lDepth = new Float32Array(lPos.count);
                for (let i = 0; i < lPos.count; i++) {
                    const wx = lake.x + lPos.getX(i) * rx;
                    const wz = lake.z + lPos.getZ(i) * rz;
                    const th = environment.getTerrainHeight ? environment.getTerrainHeight(wx, wz) : ly - 1.2;
                    lDepth[i] = Math.max(0, ly - th);
                }
                lakeGeo.setAttribute('aDepth', new THREE.BufferAttribute(lDepth, 1));
                const lakeMesh = new THREE.Mesh(lakeGeo, waterMaterial);
                lakeMesh.scale.set(rx * 0.92, 1, rz * 0.92);
                lakeMesh.position.set(lake.x, ly - 0.16, lake.z);
                lakeMesh.name = lake.name || 'lake-surface';
                lakeMesh.renderOrder = 1;
                waterGroup.add(lakeMesh);
            }
        }

        for (const river of generator.features.filter(feature => feature.type === 'river')) {
            const rawPts = river.points || [];
            if (rawPts.length < 2) continue;
            const curve = new THREE.CatmullRomCurve3(
                rawPts.map(point => new THREE.Vector3(point.x, (point.y ?? generator.waterLevel) - 0.35, point.z))
            );
            const pts = curve.getPoints(Math.max(16, rawPts.length * 4));
            const halfW = Math.max((river.width || 3) * 0.92, 3.4);
            const positions = [];
            const depths = [];
            const uvs = [];
            const indices = [];
            for (let i = 0; i < pts.length; i++) {
                const curr = pts[i];
                const next = pts[Math.min(pts.length - 1, i + 1)];
                const prev = pts[Math.max(0, i - 1)];
                const dir = new THREE.Vector3().subVectors(next, prev);
                dir.y = 0;
                if (dir.lengthSq() < 1e-6) dir.set(1, 0, 0);
                dir.normalize();
                const right = new THREE.Vector3(-dir.z, 0, dir.x);
                const lx = curr.x - right.x * halfW;
                const lz = curr.z - right.z * halfW;
                const rx = curr.x + right.x * halfW;
                const rz = curr.z + right.z * halfW;
                positions.push(
                    lx, curr.y, lz,
                    curr.x, curr.y, curr.z,
                    rx, curr.y, rz
                );
                depths.push(0.35, 1.1, 0.35);
                const v = i / Math.max(1, pts.length - 1);
                uvs.push(0, v * 8, 0.5, v * 8, 1, v * 8);
                if (i < pts.length - 1) {
                    const b = i * 3;
                    indices.push(
                        b, b + 1, b + 3, b + 1, b + 4, b + 3,
                        b + 1, b + 2, b + 4, b + 2, b + 5, b + 4
                    );
                }
            }
            const riverGeo = new THREE.BufferGeometry();
            riverGeo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
            riverGeo.setAttribute('aDepth', new THREE.Float32BufferAttribute(depths, 1));
            riverGeo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
            riverGeo.setIndex(indices);
            riverGeo.computeVertexNormals();
            const mesh = new THREE.Mesh(riverGeo, waterMaterial);
            mesh.name = river.name || 'river-surface';
            mesh.renderOrder = 1;
            waterGroup.add(mesh);
        }
    }

    renderPointsOfInterest(environment) {
        const group = new THREE.Group();
        group.name = 'points-of-interest';
        for (const point of environment.pointsOfInterest || []) {
            const anchor = new THREE.Group();
            anchor.position.set(point.x, point.y, point.z);
            anchor.name = point.name;
            anchor.userData.poi = point;
            group.add(anchor);
        }
        this.root.add(group);
    }




    renderAtmosphere(environment) {
        const type = String(environment.planetData?.atmosphere || '').toLowerCase();
        if (!type || type === 'none') return;
        const cloudLayer = new THREE.Mesh(
            new THREE.SphereGeometry(environment.generator.worldSize * 0.75, 24, 10),
            new THREE.MeshBasicMaterial({
                map: createCloudTexture(environment.generator.seed),
                transparent: true,
                opacity: type.includes('toxic') ? 0.16 : 0.24,
                depthWrite: false,
                side: THREE.BackSide
            })
        );
        cloudLayer.scale.y = 0.17;
        cloudLayer.position.y = 90;
        cloudLayer.userData.cloudLayer = true;
        this.root.add(cloudLayer);
    }

    seedAngle(seed) {
        return ProcGenHash(seed) * Math.PI * 2;
    }

    dispose() {
        this.root.traverse(object => {
            if (object.geometry) object.geometry.dispose();
            if (object.material) {
                const materials = Array.isArray(object.material) ? object.material : [object.material];
                for (const material of materials) {
                    material.map?.dispose();
                    material.dispose();
                }
            }
        });
        this.root.removeFromParent();
        this.animatedLiquids.length = 0;
        this.hasRendered = false;
    }
}

function ProcGenHash(value) {
    let hash = 2166136261;
    for (const char of String(value)) {
        hash ^= char.charCodeAt(0);
        hash = Math.imul(hash, 16777619);
    }
    return (hash >>> 0) / 4294967295;
}
