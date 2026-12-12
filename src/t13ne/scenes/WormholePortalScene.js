/**
 * @module Scenes/WormholePortalScene
 * @description Intro finale & live 3D Main Menu backdrop in the starting homeworld system.
 * Displays racing ships opening the wormhole throat above the homeworld orbit, then frames
 * the open spinning aperture cleanly behind the game Home Menu.
 */
import * as THREE from 'three';
import { Scene } from '../core/Scene.js';
import { Starbox } from './scenecomponents/starbox.js';
import { WormholeOpeningRig } from './scenecomponents/WormholeOpeningRig.js';

const HERO_CAM_POS = new THREE.Vector3(-4, 2.5, 18);
const HERO_CAM_LOOK = new THREE.Vector3(10, 0, -68);
const WIDE_CAM_POS = new THREE.Vector3(30, 12, 34);
const PORTAL_ANCHOR = new THREE.Vector3(10, 0, -46);

export class WormholePortalScene extends Scene {
    constructor(viewManager, sceneData = {}) {
        super(viewManager, sceneData);
        this.systemDetails = sceneData.systemDetails || null;
        this.starData = sceneData.star || null;
        this.planetData = sceneData.planet || null;
        this.startOpen = Boolean(sceneData.startOpen);

        this.portalRig = null;
        this.homeworldMesh = null;
        this.starbox = null;

        this.openProgress = this.startOpen ? 1.0 : 0.0;
        this.elapsedSec = 0;
        this.sequenceDurationSec = 5.4;
        this._completionTriggered = false;
    }

    async _prepare(onProgress = () => {}) {
        onProgress({ status: 'Aligning orbital aperture coordinates...', percent: 0.15 });
        this.scene.background = new THREE.Color(0x02040c);

        this.activeCamera.fov = 58;
        this.activeCamera.near = 0.2;
        this.activeCamera.far = 200000;
        this.activeCamera.up.set(0, 1, 0);
        this.activeCamera.updateProjectionMatrix();

        // Crisp 3-point space lighting
        const ambient = new THREE.AmbientLight(0x3a5488, 0.9);
        const sunKey = new THREE.DirectionalLight(0xfff1dc, 1.35);
        sunKey.position.set(120, 80, 90);
        const throatRim = new THREE.PointLight(0x38e8ff, 2.2, 260);
        throatRim.position.set(PORTAL_ANCHOR.x, PORTAL_ANCHOR.y, PORTAL_ANCHOR.z + 16);
        this.scene.add(ambient, sunKey, throatRim);

        // Homeworld system starbox (exact stars + Milky Way + Galactic Core)
        onProgress({ status: 'Rendering starting system starfield...', percent: 0.45 });
        this.starbox = new Starbox(this.gameEngine);
        const starOrigin = this.starData || this.gameEngine?.galaxy?.stars?.[0] || { x: 0, y: 0, z: 0 };
        await this.starbox.generate(this.scene, starOrigin, 50000);

        // Distant backlit homeworld planet silhouette
        const planetColorHex = this.planetData?.color?.getHex
            ? this.planetData.color.getHex()
            : (typeof this.planetData?.color === 'number' ? this.planetData.color : 0x2a568a);
        const homeworldGroup = new THREE.Group();
        homeworldGroup.position.set(-78, -22, -165);

        const bodyMesh = new THREE.Mesh(
            new THREE.SphereGeometry(32, 32, 24),
            new THREE.MeshLambertMaterial({ color: planetColorHex })
        );
        const rimMesh = new THREE.Mesh(
            new THREE.SphereGeometry(33.4, 32, 24),
            new THREE.ShaderMaterial({
                uniforms: {},
                vertexShader: `
                    varying vec3 vNormal;
                    varying vec3 vView;
                    void main() {
                        vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
                        vNormal = normalize(normalMatrix * normal);
                        vView = normalize(-mvPos.xyz);
                        gl_Position = projectionMatrix * mvPos;
                    }
                `,
                fragmentShader: `
                    varying vec3 vNormal;
                    varying vec3 vView;
                    void main() {
                        float fres = pow(1.0 - max(0.0, dot(vNormal, vView)), 3.0);
                        gl_FragColor = vec4(0.24, 0.72, 1.0, fres * 0.68);
                    }
                `,
                transparent: true,
                blending: THREE.AdditiveBlending,
                side: THREE.BackSide,
                depthWrite: false
            })
        );
        homeworldGroup.add(bodyMesh, rimMesh);
        this.homeworldMesh = homeworldGroup;
        this.scene.add(homeworldGroup);

        onProgress({ status: 'Converging starter grid around wormhole aperture...', percent: 0.8 });
        const shaderIdx = this.viewManager?.renderStyleManager?.getPreset?.()?.shaderIndex ?? 0;
        this.portalRig = new WormholeOpeningRig({
            includeShips: true,
            shaderModeIndex: shaderIdx,
            radius: 18,
            shipCount: 4,
            leadShipMesh: this.sceneData?.ship?.mesh || this.gameEngine?.playerShip?.mesh || null
        });
        this.portalRig.group.position.copy(PORTAL_ANCHOR);
        this.scene.add(this.portalRig.group);

        if (this.startOpen) {
            this.openProgress = 1.0;
            this.portalRig.setOpenProgress(1.0);
            this.portalRig.update(0.1, 0.016);
            this.activeCamera.position.copy(HERO_CAM_POS);
            this.activeCamera.lookAt(HERO_CAM_LOOK);
            this._completionTriggered = true;
        } else {
            this.openProgress = 0.0;
            this.portalRig.setOpenProgress(0.0);
            this.activeCamera.position.copy(WIDE_CAM_POS);
            this.activeCamera.lookAt(PORTAL_ANCHOR);
        }

        onProgress({ status: 'Wormhole aperture stable.', percent: 1.0 });
    }

    onLoad() {
        super.onLoad();
        this.viewManager?.renderStyleManager?.applyToScene?.(this.scene);
    }

    update(time, deltaMs = 16.67) {
        super.update(time, deltaMs);
        const dt = Math.min(0.05, Math.max(0.001, (Number(deltaMs) || 16.67) / 1000));
        this.elapsedSec += dt;

        if (this.homeworldMesh) {
            this.homeworldMesh.rotation.y += dt * 0.025;
        }

        if (!this.startOpen && this.openProgress < 1.0) {
            this.openProgress = Math.min(1.0, this.elapsedSec / this.sequenceDurationSec);
            this.portalRig?.setOpenProgress(this.openProgress);

            const dollyT = this.openProgress < 0.5
                ? 4 * this.openProgress * this.openProgress * this.openProgress
                : 1 - Math.pow(-2 * this.openProgress + 2, 3) / 2;
            this.activeCamera.position.lerpVectors(WIDE_CAM_POS, HERO_CAM_POS, dollyT);
            this.activeCamera.lookAt(
                THREE.MathUtils.lerp(PORTAL_ANCHOR.x, HERO_CAM_LOOK.x, dollyT),
                THREE.MathUtils.lerp(PORTAL_ANCHOR.y, HERO_CAM_LOOK.y, dollyT),
                THREE.MathUtils.lerp(PORTAL_ANCHOR.z, HERO_CAM_LOOK.z, dollyT)
            );

            if (this.openProgress >= 1.0 && !this._completionTriggered) {
                this._completionTriggered = true;
                this.complete();
            }
        } else if (this.activeCamera) {
            // Subtle idle camera breathing behind the live Title Menu
            const t = this.elapsedSec;
            this.activeCamera.position.set(
                HERO_CAM_POS.x + Math.sin(t * 0.28) * 1.1,
                HERO_CAM_POS.y + Math.cos(t * 0.22) * 0.6,
                HERO_CAM_POS.z
            );
            this.activeCamera.lookAt(HERO_CAM_LOOK);
        }

        this.portalRig?.update(this.elapsedSec, dt);
        this.starbox?.update?.(this.elapsedSec);
    }

    onUnload() {
        this.portalRig?.dispose?.();
        this.portalRig = null;
        super.onUnload();
    }

    dispose() {
        this.portalRig?.dispose?.();
        this.portalRig = null;
        super.dispose();
    }
}

export default WormholePortalScene;
