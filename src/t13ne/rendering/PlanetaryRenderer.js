import * as THREE from 'three';
import Logger from '../core/Logger.js';
import { createCloudTexture, createLiquidTexture, createProceduralTexture } from '../procgen/ProceduralTexture.js';
import { createMaterialSkin, createCultureBuildingSkin } from '../procgen/skin/MaterialSkins.js';
import { buildLOD } from '../procgen/lod/LODPolicy.js';

const BIOME_COLORS = {
    ocean: [0x1c6681, 0x477a43, 0xc5c18d],
    ice: [0x8fa9bd, 0xe4f1f5, 0x9f7ca9],
    volcanic: [0x171719, 0x4c2721, 0xd64b16],
    desert: [0xb87932, 0xddac55, 0xefe1a0],
    barren: [0x433c42, 0x776f68, 0xa68c79],
    terrestrial: [0x355b36, 0x6f853c, 0xb9a76d]
};

const ROCK_SKIN_CONFIG = {
    boulder: { materialId: 'stone', color: 0x70695d, skinKind: 'speckle' },
    stone: { materialId: 'stone', color: 0x55565a, skinKind: 'blocks' },
    ore: { materialId: 'iron', color: 0x875341, skinKind: 'hammered' },
    crystal: { materialId: 'focusCrystal', color: 0x887bc1, skinKind: 'glassy' },
    basalt: { materialId: 'stone', color: 0x2a292b, skinKind: 'speckle' },
    obsidian: { materialId: 'obsidian', color: 0x1e1a25, skinKind: 'glassy' },
    scoria: { materialId: 'clay', color: 0x56352f, skinKind: 'speckle' },
    ice: { materialId: 'glass', color: 0xbadff0, skinKind: 'glassy' }
};

export class PlanetaryRenderer {
    constructor(scene) {
        this.scene = scene;
        this.hasRendered = false;
        this.root = new THREE.Group();
        this.root.name = 'procedural-planet-surface';
        this.animatedLiquids = [];
        Logger.message('PlanetaryRenderer initialized.');
    }

    render(environment) {
        if (this.hasRendered) return this.root;
        this.root.clear();
        this.scene.add(this.root);
        this.renderTerrain(environment);
        this.renderVegetation(environment);
        this.renderBuildings(environment);
        this.renderPaths(environment);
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
        for (const liquid of this.animatedLiquids) {
            liquid.map.offset.x = (liquid.map.offset.x + deltaSeconds * liquid.speed) % 1;
            liquid.map.offset.y = (liquid.map.offset.y + deltaSeconds * liquid.speed * 0.37) % 1;
        }
        for (const cloud of this.root.children) {
            if (cloud.userData.cloudLayer) cloud.rotation.y += deltaSeconds * 0.008;
        }
    }

    renderTerrain(environment) {
        const size = environment.generator.worldSize;
        const segments = 56;
        const geometry = new THREE.PlaneGeometry(size, size, segments, segments);
        geometry.rotateX(-Math.PI / 2);
        const position = geometry.attributes.position;
        const colors = [];
        const palette = BIOME_COLORS[environment.generator.biome.name] || BIOME_COLORS.terrestrial;
        for (let i = 0; i < position.count; i++) {
            const x = position.getX(i);
            const z = position.getZ(i);
            const height = environment.getTerrainHeight(x, z);
            position.setY(i, height);
            const normalized = Math.max(0, Math.min(1, (height - environment.generator.waterLevel + 30) / 100));
            const color = new THREE.Color(palette[normalized < 0.48 ? 0 : normalized < 0.78 ? 1 : 2]);
            color.multiplyScalar(0.88 + ((Math.floor(x * 0.2) + Math.floor(z * 0.2)) & 1) * 0.12);
            colors.push(color.r, color.g, color.b);
        }
        geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
        geometry.computeVertexNormals();
        const map = createProceduralTexture(environment.generator.seed, palette, {
            width: 64,
            height: 64,
            scale: 0.09,
            threshold: 0.52
        });
        const material = new THREE.MeshLambertMaterial({
            vertexColors: true,
            map,
            flatShading: true
        });
        const mesh = new THREE.Mesh(geometry, material);
        mesh.name = 'terrain';
        mesh.userData.isTerrain = true;
        mesh.receiveShadow = true;
        this.root.add(mesh);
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

        // Batch flora by variant into InstancedMesh wrapped in a 2-band THREE.LOD for low draw calls
        const byVariant = new Map();
        for (const plant of allPlants) {
            const variant = plant.variant || 'broadleaf';
            if (!byVariant.has(variant)) byVariant.set(variant, []);
            byVariant.get(variant).push(plant);
        }

        const culture = environment.culture || null;
        const dummy = new THREE.Object3D();

        for (const [variant, list] of byVariant.entries()) {
            const variantLod = buildLOD((levelSpec) => {
                const levelGroup = new THREE.Group();
                const isCrystal = variant.includes('crystal') || variant === 'frost_fan';
                const trunkColor = isCrystal ? 0x9381bd : variant === 'cactus' ? 0x557c44 : 0x554027;
                const trunkGeo = isCrystal
                    ? new THREE.ConeGeometry(0.45, 1, levelSpec.seg(5, 3))
                    : new THREE.CylinderGeometry(0.18, 0.3, 0.68, levelSpec.seg(5, 3));
                trunkGeo.translate(0, isCrystal ? 0.5 : 0.34, 0);

                const trunkMat = createMaterialSkin({
                    materialId: isCrystal ? 'focusCrystal' : 'wood',
                    skinKind: isCrystal ? 'glassy' : 'grain',
                    culture,
                    color: trunkColor,
                    texSize: levelSpec.texSize,
                    seed: `flora-trunk:${variant}`
                });

                const trunkInst = new THREE.InstancedMesh(trunkGeo, trunkMat, list.length);
                trunkInst.name = `${variant}-trunks`;

                let crownInst = null;
                const hasCrown = !isCrystal && !['cactus', 'succulent', 'shrub', 'grass_clump', 'lichen_mat'].includes(variant);
                if (hasCrown && levelSpec.keep(2)) {
                    const canopyColor = variant === 'palm' ? 0x4b8a4f : variant === 'fungus' ? 0xc46f67 : 0x3f703c;
                    const crownGeo = variant === 'conifer'
                        ? new THREE.ConeGeometry(0.95, 0.78, levelSpec.seg(7, 4))
                        : variant === 'fungus'
                            ? new THREE.ConeGeometry(0.92, 0.28, levelSpec.seg(8, 4))
                            : new THREE.IcosahedronGeometry(0.68, 0);
                    crownGeo.translate(0, 0.76, 0);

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
                    dummy.position.set(p.position.x, p.position.y, p.position.z);
                    dummy.rotation.set(0, this.seedAngle(p.seed), 0);
                    dummy.scale.set(r * 2.1, h, r * 2.1);
                    dummy.updateMatrix();
                    trunkInst.setMatrixAt(i, dummy.matrix);
                    if (crownInst) crownInst.setMatrixAt(i, dummy.matrix);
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
            createMaterialSkin({ skinKind: 'grain', color: trunkColor, texSize: 16, seed: plant.seed })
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
        for (const building of allBuildings) {
            group.add(this.createBuilding(building, environment.culture || null));
        }
        this.root.add(group);
    }

    createBuilding(building, culture = null) {
        const { x, y, z } = building.size;
        const maxDim = Math.max(4, x, y, z);

        const lod = buildLOD((levelSpec) => {
            const group = new THREE.Group();
            const { wallMaterial, trimMaterial, accentMaterial } = createCultureBuildingSkin(culture, {
                style: building.style,
                seed: building.seed || building.id,
                texSize: levelSpec.texSize
            });

            const seg = levelSpec.seg(8, 4);
            const mainGeometry = building.type === 'dome' || building.type === 'buried_dome'
                ? new THREE.SphereGeometry(Math.max(x, z) * 0.55, seg, levelSpec.seg(5, 3), 0, Math.PI * 2, 0, Math.PI / 2)
                : building.type === 'observatory'
                    ? new THREE.CylinderGeometry(x * 0.45, x * 0.55, y, seg)
                    : building.type === 'arch'
                        ? new THREE.BoxGeometry(x * 0.34, y, z)
                        : (building.type === 'tower' || building.type === 'ruined_tower')
                            ? new THREE.CylinderGeometry(x * 0.32, x * 0.55, y, levelSpec.seg(6, 4))
                            : new THREE.BoxGeometry(x, y, z);

            const main = new THREE.Mesh(mainGeometry, wallMaterial);
            main.position.y = y * 0.5;
            group.add(main);

            if (levelSpec.keep(2) && ['dome', 'observatory', 'laboratory', 'power_station'].includes(building.type)) {
                const top = new THREE.Mesh(new THREE.CylinderGeometry(x * 0.52, x * 0.52, 0.35, seg), trimMaterial);
                top.position.y = y + 0.2;
                group.add(top);
            }

            if (levelSpec.keep(1)) {
                for (const attachment of building.attachments || []) {
                    if (attachment.type === 'antenna') {
                        const antenna = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.18, attachment.height, 4), trimMaterial);
                        antenna.position.y = y + attachment.height * 0.5;
                        group.add(antenna);
                    } else if (attachment.type === 'awning') {
                        const awning = new THREE.Mesh(new THREE.BoxGeometry(x * 0.8, 0.12, z * 0.28), accentMaterial);
                        awning.position.set(0, y * 0.45, z * 0.52);
                        group.add(awning);
                    } else if (attachment.type === 'exhausts' || attachment.type === 'roof_equipment') {
                        for (let i = 0; i < attachment.count; i++) {
                            const unit = new THREE.Mesh(new THREE.BoxGeometry(x * 0.12, 0.9, z * 0.12), trimMaterial);
                            unit.position.set((i - (attachment.count - 1) / 2) * x * 0.24, y + 0.45, 0);
                            group.add(unit);
                        }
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

    renderPaths(environment) {
        const pathItems = environment.paths || [];
        if (!pathItems.length) return;
        const group = new THREE.Group();
        group.name = 'procedural-paths';
        const roadMat = createMaterialSkin({
            materialId: 'stone',
            skinKind: 'blocks',
            culture: environment.culture || null,
            texSize: 16,
            seed: `${environment.generator.seed}:roads`
        });
        const geo = new THREE.BoxGeometry(1, 0.14, 1);
        const inst = new THREE.InstancedMesh(geo, roadMat, pathItems.length);
        const dummy = new THREE.Object3D();
        for (let i = 0; i < pathItems.length; i++) {
            const p = pathItems[i];
            dummy.position.set(p.x, p.y, p.z);
            dummy.scale.set(p.width || 4, 1, p.length || 8);
            dummy.rotation.set(0, 0, 0);
            dummy.updateMatrix();
            inst.setMatrixAt(i, dummy.matrix);
        }
        inst.instanceMatrix.needsUpdate = true;
        group.add(inst);
        this.root.add(group);
    }

    renderRocks(environment) {
        const group = new THREE.Group();
        group.name = 'procedural-rocks';
        const culture = environment.culture || null;
        for (const rock of environment.generator.rocks || []) {
            const cfg = ROCK_SKIN_CONFIG[rock.kind] || ROCK_SKIN_CONFIG.boulder;
            const geometry = rock.kind === 'crystal'
                ? new THREE.OctahedronGeometry(rock.size, 0)
                : new THREE.DodecahedronGeometry(rock.size, 0);
            const material = createMaterialSkin({
                materialId: cfg.materialId,
                skinKind: cfg.skinKind,
                culture,
                color: cfg.color,
                texSize: 16,
                seed: rock.seed
            });
            const mesh = new THREE.Mesh(geometry, material);
            mesh.position.set(rock.x, environment.getTerrainHeight(rock.x, rock.z) + rock.size * 0.35, rock.z);
            mesh.scale.set(1, 0.62 + (this.seedAngle(rock.seed) % 0.5), 0.82);
            mesh.rotation.set(0.2, rock.rotation, 0.1);
            group.add(mesh);
        }
        this.root.add(group);
    }

    renderHydrology(environment) {
        const generator = environment.generator;
        const waterMaterial = new THREE.MeshLambertMaterial({
            color: generator.biome.liquid,
            map: createLiquidTexture(generator.seed, generator.biome.liquid),
            transparent: true,
            opacity: generator.biome.name === 'volcanic' ? 0.92 : 0.72,
            depthWrite: false,
            side: THREE.DoubleSide
        });
        this.animatedLiquids.push({ map: waterMaterial.map, speed: generator.biome.name === 'volcanic' ? 0.018 : 0.008 });
        const ocean = new THREE.Mesh(new THREE.PlaneGeometry(generator.worldSize * 2, generator.worldSize * 2, 1, 1), waterMaterial);
        ocean.rotation.x = -Math.PI / 2;
        ocean.position.y = generator.waterLevel;
        ocean.name = generator.biome.name === 'volcanic' ? 'lava' : 'water';
        this.root.add(ocean);

        for (const river of generator.features.filter(feature => feature.type === 'river')) {
            const points = river.points.map(point => new THREE.Vector3(point.x, river.level + 0.15, point.z));
            const curve = new THREE.CatmullRomCurve3(points);
            const mesh = new THREE.Mesh(
                new THREE.TubeGeometry(curve, Math.max(16, points.length * 4), river.width, 4, false),
                waterMaterial.clone()
            );
            mesh.name = river.name;
            this.root.add(mesh);
        }
    }

    renderPointsOfInterest(environment) {
        const group = new THREE.Group();
        group.name = 'points-of-interest';
        for (const point of environment.pointsOfInterest || []) {
            const marker = new THREE.Mesh(
                new THREE.OctahedronGeometry(0.8 + point.importance * 0.2, 0),
                new THREE.MeshBasicMaterial({ color: point.type === 'settlement' ? 0xf5c96a : 0x8ad5d8, wireframe: true })
            );
            marker.position.set(point.x, point.y + 3, point.z);
            marker.name = point.name;
            marker.userData.poi = point;
            group.add(marker);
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
