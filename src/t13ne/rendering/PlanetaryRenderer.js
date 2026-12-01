import * as THREE from 'three';
import Logger from '../core/Logger.js';
import { createCloudTexture, createLiquidTexture, createProceduralTexture } from '../procgen/ProceduralTexture.js';

const BIOME_COLORS = {
    ocean: [0x1c6681, 0x477a43, 0xc5c18d],
    ice: [0x8fa9bd, 0xe4f1f5, 0x9f7ca9],
    volcanic: [0x171719, 0x4c2721, 0xd64b16],
    desert: [0xb87932, 0xddac55, 0xefe1a0],
    barren: [0x433c42, 0x776f68, 0xa68c79],
    terrestrial: [0x355b36, 0x6f853c, 0xb9a76d]
};

const ROCK_COLORS = {
    boulder: 0x70695d,
    stone: 0x55565a,
    ore: 0x875341,
    crystal: 0x887bc1,
    basalt: 0x2a292b,
    obsidian: 0x1e1a25,
    scoria: 0x56352f,
    ice: 0xbadff0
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
        this.renderRocks(environment);
        this.renderHydrology(environment);
        this.renderPointsOfInterest(environment);
        this.renderAtmosphere(environment);
        this.hasRendered = true;
        Logger.message('PlanetaryRenderer: Full procedural surface render complete.');
        return this.root;
    }

    update(deltaSeconds) {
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
        for (const plant of environment.vegetation || []) {
            const model = this.createPlant(plant);
            group.add(model);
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
            new THREE.MeshLambertMaterial({ color: trunkColor, flatShading: true })
        );
        trunk.position.y = plant.height * 0.34;
        group.add(trunk);

        if (['conifer', 'palm', 'broadleaf'].includes(plant.variant)) {
            const canopyColor = plant.variant === 'palm' ? 0x4b8a4f : 0x3f703c;
            if (plant.variant === 'conifer') {
                group.add(this.createCrown(new THREE.ConeGeometry(plant.radius * 2.2, plant.height * 0.78, 7), canopyColor, plant.height * 0.78));
            } else if (plant.variant === 'palm') {
                for (let i = 0; i < 6; i++) {
                    const frond = new THREE.Mesh(new THREE.ConeGeometry(plant.radius * 0.42, plant.height * 0.55, 4), new THREE.MeshLambertMaterial({ color: canopyColor, flatShading: true }));
                    frond.rotation.z = Math.PI / 2;
                    frond.rotation.y = i * Math.PI / 3;
                    frond.position.set(Math.cos(i) * plant.radius, plant.height * 0.75, Math.sin(i) * plant.radius);
                    group.add(frond);
                }
            } else {
                group.add(this.createCrown(new THREE.IcosahedronGeometry(plant.radius * 1.6, 0), canopyColor, plant.height * 0.72));
            }
        } else if (plant.variant === 'fungus') {
            group.add(this.createCrown(new THREE.ConeGeometry(plant.radius * 2.1, plant.height * 0.25, 8), 0xc46f67, plant.height * 0.72));
        } else if (['crystal_spire', 'frost_fan'].includes(plant.variant)) {
            group.children[0].geometry = new THREE.ConeGeometry(plant.radius, plant.height, 5);
            group.children[0].material.color.setHex(plant.variant === 'crystal_spire' ? 0x8bb9e5 : 0xd8f5ff);
        } else {
            trunk.scale.set(1.8, 0.45, 1.8);
            trunk.material.color.setHex(plant.variant === 'cactus' ? 0x557c44 : 0x71814c);
        }
        group.userData.procedural = true;
        return group;
    }

    createCrown(geometry, color, y) {
        const mesh = new THREE.Mesh(geometry, new THREE.MeshLambertMaterial({ color, flatShading: true }));
        mesh.position.y = y;
        return mesh;
    }

    renderBuildings(environment) {
        const group = new THREE.Group();
        group.name = 'procedural-buildings';
        for (const building of environment.buildings || []) {
            group.add(this.createBuilding(building));
        }
        this.root.add(group);
    }

    createBuilding(building) {
        const group = new THREE.Group();
        group.name = building.type;
        group.position.set(building.position.x, building.position.y, building.position.z);
        group.rotation.y = building.rotation || 0;
        const { x, y, z } = building.size;
        const facade = createProceduralTexture(building.seed, this.buildingPalette(building.style), {
            width: 32,
            height: 32,
            scale: 0.18,
            threshold: 0.54
        });
        const wall = new THREE.MeshLambertMaterial({ color: 0xffffff, map: facade, flatShading: true });
        const dark = new THREE.MeshLambertMaterial({ color: 0x293039, flatShading: true });
        const mainGeometry = building.type === 'dome' || building.type === 'buried_dome'
            ? new THREE.SphereGeometry(Math.max(x, z) * 0.55, 8, 5, 0, Math.PI * 2, 0, Math.PI / 2)
            : building.type === 'observatory'
                ? new THREE.CylinderGeometry(x * 0.45, x * 0.55, y, 8)
                : building.type === 'arch'
                    ? new THREE.BoxGeometry(x * 0.34, y, z)
                    : new THREE.BoxGeometry(x, y, z);
        const main = new THREE.Mesh(mainGeometry, wall);
        main.position.y = y * 0.5;
        group.add(main);

        if (['dome', 'observatory', 'laboratory', 'power_station'].includes(building.type)) {
            const top = new THREE.Mesh(new THREE.CylinderGeometry(x * 0.52, x * 0.52, 0.35, 8), dark);
            top.position.y = y + 0.2;
            group.add(top);
        }
        if (building.type === 'tower' || building.type === 'ruined_tower') {
            main.geometry.dispose();
            main.geometry = new THREE.CylinderGeometry(x * 0.32, x * 0.55, y, 6);
        }
        for (const attachment of building.attachments || []) {
            if (attachment.type === 'antenna') {
                const antenna = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.18, attachment.height, 4), dark);
                antenna.position.y = y + attachment.height * 0.5;
                group.add(antenna);
            } else if (attachment.type === 'awning') {
                const awning = new THREE.Mesh(new THREE.BoxGeometry(x * 0.8, 0.12, z * 0.28), new THREE.MeshLambertMaterial({ color: 0xbd5d43 }));
                awning.position.set(0, y * 0.45, z * 0.52);
                group.add(awning);
            } else if (attachment.type === 'exhausts' || attachment.type === 'roof_equipment') {
                for (let i = 0; i < attachment.count; i++) {
                    const unit = new THREE.Mesh(new THREE.BoxGeometry(x * 0.12, 0.9, z * 0.12), dark);
                    unit.position.set((i - (attachment.count - 1) / 2) * x * 0.24, y + 0.45, 0);
                    group.add(unit);
                }
            }
        }
        return group;
    }

    buildingPalette(style) {
        return ({
            industrial: [0x4a5053, 0xb37c3f, 0x2e3438],
            vernacular: [0x79533c, 0xc8ad78, 0x7c8c63],
            organic: [0x5a7653, 0x9a9b70, 0x4a4b50],
            brutalist: [0x44464a, 0x777773, 0xaaa49a],
            nomadic: [0x8c5a48, 0xd09b63, 0x556c65]
        })[style] || [0x777777, 0xaaaaaa];
    }

    renderRocks(environment) {
        const group = new THREE.Group();
        group.name = 'procedural-rocks';
        for (const rock of environment.generator.rocks || []) {
            const geometry = rock.kind === 'crystal'
                ? new THREE.OctahedronGeometry(rock.size, 0)
                : new THREE.DodecahedronGeometry(rock.size, 0);
            const material = new THREE.MeshLambertMaterial({
                color: ROCK_COLORS[rock.kind] || 0x666666,
                map: createProceduralTexture(rock.seed, [ROCK_COLORS[rock.kind] || 0x666666, 0xaaaaaa], { width: 16, height: 16, threshold: 0.63 }),
                flatShading: true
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
