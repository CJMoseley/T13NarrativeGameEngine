import * as THREE from 'three';
import ProcGen from '../ProcGen.js';
import { createCloudTexture, createLiquidTexture, createProceduralTexture } from '../ProceduralTexture.js';

export class PlanetGenerator {
    constructor(physxProvider) {
    }

    /**
     * Generates a 3D mesh for a planet based on its data.
     * @param {object} planetData - The planet data object.
     * @returns {THREE.Group} The planet group containing surface, water, and atmosphere.
     */
    generatePlanetMesh(planetData) {
        const group = new THREE.Group();
        const baseRadius = (typeof planetData.radius === 'number' && Number.isFinite(planetData.radius)) ? planetData.radius : 1.0;
        const radius = baseRadius * 10; // Scale up for visibility
        const seed = planetData.seed || this._stringToSeed(planetData.name || 'planet');
        const prng = ProcGen.createPRNG(seed);

        // 1. Base Planet Sphere (Oblate Spheroid)
        const geometry = new THREE.SphereGeometry(radius, 32, 20);
        // Flatten slightly for oblate shape
        geometry.scale(1, 0.95, 1);

        // Determine colors based on resources/type
        const colors = this._getPlanetColors(planetData, prng);

        // Use MeshStandardMaterial instead of ShaderMaterial to ensure rendering stability
        const material = new THREE.MeshLambertMaterial({
            color: new THREE.Color(colors.c1),
            roughness: 0.8,
            metalness: 0.1,
            map: this._generateSimplePlanetTexture(seed, colors) // Generate a simple texture
        });

        const planetMesh = new THREE.Mesh(geometry, material);
        group.add(planetMesh);

        // 2. Water Surface (if applicable)
        if (planetData.type && (planetData.type.includes('Terrestrial') || planetData.type.includes('Ocean'))) {
            const waterGeo = new THREE.SphereGeometry(radius, 32, 20);
            const waterMat = new THREE.MeshLambertMaterial({
                color: 0x004488,
                map: createLiquidTexture(seed, 0x004488),
                transparent: true,
                opacity: 0.72,
                depthWrite: false
            });
            const waterMesh = new THREE.Mesh(waterGeo, waterMat);
            group.add(waterMesh);
        }

        // 3. Atmosphere / Clouds
        if (planetData.atmosphere && planetData.atmosphere !== 'None') {
            const cloudGeo = new THREE.SphereGeometry(radius * 1.025, 24, 16);
            const cloudMat = new THREE.MeshLambertMaterial({
                color: 0xffffff,
                transparent: true,
                opacity: 0.42,
                map: createCloudTexture(seed),
                depthWrite: false,
                side: THREE.DoubleSide
            });
            const cloudMesh = new THREE.Mesh(cloudGeo, cloudMat);
            group.add(cloudMesh);
        }

        // 4. Rings (if applicable)
        if ((planetData.type && planetData.type.includes('Ring')) || (planetData.moons && planetData.moons.some(m => m.isRing))) {
            const ringGeo = new THREE.RingGeometry(radius * 1.4, radius * 2.5, 64);
            const ringMat = new THREE.MeshBasicMaterial({
                color: 0x888888,
                side: THREE.DoubleSide,
                transparent: true,
                opacity: 0.6,
                map: this._generateRingTexture(seed)
            });
            const ringMesh = new THREE.Mesh(ringGeo, ringMat);
            ringMesh.rotation.x = Math.PI / 2;
            group.add(ringMesh);
        }

        return group;
    }

    /**
     * Generates a 3D mesh for an asteroid or small moon.
     * Uses DodecahedronGeometry to avoid HullGenerator/MarchingCubes issues.
     * @param {number} seed - Seed for generation.
     * @param {number} size - Approximate size.
     * @returns {THREE.Mesh} The asteroid mesh.
     */
    generateAsteroidMesh(seed, size = 5, colorData = null) {
        const prng = ProcGen.createPRNG(seed);

        // Optimization: Use DodecahedronGeometry directly instead of HullGenerator
        // This prevents heavy PhysX/MarchingCubes calculations and crashes if MC is broken
        const detail = 0; // Low detail for performance
        const geometry = new THREE.DodecahedronGeometry(size, detail);

        // Apply noise to vertices for roughness
        const posAttribute = geometry.attributes.position;
        const vertex = new THREE.Vector3();

        // Random scale distortion
        const sx = 0.8 + prng.nextDouble() * 0.4;
        const sy = 0.8 + prng.nextDouble() * 0.4;
        const sz = 0.8 + prng.nextDouble() * 0.4;

        for (let i = 0; i < posAttribute.count; i++) {
            vertex.fromBufferAttribute(posAttribute, i);

            // Apply scale
            vertex.x *= sx;
            vertex.y *= sy;
            vertex.z *= sz;

            const noise = (prng.nextDouble() - 0.5) * size * 0.32;
            vertex.addScalar(noise);
            posAttribute.setXYZ(i, vertex.x, vertex.y, vertex.z);
        }
        geometry.computeVertexNormals();

        // Varied asteroid colors (Browns, Greys, Reddish)
        const color = new THREE.Color();
        if (colorData) {
            if (colorData.h !== undefined) color.setHSL(colorData.h, colorData.s, colorData.l);
            else if (colorData.isColor) color.copy(colorData);
            else color.set(colorData);
        } else {
            const hue = prng.nextDouble() * 0.1 + 0.05; // Orange-ish
            const sat = prng.nextDouble() * 0.2; // Low saturation
            const lit = 0.2 + prng.nextDouble() * 0.3; // Dark to Mid
            color.setHSL(hue, sat, lit);
        }

        const material = new THREE.MeshLambertMaterial({
            color: color,
            map: createProceduralTexture(seed, [color.getHex(), color.clone().multiplyScalar(1.45).getHex()], {
                width: 16,
                height: 16,
                scale: 0.28,
                threshold: 0.56
            }),
            flatShading: true
        });

        return new THREE.Mesh(geometry, material);
    }

    generateCometMesh(seed, size = 5, colorData = null) {
        const prng = ProcGen.createPRNG(seed);
        const group = new THREE.Group();
        group.name = 'procedural-comet';
        const nucleus = this.generateAsteroidMesh(seed, size, colorData || 0x777b84);
        nucleus.scale.set(1.4, 0.85, 0.72);
        group.add(nucleus);

        const glowColor = new THREE.Color(colorData || 0x9fdcff);
        const coma = new THREE.Mesh(
            new THREE.IcosahedronGeometry(size * 1.7, 1),
            new THREE.MeshBasicMaterial({
                color: glowColor,
                transparent: true,
                opacity: 0.16,
                depthWrite: false,
                wireframe: false
            })
        );
        group.add(coma);

        const tailMaterial = new THREE.MeshBasicMaterial({
            color: glowColor,
            transparent: true,
            opacity: 0.34,
            side: THREE.DoubleSide,
            depthWrite: false
        });
        for (let i = 0; i < 3; i++) {
            const tail = new THREE.Mesh(
                new THREE.ConeGeometry(size * (0.42 - i * 0.08), size * (5 + prng.nextDouble() * 3), 6, 1, true),
                tailMaterial.clone()
            );
            tail.rotation.z = -Math.PI / 2;
            tail.position.x = size * (2.5 + i * 1.3);
            tail.position.y = (i - 1) * size * 0.18;
            tail.material.opacity *= 1 - i * 0.18;
            group.add(tail);
        }
        return group;
    }

    _stringToSeed(str) {
        let hash = 0;
        for (let i = 0; i < str.length; i++) {
            const char = str.charCodeAt(i);
            hash = ((hash << 5) - hash) + char;
            hash = hash & hash;
        }
        return hash;
    }

    _getPlanetColors(planetData, prng) {
        // Use pre-generated color if available (from PlanetarySystemGenerator)
        if (planetData.color) {
            const c = new THREE.Color();
            if (planetData.color.h !== undefined) {
                c.setHSL(planetData.color.h, planetData.color.s, planetData.color.l);
            } else if (planetData.color.isColor) {
                c.copy(planetData.color);
            } else {
                c.setHex(planetData.color);
            }
            // Generate complementary/analogous colors for c2/c3 based on c1
            const c2 = c.clone().offsetHSL(0.05, -0.1, -0.1); // Analogous darker
            const c3 = c.clone().offsetHSL(0, -0.2, 0.2); // Lighter/Darker variation
            return { c1: c.getHex(), c2: c2.getHex(), c3: c3.getHex() };
        }

        // Default terrestrial
        let c1 = 0x228822; // Green
        let c2 = 0x886644; // Brown
        let c3 = 0xffffff; // Snow

        const type = planetData.type || '';

        if (type.includes('Gas')) {
            c1 = 0xddccaa; c2 = 0xaa8866; c3 = 0xcc9988;
        } else if (type.includes('Ice')) {
            c1 = 0xaaccff; c2 = 0xffffff; c3 = 0x8899bb;
        } else if (type.includes('Volcanic')) {
            c1 = 0x330000; c2 = 0x110000; c3 = 0xff4400;
        } else if (type.includes('Desert')) {
            c1 = 0xffcc44; c2 = 0xcc8822; c3 = 0xaa6611;
        } else if (type.includes('Barren') || type.includes('Rock') || type.includes('Dwarf')) {
            // Vivid Barren: Not just grey. Reddish, bluish, purplish rock.
            const hue = prng.nextDouble();
            const sat = 0.4 + prng.nextDouble() * 0.4; // More color
            const lit = 0.3 + prng.nextDouble() * 0.4;
            const c = new THREE.Color().setHSL(hue, sat, lit);
            c1 = c.getHex();
            c2 = c.clone().multiplyScalar(0.8).getHex(); // Darker shade
            c3 = c.clone().multiplyScalar(1.2).getHex(); // Lighter shade
        }

        // Adjust based on resources (if available in new format)
        if (planetData.resources && planetData.resources.length > 0) {
            // Simple tinting based on first resource name for now
            // In a full implementation, we'd use the resource 'value' or 'type'
            const res = planetData.resources[0];
            if (res.name && res.name.includes('Iron')) c1 = 0x883322;
            if (res.name && res.name.includes('Gold')) c3 = 0xffdd00;
            if (res.name && res.name.includes('Water')) c2 = 0x004488;
        }

        return { c1, c2, c3 };
    }

    _generateSimplePlanetTexture(seed, colors) {
        return createProceduralTexture(seed, [colors.c1, colors.c2, colors.c3], {
            width: 128,
            height: 64,
            scale: 0.07,
            threshold: 0.45
        });
    }

    _generateCloudTexture(seed) {
        return createCloudTexture(seed);
    }

    _generateRingTexture(seed) {
        return createProceduralTexture(seed, [0x222222, 0xb3a38c, 0xe1d5b7], {
            width: 128,
            height: 4,
            scale: 0.18,
            threshold: 0.48
        });
    }
}
