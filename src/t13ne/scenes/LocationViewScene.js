/**
 * @module Scenes/LocationViewScene
 * @description
 * Standalone City-Builder Planetary Surface & Location View Controller.
 * Combines PlanetSurfaceEnvironment, PlanetaryRenderer, and VTTGodTools
 * with smooth WASD/Arrow/Drag/Edge-Scroll panning, orbit, zoom, POI quick-jump,
 * live terrain sculpting, 2-click road cutting, procedural feature placement,
 * and Wavefront .obj export.
 */
import * as THREE from 'three';
import { PlanetSurfaceEnvironment } from '../procgen/planet/PlanetSurfaceEnvironment.js';
import { PlanetaryRenderer } from '../rendering/PlanetaryRenderer.js';
import { VTTGodTools } from '../modules/vtt/VTTGodTools.js';

export class LocationViewController {
    constructor(container, options = {}) {
        this.container = container;
        this.options = options;

        this.scene = new THREE.Scene();
        this.scene.background = new THREE.Color(0x132230);
        this.scene.fog = new THREE.FogExp2(0x132230, 0.0018);

        const width = container?.clientWidth || 1280;
        const height = container?.clientHeight || 720;

        this.camera = new THREE.PerspectiveCamera(52, width / height, 0.5, 2500);
        this.renderer = new THREE.WebGLRenderer({ antialias: true, logarithmicDepthBuffer: true });
        this.renderer.setSize(width, height);
        this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
        this.renderer.shadowMap.enabled = true;

        if (container) {
            container.innerHTML = '';
            container.appendChild(this.renderer.domElement);
        }

        const ambient = new THREE.AmbientLight(0xdbeafe, 0.65);
        this.scene.add(ambient);
        const hemi = new THREE.HemisphereLight(0xe0f2fe, 0x334155, 0.75);
        this.scene.add(hemi);
        const sun = new THREE.DirectionalLight(0xfffbeb, 1.35);
        sun.position.set(160, 260, 120);
        this.scene.add(sun);

        // City-builder camera rig state
        this.target = new THREE.Vector3(0, 0, 0);
        this.desiredTarget = new THREE.Vector3(0, 0, 0);
        this.yaw = Math.PI * 0.25;
        this.pitch = 0.78;
        this.distance = 85;
        this.desiredDistance = 85;
        this.edgeScrollEnabled = false;

        this.activeTool = 'pan';
        this.roadStartPoint = null;
        this.lastPlacedObject = null;

        this.environment = null;
        this.planetaryRenderer = null;
        this.godTools = null;
        this.terrainMesh = null;

        this.keys = new Set();
        this.pointer = new THREE.Vector2();
        this.raycaster = new THREE.Raycaster();
        this.isPanning = false;
        this.isOrbiting = false;
        this.lastPointer = { x: 0, y: 0 };
        this.mouseNDC = { x: 0, y: 0, inside: false };

        this._clock = new THREE.Clock();
        this._rafId = null;
        this._boundListeners = [];

        this._bindEvents();
        this._animate();
    }

    loadPlanet({ name = 'New Terra', type = 'terrestrial', seed = 'terra-5713', eras = null, genres = null } = {}) {
        if (this.planetaryRenderer?.root) {
            this.scene.remove(this.planetaryRenderer.root);
        }
        if (this.godTools) {
            this.godTools.dispose();
        }

        const planetData = {
            name,
            type,
            seed,
            ...(Array.isArray(eras) && eras.length ? { eras } : {}),
            ...(Array.isArray(genres) && genres.length ? { genres } : {})
        };
        this.environment = new PlanetSurfaceEnvironment(planetData);
        this.planetaryRenderer = new PlanetaryRenderer(this.scene);
        this.planetaryRenderer.render(this.environment);

        this.terrainMesh = this.planetaryRenderer.root.getObjectByName('terrain') || null;
        this.godTools = new VTTGodTools({
            scene: this.scene,
            size: this.environment.generator.worldSize,
            segments: 96
        });

        if (this.terrainMesh?.geometry) {
            this.godTools.terrainMesh = this.terrainMesh;
            const pos = this.terrainMesh.geometry.attributes.position;
            if (pos && pos.count === this.godTools.heights.length) {
                for (let i = 0; i < pos.count; i++) {
                    this.godTools.heights[i] = pos.getY(i);
                }
            }
        }

        const biomeName = this.environment.generator.biome.name;
        const skyMap = {
            terrestrial: 0x8ecae6,
            ocean: 0x8ecae6,
            fantasy_woodland: 0x94d2bd,
            fungal_wilds: 0x5c5470,
            alien_crystal: 0x2b2d42,
            alien_mycelial: 0x3c1642,
            alien_tentacle: 0x1d353a,
            desert: 0xedd2a4,
            ice: 0xcbe8f6,
            volcanic: 0x3d2422,
            barren: 0x4b5563
        };
        const skyColor = skyMap[biomeName] || 0x8ecae6;
        this.scene.background = new THREE.Color(skyColor);
        this.scene.fog = new THREE.FogExp2(skyColor, 0.0014);

        const primaryPoi = (this.environment.pointsOfInterest || []).find(p =>
            ['settlement', 'research_station'].includes(p.type)
        );
        const focusX = primaryPoi ? primaryPoi.x : 0;
        const focusZ = primaryPoi ? primaryPoi.z : 0;
        const focusY = this.environment.getTerrainHeight(focusX, focusZ);
        this.target.set(focusX, focusY, focusZ);
        this.desiredTarget.set(focusX, focusY, focusZ);
        this.distance = 75;
        this.desiredDistance = 75;

        return {
            biome: this.environment.generator.biome.name,
            worldClass: this.environment.generator.biome.worldClass,
            pois: this.environment.pointsOfInterest || [],
            roadCount: (this.environment.roads || []).length,
            buildingCount: (this.environment.buildings || []).length,
            treeCount: (this.environment.trees || []).length,
            clutterCount: (this.environment.clutter || []).length
        };
    }

    setTool(tool) {
        this.activeTool = tool || 'pan';
        this.roadStartPoint = null;
    }

    setEdgeScroll(enabled) {
        this.edgeScrollEnabled = Boolean(enabled);
    }

    focusOn(x, z, distance = 65) {
        const y = this.environment ? this.environment.getTerrainHeight(x, z) : 0;
        this.desiredTarget.set(x, y, z);
        this.desiredDistance = Math.max(18, Math.min(280, distance));
    }

    exportSceneOBJ() {
        if (!this.godTools) return '';
        return this.godTools.exportToOBJ(this.planetaryRenderer?.root || this.scene, 't13_planet_surface');
    }

    exportLastFeatureOBJ() {
        if (!this.godTools) return '';
        const targetObj = this.lastPlacedObject || this.planetaryRenderer?.root || this.scene;
        return this.godTools.exportToOBJ(targetObj, 't13_prop');
    }

    _raycastTerrain(clientX, clientY) {
        const dom = this.renderer.domElement;
        const rect = dom.getBoundingClientRect();
        this.pointer.x = ((clientX - rect.left) / rect.width) * 2 - 1;
        this.pointer.y = -((clientY - rect.top) / rect.height) * 2 + 1;
        this.raycaster.setFromCamera(this.pointer, this.camera);
        if (this.terrainMesh) {
            const hits = this.raycaster.intersectObject(this.terrainMesh, false);
            if (hits.length > 0) return hits[0].point;
        }
        const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -this.target.y);
        const pt = new THREE.Vector3();
        this.raycaster.ray.intersectPlane(plane, pt);
        return pt;
    }

    _handleToolClick(point) {
        if (!point || !this.godTools) return;
        const tool = this.activeTool;
        if (tool === 'raise' || tool === 'lower' || tool === 'flatten' || tool === 'smooth') {
            this.godTools.applyBrush({
                type: tool,
                x: point.x,
                z: point.z,
                radius: 14,
                strength: tool === 'flatten' ? 1 : 3.5,
                targetHeight: point.y
            });
            return;
        }
        if (tool === 'road') {
            if (!this.roadStartPoint) {
                this.roadStartPoint = { x: point.x, z: point.z };
                this.options.onStatus?.('Road start set. Click destination point.');
            } else {
                this.godTools.createRoad(this.roadStartPoint, { x: point.x, z: point.z }, {
                    width: 4.5,
                    shoulderWidth: 5
                });
                this.roadStartPoint = null;
                this.options.onStatus?.('Road carved with cuttings & embankments.');
            }
            return;
        }
        if (tool.startsWith('place:')) {
            const kind = tool.slice(6);
            const feat = this.godTools.placeFeature(kind, { x: point.x, y: point.y, z: point.z });
            this.lastPlacedObject = feat?.object3D || feat?.mesh || null;
            this.options.onStatus?.(`Placed procedural ${kind} at (${point.x.toFixed(1)}, ${point.z.toFixed(1)}).`);
        }
    }

    _bindEvents() {
        const dom = this.renderer.domElement;
        const on = (el, ev, fn, opts) => {
            el.addEventListener(ev, fn, opts);
            this._boundListeners.push(() => el.removeEventListener(ev, fn, opts));
        };

        on(window, 'resize', () => {
            if (!this.container) return;
            const w = this.container.clientWidth || window.innerWidth;
            const h = this.container.clientHeight || window.innerHeight;
            this.camera.aspect = w / h;
            this.camera.updateProjectionMatrix();
            this.renderer.setSize(w, h);
        });

        on(window, 'keydown', (e) => {
            if (['INPUT', 'SELECT', 'TEXTAREA'].includes(document.activeElement?.tagName)) return;
            this.keys.add(e.key.toLowerCase());
        });
        on(window, 'keyup', (e) => this.keys.delete(e.key.toLowerCase()));

        on(dom, 'contextmenu', (e) => e.preventDefault());

        on(dom, 'pointerdown', (e) => {
            this.lastPointer = { x: e.clientX, y: e.clientY };
            if (e.button === 2) {
                this.isOrbiting = true;
            } else if (e.button === 0) {
                if (this.activeTool === 'pan') {
                    this.isPanning = true;
                } else {
                    const pt = this._raycastTerrain(e.clientX, e.clientY);
                    this._handleToolClick(pt);
                }
            }
        });

        on(window, 'pointermove', (e) => {
            const rect = dom.getBoundingClientRect();
            this.mouseNDC.x = ((e.clientX - rect.left) / Math.max(1, rect.width)) * 2 - 1;
            this.mouseNDC.y = ((e.clientY - rect.top) / Math.max(1, rect.height)) * 2 - 1;
            this.mouseNDC.inside = e.clientX >= rect.left && e.clientX <= rect.right && e.clientY >= rect.top && e.clientY <= rect.bottom;

            const dx = e.clientX - this.lastPointer.x;
            const dy = e.clientY - this.lastPointer.y;
            this.lastPointer = { x: e.clientX, y: e.clientY };

            if (this.isOrbiting) {
                this.yaw -= dx * 0.006;
                this.pitch = Math.max(0.25, Math.min(1.42, this.pitch + dy * 0.006));
            } else if (this.isPanning) {
                const panSpeed = this.distance * 0.0018;
                const forwardX = -Math.sin(this.yaw);
                const forwardZ = -Math.cos(this.yaw);
                const rightX = Math.cos(this.yaw);
                const rightZ = -Math.sin(this.yaw);
                this.desiredTarget.x += (-dx * rightX + dy * forwardX) * panSpeed;
                this.desiredTarget.z += (-dx * rightZ + dy * forwardZ) * panSpeed;
            }
        });

        on(window, 'pointerup', () => {
            this.isPanning = false;
            this.isOrbiting = false;
        });

        on(dom, 'wheel', (e) => {
            e.preventDefault();
            this.desiredDistance = Math.max(18, Math.min(480, this.desiredDistance + e.deltaY * 0.08));
        }, { passive: false });
    }

    _animate() {
        this._rafId = requestAnimationFrame(() => this._animate());
        const dt = Math.min(0.05, this._clock.getDelta());

        // Keyboard + Edge-scroll panning
        let moveForward = 0;
        let moveRight = 0;
        if (this.keys.has('w') || this.keys.has('arrowup')) moveForward += 1;
        if (this.keys.has('s') || this.keys.has('arrowdown')) moveForward -= 1;
        if (this.keys.has('d') || this.keys.has('arrowright')) moveRight += 1;
        if (this.keys.has('a') || this.keys.has('arrowleft')) moveRight -= 1;
        if (this.keys.has('q')) this.yaw += 1.4 * dt;
        if (this.keys.has('e')) this.yaw -= 1.4 * dt;

        if (this.edgeScrollEnabled && this.mouseNDC.inside) {
            if (this.mouseNDC.x > 0.88) moveRight += 0.8;
            if (this.mouseNDC.x < -0.88) moveRight -= 0.8;
            if (this.mouseNDC.y > 0.88) moveForward += 0.8;
            if (this.mouseNDC.y < -0.88) moveForward -= 0.8;
        }

        if (moveForward !== 0 || moveRight !== 0) {
            const speed = Math.max(25, this.distance * 0.75) * dt;
            const fx = -Math.sin(this.yaw);
            const fz = -Math.cos(this.yaw);
            const rx = Math.cos(this.yaw);
            const rz = -Math.sin(this.yaw);
            this.desiredTarget.x += (fx * moveForward + rx * moveRight) * speed;
            this.desiredTarget.z += (fz * moveForward + rz * moveRight) * speed;
        }

        const halfWorld = (this.environment?.generator?.worldSize || 1000) * 0.85;
        this.desiredTarget.x = Math.max(-halfWorld, Math.min(halfWorld, this.desiredTarget.x));
        this.desiredTarget.z = Math.max(-halfWorld, Math.min(halfWorld, this.desiredTarget.z));

        if (this.environment) {
            this.desiredTarget.y = this.environment.getTerrainHeight(this.desiredTarget.x, this.desiredTarget.z);
        }

        this.target.lerp(this.desiredTarget, 0.16);
        this.distance += (this.desiredDistance - this.distance) * 0.16;

        const horiz = Math.cos(this.pitch) * this.distance;
        const camX = this.target.x + Math.sin(this.yaw) * horiz;
        const camZ = this.target.z + Math.cos(this.yaw) * horiz;
        let camY = this.target.y + Math.sin(this.pitch) * this.distance;
        if (this.environment) {
            const groundBelowCam = this.environment.getTerrainHeight(camX, camZ);
            camY = Math.max(camY, groundBelowCam + 6);
        }

        this.camera.position.set(camX, camY, camZ);
        this.camera.lookAt(this.target);

        this.environment?.update?.(dt);
        this.planetaryRenderer?.update?.(dt, { camera: this.camera, target: this.target });
        this.renderer.render(this.scene, this.camera);
    }

    dispose() {
        if (this._rafId) cancelAnimationFrame(this._rafId);
        for (const unbind of this._boundListeners) unbind();
        this._boundListeners = [];
        this.godTools?.dispose();
        this.renderer.dispose();
    }
}
