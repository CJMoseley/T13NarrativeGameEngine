import * as THREE from 'three';
import ProcGen from '/src/t13ne/procgen/ProcGen.js';
import { SceneTools } from '/src/t13ne/core/SceneTools.js';

export class Starbox {
    constructor(gameEngine) {
        this.gameEngine = gameEngine;
        this.starMaterial = null;
    }

    async generate(scene, starData = {}, radius = 50000) {
        const origin = (starData && Number.isFinite(starData.x) && Number.isFinite(starData.y) && Number.isFinite(starData.z))
            ? new THREE.Vector3(starData.x, starData.y, starData.z)
            : new THREE.Vector3(0, 0, 0);
        this._createStars(scene, origin, radius, false);
        await this._createNebulae(scene, origin, radius);
    }

    _createStars(scene, currentPos, radius, twinkling = false) {
        const starsGeometry = new THREE.BufferGeometry();
        const starsVertices = [];
        const starsColors = [];
        const starsSizes = [];
        const starsAlphas = [];

        const galaxy = this.gameEngine?.galaxyGenerator?.galaxy;
        const starPrng = ProcGen.create32PRNG('skybox-star-mag');
        const pushStar = (vx, vy, vz, hexColor, proximityBoost = 1.0) => {
            starsVertices.push(vx, vy, vz);
            const c = new THREE.Color(hexColor);
            starsColors.push(c.r, c.g, c.b);
            const mag = Math.pow(starPrng.nextDouble(), 3.0);
            const sizePx = Math.min(4.4, (1.6 + mag * 2.5) * proximityBoost);
            starsSizes.push(sizePx);
            starsAlphas.push(Math.min(0.98, 0.35 + mag * 0.62));
        };

        if (galaxy && galaxy.stars && galaxy.stars.length > 0) {
            galaxy.stars.forEach(star => {
                const dx = star.x - currentPos.x;
                const dy = star.y - currentPos.y;
                const dz = star.z - currentPos.z;
                const distSq = dx * dx + dy * dy + dz * dz;
                if (distSq < 100) return;
                const dist = Math.sqrt(distSq);
                const scale = radius / dist;
                const proximityBoost = dist < 400 ? 1.15 : 1.0;
                // Rotate Galactic Z-up (X, Y, Z) -> Local Space Y-up (X, Z, -Y)
                pushStar(dx * scale, dz * scale, -dy * scale, star.color, proximityBoost);
            });
        } else {
            // Fallback
            const prng = ProcGen.createPRNG('skybox-fallback');
            for (let i = 0; i < 5000; i++) {
                const v = new THREE.Vector3(
                    (prng.nextDouble() - 0.5) * 2,
                    (prng.nextDouble() - 0.5) * 2,
                    (prng.nextDouble() - 0.5) * 2
                ).normalize().multiplyScalar(radius);
                pushStar(v.x, v.y, v.z, 0xffffff, 1.0);
            }
        }

        starsGeometry.setAttribute('position', new THREE.Float32BufferAttribute(starsVertices, 3));
        starsGeometry.setAttribute('color', new THREE.Float32BufferAttribute(starsColors, 3));
        starsGeometry.setAttribute('aSize', new THREE.Float32BufferAttribute(starsSizes, 1));
        starsGeometry.setAttribute('aAlpha', new THREE.Float32BufferAttribute(starsAlphas, 1));

        const material = new THREE.ShaderMaterial({
            uniforms: {
                time: { value: 0.0 },
                uTwinkle: { value: twinkling ? 1.0 : 0.0 }
            },
            vertexShader: `
                attribute float aSize;
                attribute float aAlpha;
                attribute vec3 color;
                uniform float time;
                uniform float uTwinkle;
                varying vec3 vColor;
                varying float vAlpha;
                void main() {
                    vColor = color;
                    vAlpha = aAlpha;
                    vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
                    float twinkleFactor = 1.0;
                    if (uTwinkle > 0.5) {
                        twinkleFactor = 0.78 + 0.44 * sin(time * 3.0 + position.x * 0.01 + position.y * 0.02);
                    }
                    gl_PointSize = clamp(aSize * twinkleFactor, 1.3, 4.8);
                    gl_Position = projectionMatrix * mvPosition;
                }
            `,
            fragmentShader: `
                varying vec3 vColor;
                varying float vAlpha;
                void main() {
                    vec2 p = gl_PointCoord - vec2(0.5);
                    float d = length(p) * 2.0;
                    if (d > 1.0) discard;
                    float core = exp(-d * d * 22.0);
                    float halo = exp(-d * 4.8) * 0.30;
                    vec3 col = mix(vColor, vec3(1.0), core * 0.58);
                    float alpha = clamp((core * 0.96 + halo) * vAlpha, 0.0, 0.98);
                    if (alpha < 0.004) discard;
                    gl_FragColor = vec4(col, alpha);
                }
            `,
            transparent: true,
            depthWrite: false,
            blending: THREE.AdditiveBlending
        });
        this.starMaterial = material;

        const starField = new THREE.Points(starsGeometry, material);
        starField.name = "SkyboxStars";
        starField.renderOrder = -2; // Furthest back
        scene.add(starField);
    }

    async _createNebulae(scene, currentPos, radius) {
        if (!this.gameEngine?.galaxyGenerator || !SceneTools) return;

        const galaxyParams = this.gameEngine.galaxyGenerator.params || {};
        const galaxySeed = galaxyParams.seed || 'galaxy-visuals';
        const galPrng = ProcGen.create32PRNG(galaxySeed);

        const galaxy = this.gameEngine.galaxyGenerator.galaxy;
        const rawStars = galaxy?.stars || [];
        if (rawStars.length === 0) return;

        let galaxyRadius = 0;
        for (const s of rawStars) {
            const r = Math.hypot(s.x, s.y, s.z);
            if (r > galaxyRadius) galaxyRadius = r;
        }
        galaxyRadius = Math.max(500, galaxyRadius || 2000);

        const discStars = rawStars.filter((s) => {
            const r = Math.hypot(s.x, s.y);
            return r > galaxyRadius * 0.08 && Math.abs(s.z) < galaxyRadius * 0.06;
        });
        const pool = discStars.length > 0 ? discStars : rawStars;

        const nebCount = 460;
        const WARM_COLORS = [0xc48f58, 0xb07446];
        const ARM_COLORS = [0x2c62b8, 0x427cd6, 0x5a4ea8, 0x2f85b8];
        const H2_COLORS = [0xd4527e, 0xe36c96];
        const posArr = [];
        const colArr = [];
        const tmpCol = new THREE.Color();

        for (let i = 0; i < nebCount; i++) {
            const star = pool[Math.floor(galPrng.nextDouble() * pool.length)];
            const dx = star.x - currentPos.x;
            const dy = star.y - currentPos.y;
            const dz = star.z - currentPos.z;
            const dist = Math.hypot(dx, dy, dz);
            if (dist < 10) continue;
            const s = (radius * 0.94) / dist;

            // Galactic Z-up -> System Y-up
            posArr.push(dx * s, dz * s, -dy * s);

            const rNorm = Math.hypot(star.x, star.y) / galaxyRadius;
            let palette = rNorm < 0.30 ? WARM_COLORS : ARM_COLORS;
            if (star.isYoung && galPrng.nextDouble() < 0.25) {
                palette = H2_COLORS;
            }
            tmpCol.set(palette[Math.floor(galPrng.nextDouble() * palette.length)]);
            colArr.push(tmpCol.r, tmpCol.g, tmpCol.b);
        }

        const tex = SceneTools.createNebulaWispTexture
            ? SceneTools.createNebulaWispTexture('skybox-wisp', 256)
            : SceneTools.createCloudTexture();

        const geom = new THREE.BufferGeometry();
        geom.setAttribute('position', new THREE.Float32BufferAttribute(posArr, 3));
        geom.setAttribute('color', new THREE.Float32BufferAttribute(colArr, 3));
        const mat = new THREE.PointsMaterial({
            size: Math.max(1200, radius * 0.095),
            map: tex,
            vertexColors: true,
            transparent: true,
            opacity: 0.26,
            blending: THREE.AdditiveBlending,
            depthWrite: false,
            sizeAttenuation: true
        });
        const skyNebulae = new THREE.Points(geom, mat);
        skyNebulae.name = 'SkyboxNebulae';
        skyNebulae.renderOrder = -1;
        scene.add(skyNebulae);

        // Soft distant Galactic Core Glow Sprite in true galactic center direction
        const coreDx = -currentPos.x;
        const coreDy = -currentPos.y;
        const coreDz = -currentPos.z;
        const coreDist = Math.hypot(coreDx, coreDy, coreDz);
        if (coreDist > 10 && SceneTools.createGlowTexture) {
            const coreScale = (radius * 0.96) / coreDist;
            const coreSprite = new THREE.Sprite(new THREE.SpriteMaterial({
                map: SceneTools.createGlowTexture(),
                color: 0xffdca8,
                transparent: true,
                opacity: 0.26,
                blending: THREE.AdditiveBlending,
                depthWrite: false
            }));
            coreSprite.position.set(coreDx * coreScale, coreDz * coreScale, -coreDy * coreScale);
            coreSprite.scale.set(radius * 0.42, radius * 0.42, 1);
            coreSprite.name = 'SkyboxGalacticCore';
            coreSprite.renderOrder = -1;
            scene.add(coreSprite);
        }
    }

    update(time) {
        if (this.starMaterial && this.starMaterial.uniforms) {
            this.starMaterial.uniforms.time.value = time;
        }
    }
}