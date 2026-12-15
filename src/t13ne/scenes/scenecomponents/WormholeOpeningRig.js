/**
 * @module Scenes/Components/WormholeOpeningRig
 * @description Reusable 3D wormhole aperture + converging ship formation rig used both
 * as the intro finale (ships tearing open the starting race wormhole) and as the live
 * countdown launch gate in WormholeRaceScene. Safe in headless Node tests.
 */
import * as THREE from 'three';
import { SceneTools } from '../../core/SceneTools.js';
import { createWormholeShaderMaterial } from '../../rendering/WormholeShader.js';
import { createBasicWormholeRacer, buildBasicRacerMesh } from '../../procgen/ships/T13ShipBlueprint.js';

const FORMATION_LIVERIES = Object.freeze([
    { hullColor: 0xeaf6ff, trimColor: 0x163868, canopyColor: 0x38e8ff, shieldColor: 0x7ee8fa },
    { hullColor: 0xe63946, trimColor: 0x3c1642, canopyColor: 0xffd166, shieldColor: 0xff6b6b },
    { hullColor: 0x2ec4b6, trimColor: 0x102a43, canopyColor: 0xcbf3f0, shieldColor: 0x4cc9f0 },
    { hullColor: 0xf77f00, trimColor: 0x2b2d42, canopyColor: 0xfcbf49, shieldColor: 0xff9f1c }
]);

const clamp01 = (v) => Math.min(1, Math.max(0, Number(v) || 0));

const _beamDir = new THREE.Vector3();
const _beamUp = new THREE.Vector3(0, 1, 0);
const _shipPos = new THREE.Vector3();
const _shipNextPos = new THREE.Vector3();
const _noseOffset = new THREE.Vector3();
const _plumeDir = new THREE.Vector3();

export class WormholeOpeningRig {
    constructor({
        includeShips = true,
        shaderModeIndex = 0,
        radius = 18,
        shipCount = 4,
        leadShipMesh = null
    } = {}) {
        this.radius = Math.max(4, Number(radius) || 18);
        this.includeShips = Boolean(includeShips);
        this.shipCount = this.includeShips ? Math.max(1, Math.min(6, Number(shipCount) || 4)) : 0;
        this.leadShipMesh = leadShipMesh || null;
        this.openProgress = 0;

        this.group = new THREE.Group();
        this.group.name = 'WormholeOpeningRig';

        this.throatMesh = null;
        this.throatCapMesh = null;
        this.throatMaterial = null;
        this.apertureMesh = null;
        this.apertureMaterial = null;
        this.rings = [];
        this.singularity = null;
        this.ships = [];
        this.beams = [];

        this._buildThroat(shaderModeIndex);
        this._buildAperture(shaderModeIndex);
        this._buildRings();
        this._buildSingularity();
        if (this.includeShips) {
            this._buildFormation();
        }
        this.setOpenProgress(0);
    }

    _buildThroat(shaderModeIndex) {
        const R = this.radius;
        const length = R * 7.8;
        const profile = [];
        const steps = 28;
        for (let i = 0; i <= steps; i++) {
            const t = i / steps;
            const flare = Math.pow(1 - t, 2.2);
            const r = R * (0.28 + 0.72 * flare);
            const y = -t * length;
            profile.push(new THREE.Vector2(r, y));
        }
        const geom = new THREE.LatheGeometry(profile, 48);
        // Lathe points revolve around Y; rotate +90deg on X so mouth (y=0) faces +Z and throat runs along -Z
        geom.rotateX(Math.PI / 2);

        this.throatMaterial = createWormholeShaderMaterial({
            baseColor: 0x1a2868,
            accentColor: 0x38e8ff,
            forkColor: 0x9b5de5,
            speed: 1.85,
            instability: 0.22,
            shaderModeIndex,
            audioOnlyHarmonics: true,
            transparent: false
        });

        this.throatMesh = new THREE.Mesh(geom, this.throatMaterial);
        this.throatMesh.name = 'WormholeThroatFunnel';
        this.group.add(this.throatMesh);

        // Seal far end of the wormhole throat with a luminous deep-interior cap (never a black star-hole)
        const capGeom = new THREE.CircleGeometry(R * 0.30, 32);
        const capMat = new THREE.MeshBasicMaterial({
            color: 0x1e4d9b,
            side: THREE.DoubleSide
        });
        this.throatCapMesh = new THREE.Mesh(capGeom, capMat);
        this.throatCapMesh.name = 'WormholeThroatInteriorCap';
        this.throatCapMesh.position.set(0, 0, -length + 0.2);
        this.group.add(this.throatCapMesh);
    }

    _buildAperture(shaderModeIndex) {
        const R = this.radius;
        const geom = new THREE.RingGeometry(R * 0.84, R * 1.95, 72, 2);
        this.apertureMaterial = new THREE.ShaderMaterial({
            uniforms: {
                u_time: { value: 0 },
                u_open: { value: 0 },
                u_shaderMode: { value: shaderModeIndex }
            },
            vertexShader: `
                varying vec3 vLocal;
                void main() {
                    vLocal = position;
                    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
                }
            `,
            fragmentShader: `
                uniform float u_time;
                uniform float u_open;
                uniform float u_shaderMode;
                varying vec3 vLocal;
                void main() {
                    float r = length(vLocal.xy);
                    float innerR = ${(R * 0.84).toFixed(2)};
                    float outerR = ${(R * 1.95).toFixed(2)};
                    float rNorm = clamp((r - innerR) / (outerR - innerR), 0.0, 1.0);
                    float angle = atan(vLocal.y, vLocal.x);

                    float swirl = 0.5 + 0.5 * sin(angle * 4.0 - u_time * 2.2 + rNorm * 7.5);
                    float swirl2 = 0.5 + 0.5 * cos(angle * 7.0 + u_time * 1.4 - rNorm * 11.0);
                    float lip = exp(-rNorm * 9.0);
                    float outerFade = smoothstep(1.0, 0.45, rNorm);
                    float raw = (lip * 0.95 + swirl * 0.45 * (1.0 - rNorm) + swirl2 * 0.25 * (1.0 - rNorm)) * outerFade;

                    if (u_shaderMode < 0.5) {
                        raw = floor(raw * 5.0 + 0.25) / 5.0;
                    }

                    vec3 cyan = vec3(0.22, 0.91, 1.0);
                    vec3 violet = vec3(0.62, 0.34, 0.96);
                    vec3 gold = vec3(1.0, 0.80, 0.34);
                    vec3 col = mix(violet, cyan, smoothstep(0.15, 0.85, swirl));
                    col = mix(col, gold, clamp(lip * 0.72, 0.0, 1.0));

                    float alpha = clamp(raw * (0.25 + 0.75 * u_open), 0.0, 0.96);
                    if (alpha < 0.01) discard;
                    gl_FragColor = vec4(col, alpha);
                }
            `,
            transparent: true,
            blending: THREE.AdditiveBlending,
            depthWrite: false,
            side: THREE.DoubleSide
        });

        this.apertureMesh = new THREE.Mesh(geom, this.apertureMaterial);
        this.apertureMesh.name = 'WormholeApertureRim';
        this.group.add(this.apertureMesh);
    }

    _buildRings() {
        const R = this.radius;
        // Subtle swirling plasma filaments tightly hugging the aperture mouth lip (never detached floating rings)
        const specs = [
            { radius: R * 0.96, tube: 0.14, tiltX: 0.05, tiltY: 0.0, zOffset: 0.15, color: 0x38e8ff, speedZ: 0.75, speedX: 0.04 },
            { radius: R * 1.04, tube: 0.12, tiltX: -0.06, tiltY: 0.05, zOffset: 0.25, color: 0x72efdd, speedZ: -0.58, speedX: -0.05 },
            { radius: R * 1.12, tube: 0.10, tiltX: 0.04, tiltY: -0.06, zOffset: 0.05, color: 0x9b5de5, speedZ: 0.42, speedX: 0.03 }
        ];
        for (const s of specs) {
            const geom = new THREE.TorusGeometry(s.radius, s.tube, 10, 64);
            const mat = new THREE.MeshBasicMaterial({
                color: s.color,
                transparent: true,
                opacity: 0.42,
                blending: THREE.AdditiveBlending,
                depthWrite: false
            });
            const mesh = new THREE.Mesh(geom, mat);
            mesh.position.z = s.zOffset;
            mesh.rotation.set(s.tiltX, s.tiltY, 0);
            mesh.userData = { speedZ: s.speedZ, speedX: s.speedX, baseTiltX: s.tiltX };
            this.rings.push(mesh);
            this.group.add(mesh);
        }
    }

    _buildSingularity() {
        const R = this.radius;
        let obj;
        if (typeof document !== 'undefined' && SceneTools?.createGlowTexture) {
            const mat = new THREE.SpriteMaterial({
                map: SceneTools.createGlowTexture(),
                color: 0x9cf4ff,
                transparent: true,
                opacity: 0.5,
                blending: THREE.AdditiveBlending,
                depthWrite: false
            });
            obj = new THREE.Sprite(mat);
            obj.scale.set(R * 2.2, R * 2.2, 1);
        } else {
            const mat = new THREE.MeshBasicMaterial({
                color: 0x9cf4ff,
                transparent: true,
                opacity: 0.5,
                blending: THREE.AdditiveBlending,
                depthWrite: false
            });
            obj = new THREE.Mesh(new THREE.SphereGeometry(R * 0.4, 12, 10), mat);
        }
        obj.position.set(0, 0, -R * 1.1);
        obj.name = 'WormholeSingularityCore';
        this.singularity = obj;
        this.group.add(obj);
    }

    _buildFormation() {
        const baseAngles = [0.28, 1.85, 3.42, 4.98];

        for (let i = 0; i < this.shipCount; i++) {
            const livery = FORMATION_LIVERIES[i % FORMATION_LIVERIES.length];
            const ship = createBasicWormholeRacer({
                id: `portal-racer-${i + 1}`,
                name: i === 0 ? 'Vanguard Sparrow' : `Escort Racer ${i}`
            });
            ship.livery = livery;
            let mesh;
            if (i === 0 && this.leadShipMesh && typeof this.leadShipMesh.clone === 'function') {
                mesh = new THREE.Group();
                mesh.name = 'IntroLeadShip';
                const hullClone = this.leadShipMesh.clone(true);
                const box = new THREE.Box3().setFromObject(hullClone);
                const size = box.getSize(new THREE.Vector3());
                const maxDim = Math.max(size.x, size.y, size.z);
                if (maxDim > 0.01) {
                    hullClone.scale.multiplyScalar(3.6 / maxDim);
                }
                mesh.add(hullClone);
                const shieldSphere = new THREE.Mesh(
                    new THREE.SphereGeometry(2.35, 18, 14),
                    new THREE.MeshBasicMaterial({
                        color: livery.shieldColor,
                        transparent: true,
                        opacity: 0.22,
                        depthWrite: false
                    })
                );
                mesh.add(shieldSphere);
                mesh.userData.shieldMesh = shieldSphere;
            } else {
                mesh = buildBasicRacerMesh(ship);
                mesh.scale.setScalar(1.18);
                if (mesh.userData?.shieldMesh) {
                    mesh.userData.shieldMesh.visible = true;
                }
                if (mesh.userData?.shieldMaterial) {
                    mesh.userData.shieldMaterial.wireframe = false;
                    mesh.userData.shieldMaterial.opacity = 0.22;
                    mesh.userData.shieldMaterial.depthWrite = false;
                }
            }

            // Elongated glowing thruster plume trailing behind tail (-Z; ship nose is +Z)
            const glowMesh = new THREE.Mesh(
                new THREE.ConeGeometry(0.45, 3.8, 8),
                new THREE.MeshBasicMaterial({
                    color: livery.canopyColor,
                    transparent: true,
                    opacity: 0.9,
                    blending: THREE.AdditiveBlending,
                    depthWrite: false
                })
            );
            glowMesh.rotation.x = -Math.PI / 2;
            glowMesh.position.set(0, 0, -3.55);
            mesh.add(glowMesh);

            this.group.add(mesh);

            const beamGeom = new THREE.CylinderGeometry(0.14, 0.42, 1, 8, 1, true);
            const beamMat = new THREE.MeshBasicMaterial({
                color: i % 2 === 0 ? 0x38e8ff : 0xffd166,
                transparent: true,
                opacity: 0,
                blending: THREE.AdditiveBlending,
                depthWrite: false,
                side: THREE.DoubleSide
            });
            const beam = new THREE.Mesh(beamGeom, beamMat);
            beam.visible = false;
            this.group.add(beam);

            this.ships.push({
                index: i,
                mesh,
                ship,
                plume: glowMesh,
                baseAngle: baseAngles[i % baseAngles.length] + (i >= 4 ? 0.55 : 0),
                alignStart: 0.44 + i * 0.025,
                diveStart: 0.62 + i * 0.025,
                diveEnd: 0.94 + i * 0.015,
                throatRadiusFactor: 0.14 + (i % 4) * 0.055,
                phase: i * 1.45
            });
            this.beams.push(beam);
        }
    }

    /**
     * Evaluates a ship's parametric spiral-orbit (0 -> diveStart) and wormhole-entry plunge
     * (diveStart -> diveEnd -> 1.0) so ships visibly bank around the opening, then peel off
     * and dive nose-first deep down the -Z wormhole throat.
     */
    _sampleShipPosition(entry, rawP, outPos) {
        const R = this.radius;
        const p = Math.max(0, Math.min(1.06, rawP));
        const alignStart = entry.alignStart ?? 0.44;
        const diveStart = entry.diveStart;
        const diveEnd = entry.diveEnd;

        if (p <= alignStart) {
            const orbitT = alignStart > 0 ? p / alignStart : 1;
            const angle = entry.baseAngle + orbitT * 1.15 * Math.PI;
            const r = R * (2.15 - 0.70 * orbitT);
            const z = R * 1.45;
            const yWave = Math.sin(angle * 2.0 + entry.phase) * R * 0.04;
            outPos.set(Math.cos(angle) * r, Math.sin(angle) * r + yWave, z);
            return 0;
        }

        if (p <= diveStart) {
            const alignT = (p - alignStart) / Math.max(0.05, diveStart - alignStart);
            const smooth = alignT * alignT * (3 - 2 * alignT);
            const angleAtAlign = entry.baseAngle + 1.15 * Math.PI;
            const angle = angleAtAlign + smooth * 0.45 * Math.PI;
            const targetR = R * (0.48 + entry.throatRadiusFactor);
            const r = THREE.MathUtils.lerp(R * 1.45, targetR, smooth);
            const z = THREE.MathUtils.lerp(R * 1.45, R * 0.35, smooth);
            outPos.set(Math.cos(angle) * r, Math.sin(angle) * r, z);
            return smooth * 0.25;
        }

        const diveT = Math.min(1.15, (p - diveStart) / Math.max(0.05, diveEnd - diveStart));
        const diveClamped = Math.min(1, diveT);
        const smooth = diveClamped * diveClamped * (3 - 2 * diveClamped);
        const angleAtDive = entry.baseAngle + 1.60 * Math.PI;
        const angle = angleAtDive + smooth * 0.15 * Math.PI;
        const r = THREE.MathUtils.lerp(R * (0.48 + entry.throatRadiusFactor), R * (0.45 + entry.throatRadiusFactor * 0.5), smooth);
        const z = R * (0.35 - 7.6 * Math.pow(diveT, 1.35));
        outPos.set(Math.cos(angle) * r, Math.sin(angle) * r, z);
        return Math.max(0.25, diveClamped);
    }

    _poseShipAtProgress(entry, progress) {
        const diveT = this._sampleShipPosition(entry, progress, _shipPos);
        this._sampleShipPosition(entry, progress + 0.016, _shipNextPos);

        entry.mesh.position.copy(_shipPos);
        // Ship nose points along +Z; Object3D.lookAt orients +Z along forward velocity tangent
        _plumeDir.subVectors(_shipNextPos, _shipPos);
        if (_plumeDir.lengthSq() > 1e-6) {
            entry.mesh.lookAt(_shipNextPos);
        } else {
            entry.mesh.lookAt(0, 0, -this.radius * 8);
        }
        // Aerodynamic inward bank while spinning around opening, transitioning to sleek roll inside throat
        const bankRad = THREE.MathUtils.lerp(0.76, 0.35, diveT);
        entry.mesh.rotateZ(bankRad);

        // Stretch thruster plume slightly during acceleration dive into the wormhole
        if (entry.plume) {
            entry.plume.scale.set(1, 1.0 + diveT * 1.15, 1);
        }
        return diveT;
    }

    setOpenProgress(p) {
        const clamped = clamp01(p);
        this.openProgress = clamped;

        const ease = 1 - Math.pow(1 - clamped, 3);
        const R = this.radius;

        if (this.throatMesh) {
            const xy = Math.max(0.001, ease);
            const zScale = Math.max(0.001, 0.14 + 0.86 * ease);
            this.throatMesh.scale.set(xy, xy, zScale);
            if (this.throatCapMesh) {
                this.throatCapMesh.scale.set(xy, xy, 1);
                this.throatCapMesh.position.z = -(R * 7.8 * zScale) + 0.2;
            }
        }
        if (this.apertureMaterial?.uniforms?.u_open) {
            this.apertureMaterial.uniforms.u_open.value = ease;
        }
        if (this.apertureMesh) {
            const apScale = 0.08 + 0.92 * ease;
            this.apertureMesh.scale.set(apScale, apScale, 1);
        }
        for (const ring of this.rings) {
            ring.scale.setScalar(0.15 + 0.85 * ease);
            if (ring.material) ring.material.opacity = 0.15 + 0.32 * ease;
        }
        if (this.singularity) {
            const flash = Math.exp(-Math.pow((clamped - 0.52) / 0.16, 2));
            const glowScale = R * (1.1 + 1.15 * ease + flash * 1.45);
            if (this.singularity.isSprite) {
                this.singularity.scale.set(glowScale, glowScale, 1);
            } else {
                this.singularity.scale.setScalar(0.6 + ease * 0.9 + flash);
            }
            if (this.singularity.material) {
                this.singularity.material.opacity = clamp01(0.28 + 0.40 * ease + flash * 0.35);
            }
        }

        if (this.includeShips) {
            // Emitter beams fire during spiral orbit opening (0.14 .. 0.56), cutting off cleanly before dive
            const beamEnv = (clamped >= 0.14 && clamped <= 0.56)
                ? Math.sin(((clamped - 0.14) / 0.42) * Math.PI)
                : 0;

            for (let i = 0; i < this.ships.length; i++) {
                const entry = this.ships[i];
                entry.mesh.visible = true;
                this._poseShipAtProgress(entry, clamped);

                const beam = this.beams[i];
                if (beam) {
                    if (beamEnv > 0.02) {
                        beam.visible = true;
                        _noseOffset.set(0, 0, 1.8).applyQuaternion(entry.mesh.quaternion).add(entry.mesh.position);
                        _beamDir.set(0, 0, 0).sub(_noseOffset);
                        const len = Math.max(0.1, _beamDir.length());
                        beam.position.copy(_noseOffset).addScaledVector(_beamDir, 0.5);
                        beam.scale.set(0.55 + beamEnv * 0.55, len, 0.55 + beamEnv * 0.55);
                        beam.quaternion.setFromUnitVectors(_beamUp, _beamDir.clone().normalize());
                        beam.material.opacity = clamp01(beamEnv * 0.85);
                    } else {
                        beam.visible = false;
                        beam.material.opacity = 0;
                    }
                }
            }
        }
    }

    update(timeSec = 0, deltaSec = 0.016) {
        const dt = Math.max(0, Number(deltaSec) || 0.016);
        const t = Number(timeSec) || 0;

        if (this.throatMaterial?.uniforms?.u_time) {
            this.throatMaterial.uniforms.u_time.value = t;
        }
        if (this.apertureMaterial?.uniforms?.u_time) {
            this.apertureMaterial.uniforms.u_time.value = t;
        }
        for (const ring of this.rings) {
            ring.rotation.z += dt * (ring.userData.speedZ || 0.4);
            ring.rotation.x = (ring.userData.baseTiltX || 0) + Math.sin(t * 0.9 + ring.rotation.z) * (ring.userData.speedX || 0.04);
        }
        if (this.singularity?.material && this.openProgress >= 0.9) {
            this.singularity.material.opacity = 0.62 + Math.sin(t * 2.6) * 0.1;
        }

        // Once the opening squad has entered the wormhole (openProgress >= 0.99), hide them so
        // no later arrivals bounce off the vortex edge on the menu.
        if (this.includeShips && this.openProgress >= 0.99 && t > 0.05) {
            for (let i = 0; i < this.ships.length; i++) {
                this.ships[i].mesh.visible = false;
                if (this.beams[i]) {
                    this.beams[i].visible = false;
                    this.beams[i].material.opacity = 0;
                }
            }
        }
    }

    dispose() {
        this.group.traverse((obj) => {
            if (obj.geometry?.dispose) obj.geometry.dispose();
            if (obj.material) {
                const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
                for (const m of mats) m?.dispose?.();
            }
        });
        this.ships = [];
        this.beams = [];
        this.rings = [];
    }
}

export default WormholeOpeningRig;
