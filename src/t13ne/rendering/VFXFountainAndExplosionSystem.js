import * as THREE from 'three';

/**
 * @module Rendering/VFXFountainAndExplosionSystem
 * @description Wave 11C: Deterministic Particle Fountains, Sparks, Additive Glow Halos,
 * and 3-Tier Explosion System (2D PNG flipbook -> hybrid particles+glow -> volumetric splats).
 * Zero Math.random(); headless-safe.
 */

export const FOUNTAIN_PRESETS = Object.freeze({
    particle_fountain: Object.freeze({ emitter: 'cone_fountain', count: 64, speed: 4.0, gravity: -9.81, life: 1.8, color: '#38e8ff' }),
    spark_shower: Object.freeze({ emitter: 'cone_fountain', count: 48, speed: 7.5, gravity: -14.0, life: 0.9, color: '#ffd166' }),
    thruster_plume: Object.freeze({ emitter: 'cone_fountain', count: 40, speed: 10.0, gravity: 0.0, life: 0.45, color: '#5ab0ff' }),
    magic_rune_aura: Object.freeze({ emitter: 'ring', count: 36, speed: 1.2, gravity: 0.8, life: 2.2, color: '#b77bff' }),
    shield_shatter: Object.freeze({ emitter: 'sphere_burst', count: 56, speed: 6.0, gravity: -4.0, life: 0.8, color: '#63d8ff' }),
    debris_burst: Object.freeze({ emitter: 'sphere_burst', count: 32, speed: 5.2, gravity: -12.0, life: 1.5, color: '#8f7d6a' })
});

let _vfxWasm = null;

export function setVfxWasm(vfxWasm) {
    _vfxWasm = vfxWasm || null;
}

export function getVfxWasm() {
    return _vfxWasm;
}

export const EXPLOSION_TIERS = Object.freeze(['sprite_sheet_2d', 'hybrid_particles_glow', 'volumetric_splat_sim']);

export const GLOW_HALO_WGSL = /* wgsl */ `
@fragment
fn fs_glow_halo(@location(0) uv : vec2<f32>) -> @location(0) vec4<f32> {
    let d = length(uv * 2.0 - vec2<f32>(1.0, 1.0));
    let a = exp(-d * d * 4.2);
    return vec4<f32>(vec3<f32>(1.0, 0.85, 0.55) * a, a);
}
`;

function _rng(seed = 101) {
    let s = (Number(seed) || 101) >>> 0;
    return () => {
        s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
        return s / 4294967296;
    };
}

export function createGlowHaloMaterial(params = {}) {
    const mat = new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        uniforms: {
            uColor: { value: new THREE.Color(params.color ?? 0x38e8ff) },
            uIntensity: { value: params.intensity ?? 1.25 },
            uFalloff: { value: params.falloff ?? 4.2 }
        },
        vertexShader: /* glsl */ `
            varying vec2 vUv;
            void main() {
                vUv = uv;
                gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
            }
        `,
        fragmentShader: /* glsl */ `
            uniform vec3 uColor;
            uniform float uIntensity;
            uniform float uFalloff;
            varying vec2 vUv;
            void main() {
                float d = length(vUv * 2.0 - 1.0);
                if (d > 1.0) discard;
                float a = exp(-d * d * uFalloff);
                gl_FragColor = vec4(uColor * uIntensity * a, a);
            }
        `
    });
    mat.userData = { shaderId: 'glow_halo', wgslSource: GLOW_HALO_WGSL };
    return mat;
}

export function createSpriteSheetFlipbookMaterial({ cols = 4, rows = 4, fps = 24, texture = null } = {}) {
    const totalFrames = Math.max(1, cols * rows);
    return new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        uniforms: {
            tSpriteSheet: { value: texture },
            uCols: { value: cols },
            uRows: { value: rows },
            uFrame: { value: 0 },
            uTotalFrames: { value: totalFrames },
            uFps: { value: fps }
        },
        vertexShader: /* glsl */ `
            varying vec2 vUv;
            void main() {
                vUv = uv;
                gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
            }
        `,
        fragmentShader: /* glsl */ `
            uniform sampler2D tSpriteSheet;
            uniform float uCols;
            uniform float uRows;
            uniform float uFrame;
            varying vec2 vUv;
            void main() {
                float f = floor(uFrame);
                float col = mod(f, max(1.0, uCols));
                float row = floor(f / max(1.0, uCols));
                vec2 cellUv = vec2((vUv.x + col) / max(1.0, uCols), 1.0 - (1.0 - vUv.y + row) / max(1.0, uRows));
                gl_FragColor = texture2D(tSpriteSheet, cellUv);
            }
        `
    });
}

export class VFXParticleFountain {
    constructor(presetOrSpec = 'particle_fountain', options = {}) {
        const base = typeof presetOrSpec === 'string'
            ? (FOUNTAIN_PRESETS[presetOrSpec] || FOUNTAIN_PRESETS.particle_fountain)
            : presetOrSpec;
        this.emitter = base.emitter || 'cone_fountain';
        this.baseCount = base.count || 32;
        this.speed = base.speed ?? 4.0;
        this.gravity = base.gravity ?? -9.81;
        this.life = base.life ?? 1.5;
        this.color = base.color || '#38e8ff';
        this.seed = options.seed ?? 777;
        this.particles = [];
        this.elapsed = 0;
        this.spawn(options.particleDensity ?? 1.0);
    }

    spawn(density = 1.0) {
        const d = Math.max(0, Math.min(1, Number(density)));
        const count = Math.max(0, Math.round(this.baseCount * d));
        const rng = _rng(this.seed);
        this.particles = [];
        for (let i = 0; i < count; i++) {
            const angle = rng() * Math.PI * 2;
            const spread = this.emitter === 'ring' ? 1.0 : (0.2 + rng() * 0.8);
            const vx = Math.cos(angle) * this.speed * spread * (this.emitter === 'cone_fountain' ? 0.45 : 1.0);
            const vy = this.emitter === 'cone_fountain' ? this.speed * (0.65 + rng() * 0.35) : (rng() - 0.5) * this.speed;
            const vz = Math.sin(angle) * this.speed * spread * (this.emitter === 'cone_fountain' ? 0.45 : 1.0);
            this.particles.push({
                position: [0, 0, 0],
                velocity: [vx, vy, vz],
                age: rng() * this.life,
                life: this.life
            });
        }
    }

    step(dt = 0.016, clientSettings = {}) {
        if (clientSettings.reducedMotion) {
            return { count: this.particles.length, elapsed: this.elapsed, frozen: true };
        }
        this.elapsed += dt;
        for (const p of this.particles) {
            p.age += dt;
            if (p.age >= p.life) {
                p.age = 0;
                p.position = [0, 0, 0];
            } else {
                p.velocity[1] += this.gravity * dt;
                p.position[0] += p.velocity[0] * dt;
                p.position[1] += p.velocity[1] * dt;
                p.position[2] += p.velocity[2] * dt;
            }
        }
        return { count: this.particles.length, elapsed: this.elapsed, frozen: false };
    }
}

export class VFXExplosionController {
    constructor() {
        this.active = [];
        this._nextId = 1;
    }

    spawnExplosion(spec = {}) {
        const tier = EXPLOSION_TIERS.includes(spec.tier) ? spec.tier : 'hybrid_particles_glow';
        const id = `exp_${this._nextId++}`;
        const entry = {
            id,
            tier,
            position: spec.position || [0, 0, 0],
            radius: spec.radius ?? 3.0,
            age: 0,
            duration: spec.duration ?? 1.2,
            cols: spec.cols ?? 4,
            rows: spec.rows ?? 4,
            currentFrame: 0,
            splats: tier === 'volumetric_splat_sim'
                ? Array.from({ length: 16 }, (_, i) => ({ position: [0, i * 0.1, 0], scale: [0.5, 0.5, 0.5], opacity: 0.9 }))
                : null,
            fountain: tier !== 'sprite_sheet_2d' ? new VFXParticleFountain('spark_shower', { seed: this._nextId * 31 }) : null
        };
        this.active.push(entry);
        return entry;
    }

    step(dt = 0.016) {
        const surviving = [];
        for (const e of this.active) {
            e.age += dt;
            if (e.age >= e.duration) continue;
            const t = e.age / e.duration;
            e.currentFrame = Math.min(e.cols * e.rows - 1, Math.floor(t * e.cols * e.rows));
            if (e.fountain) e.fountain.step(dt);
            surviving.push(e);
        }
        this.active = surviving;
        return this.active.length;
    }
}
