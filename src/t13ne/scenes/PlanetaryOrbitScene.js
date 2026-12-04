import * as THREE from 'three';
import Logger from '/src/t13ne/core/Logger.js';
import { Scene } from '/src/t13ne/core/Scene.js';
import { PlanetGenerator } from '/src/t13ne/procgen/system/PlanetGenerator.js';
import { SceneTools } from '/src/t13ne/core/SceneTools.js';
import ProcGen from '/src/t13ne/procgen/ProcGen.js';
import { PlanetSurfaceEnvironment } from '/src/t13ne/procgen/planet/PlanetSurfaceEnvironment.js';
import { PlanetaryRenderer } from '/src/t13ne/rendering/PlanetaryRenderer.js';
import { Starbox } from '/src/t13ne/scenes/scenecomponents/starbox.js';
import { Planet } from '/src/t13ne/scenes/scenecomponents/Planet.js';
import { Asteroid } from '/src/t13ne/scenes/scenecomponents/Asteroid.js';
import { makeFaceVariant, makeHumanoidVariant } from '/src/t13ne/procgen/avatar/AvatarEngine.js';
import { sharedAvatarCache } from '/src/t13ne/procgen/avatar/AvatarCache.js';
import { speciesSkin } from '/src/t13ne/procgen/avatar/SpeciesSkins.js';
import { resolveBodyPlan } from '/src/t13ne/procgen/avatar/BodyPlanSchema.js';

/* @t13ne-pure-panel-helpers-start */
const INVALID_LORE_STRINGS = new Set([
    'null',
    'undefined',
    'nan',
    '[object object]',
    'unknown',
    'unknown world',
    'unknown species',
    'unknown society',
    'unknown anomaly'
]);

export function sanitizeLoreText(text) {
    if (text === null || text === undefined) return '';
    if (typeof text !== 'string') text = String(text);
    let clean = text.replace(/\([^)]*(Boon|Geometry|Chi|Facet|Hitch|Gematria|Success|Difficulty|Pips|Draw|Pool|Phase|Test|Action)[^)]*\)/gi, '');
    clean = clean.replace(/\[Magical Tech Cost:[^\]]*\]/gi, '');
    clean = clean.replace(/(Geometry Number|Chi Gain|Boon|Facet Score|Success Level|Difficulty Rating|Pip Gain|Draw Count|Pool Size):?\s*[\w\d+\-\s]*/gi, '');
    clean = clean.replace(/They add \+\d+ Success Level on any Action [^.]*\./gi, '');
    clean = clean.replace(/Add \+\d+ Success Level to any Action [^.]*\./gi, '');
    clean = clean.replace(/Each additional [^.]* adds a [^.]* Success Level\./gi, '');
    clean = clean.replace(/\(\s*(?:null|undefined|nan)\s*\)/gi, '');
    clean = clean.replace(/\b(?:null|undefined|NaN|\[object Object\])\b/g, '');
    return clean.replace(/\s{2,}/g, ' ').trim();
}

export function formatDiegeticEnum(str) {
    if (typeof str !== 'string') return str;
    if (!/^[A-Z0-9]+(?:_[A-Z0-9]+)+$/.test(str)) return str;
    const stripped = str.replace(/^(?:ARCHETYPE|SPECIES|SOCIETY|TECH|BIOME)_/, '');
    return stripped
        .split('_')
        .filter(Boolean)
        .map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())
        .join(' ');
}

export function cleanLoreString(val, fallback = '') {
    if (val === null || val === undefined) return fallback;
    if (Array.isArray(val)) {
        const joined = val.map((v) => cleanLoreString(v, '')).filter(Boolean).join(', ');
        return joined || fallback;
    }
    if (typeof val === 'object') {
        const extracted = val.commonName ?? val.name ?? val.title ?? val.Type ?? val.type ?? val.label ?? val.era ?? '';
        return cleanLoreString(extracted, fallback);
    }
    if (typeof val === 'number') {
        return Number.isFinite(val) ? String(val) : fallback;
    }
    let str = String(val).trim();
    if (!str) return fallback;
    str = str
        .replace(/\(\s*Chi\s*:\s*\d+\s*\)/gi, '')
        .replace(/\[Magical Tech Cost:[^\]]*\]/gi, '')
        .replace(/\b(?:null|undefined|NaN|\[object Object\])\b/g, '')
        .replace(/\(\s*\)/g, '')
        .replace(/\s{2,}/g, ' ')
        .trim();
    str = formatDiegeticEnum(str);
    const lower = str.toLowerCase();
    if (!str || INVALID_LORE_STRINGS.has(lower) || lower === 'unknown' || /^unknown\b/.test(lower)) {
        return fallback;
    }
    return str;
}

export function normalizePlanetPanelData(planetData = {}, systemData = {}, speciesData = null) {
    const p = planetData || {};
    const sys = systemData || {};
    const core = speciesData || sys.speciesCore || {};

    const planetName = cleanLoreString(p.name || sys.homeWorldName, 'Charted Homeworld');
    const planetClass = cleanLoreString(p.type, 'Terrestrial World');
    const species = cleanLoreString(
        core.commonName || core.name || core.scientificName || sys.species || p.species,
        'Indigenous Civilization'
    );

    let society = cleanLoreString(p.society || sys.society, 'Orbital Polity');
    const popNum = Number(p.population);
    if (Number.isFinite(popNum) && popNum > 0) {
        society += ` (Pop: ${Math.round(popNum).toLocaleString()})`;
    }

    const atmosphere = cleanLoreString(p.atmosphere, 'Trace Exosphere');
    const biosphere = cleanLoreString(p.biosphere, 'Sterile / Mineral');

    const rawDesc = cleanLoreString(p.description, '')
        || cleanLoreString(p.story, '')
        || cleanLoreString(sys.description, '');
    let description = sanitizeLoreText(rawDesc);
    if (!description) {
        const sysName = cleanLoreString(sys.name, 'its host star');
        description = `A ${planetClass.toLowerCase()} orbiting ${sysName} beneath a ${atmosphere.toLowerCase()} atmosphere.`;
    }

    const parsedG = Number(p.gravity);
    const radiusVal = Number(p.radius);
    const gravityNum = (Number.isFinite(parsedG) && parsedG > 0)
        ? parsedG
        : Math.max(0.25, Math.min(3.2, Number.isFinite(radiusVal) && radiusVal > 0 ? radiusVal : 1.0));
    const gravity = `${gravityNum.toFixed(2)} G`;

    const parsedT = Number(p.temperature);
    const temperature = `${Math.round(Number.isFinite(parsedT) && parsedT > 0 ? parsedT : 288)} K`;

    let techInfo = sanitizeLoreText(cleanLoreString(sys.tech || sys.techDetails?.Type || sys.techDetails?.name, ''));
    if (!techInfo) {
        const chi = Number(sys.techChi);
        if (Number.isFinite(chi)) {
            if (chi < 15) techInfo = 'Orbital Foundations Era';
            else if (chi < 35) techInfo = 'Early Interplanetary Era';
            else if (chi < 65) techInfo = 'Sub-Light Transit Era';
            else if (chi < 95) techInfo = 'Harmonic Wormhole Era';
            else techInfo = 'Singularity Transit Era';
        } else {
            techInfo = 'Orbital Transit Era';
        }
    }

    const resourceChips = [];
    let firstResourceName = '';
    if (Array.isArray(p.resources)) {
        for (const r of p.resources) {
            const rName = typeof r === 'string'
                ? cleanLoreString(r, '')
                : cleanLoreString(r?.name || r?.resource || r?.type, '');
            if (!rName) continue;
            if (!firstResourceName) firstResourceName = rName;
            const rGrade = typeof r === 'object' && r !== null
                ? cleanLoreString(r.grade || r.abundance, '')
                : '';
            const gradeTag = rGrade ? ` <span style="color:#88aa88; font-size:0.8em;">(${rGrade})</span>` : '';
            resourceChips.push(`<span style="color:#aaffaa;">${rName}</span>${gradeTag}`);
        }
    }
    const resourcesHtml = resourceChips.length > 0
        ? resourceChips.join(', ')
        : '<span style="color:#88aa88;">Standard Silicates &amp; Heavy Metals</span>';

    const physDesc = sanitizeLoreText(cleanLoreString(core.physicalDescription, ''));
    const cultDesc = sanitizeLoreText(cleanLoreString(core.culturalDescription || core.description || core.summary, ''));
    let speciesLoreHtml = '';
    if (physDesc) {
        speciesLoreHtml += `<div style="margin-top:5px; font-style:italic; color:#aaccff;">"${physDesc}"</div>`;
    }
    if (cultDesc) {
        speciesLoreHtml += `<div style="margin-top:5px; color:#ccccff;">${cultDesc}</div>`;
    }
    if (!speciesLoreHtml) {
        const trait = cleanLoreString(core.classification || core.archetype || sys.systemHistory?.era, 'Void-capable inhabitants');
        speciesLoreHtml = `<div style="margin-top:5px; color:#aaccff;">${trait}</div>`;
    }

    let poi = `Geological Survey: ${planetClass}`;
    if (firstResourceName) {
        poi = `Resource Deposit: ${firstResourceName}`;
    } else if (biosphere !== 'Sterile / Mineral' && biosphere.toLowerCase() !== 'none') {
        poi = `Biosphere Signature: ${biosphere}`;
    }

    return {
        planetName,
        planetClass,
        species,
        society,
        description,
        gravity,
        temperature,
        atmosphere,
        biosphere,
        techInfo,
        resourcesHtml,
        speciesLoreHtml,
        poi
    };
}

export function computeOrbitHandoffState(orbitHandoff, radius = 100, fovDeg = 35) {
    const safeRadius = Math.max(10, Number(radius) || 100);
    const fovVal = Number(orbitHandoff?.cameraFov) || Number(fovDeg) || 35;
    const fovRad = fovVal * (Math.PI / 180);
    const dist = safeRadius / Math.sin((fovRad * 0.6) / 2);

    const sunDir = new THREE.Vector3(500, 300, 500).normalize();
    const s = orbitHandoff?.sunDirFromPlanet;
    if (s && Number.isFinite(s.x) && Number.isFinite(s.y) && Number.isFinite(s.z)) {
        const candidate = new THREE.Vector3(s.x, s.y, s.z);
        if (candidate.lengthSq() > 1e-6) {
            sunDir.copy(candidate).normalize();
        }
    }

    const camDir = new THREE.Vector3(0, 0.25, 1.0).normalize();
    const c = orbitHandoff?.cameraDirFromPlanet;
    if (c && Number.isFinite(c.x) && Number.isFinite(c.y) && Number.isFinite(c.z)) {
        const candidate = new THREE.Vector3(c.x, c.y, c.z);
        if (candidate.lengthSq() > 1e-6) {
            candidate.normalize();
            candidate.y = THREE.MathUtils.clamp(candidate.y, -0.85, 0.85);
            if (candidate.lengthSq() > 1e-6) {
                camDir.copy(candidate).normalize();
            }
        }
    }

    return {
        fov: fovVal,
        cameraDistance: dist,
        sunPosition: sunDir.multiplyScalar(1000),
        cameraPosition: camDir.multiplyScalar(dist)
    };
}
/* @t13ne-pure-panel-helpers-end */

export class PlanetaryOrbitScene extends Scene {
    constructor(viewManager, sceneData = {}) {
        super(viewManager, sceneData);
        // Expect sceneData to be the planet object or contain it
        this.planetData = sceneData.planet || (sceneData.name ? sceneData : {}) || {};
        this.systemData = sceneData.systemDetails || sceneData.system || {};
        this.speciesData = sceneData.species || this.systemData.speciesCore || null;
        this.starData = sceneData.star || this.systemData.star || viewManager?.gameEngine?.playerStartSystem || null;
        this.orbitHandoff = sceneData.orbitHandoff || null;

        this.planetGenerator = new PlanetGenerator(null);
        this.objects = [];

        // Configuration for cinematic feel
        this.scales = {
            planetRadius: 100, // Visual radius for the main planet
            moonScale: 0.2     // Scale of moons relative to planet
        };

        // Sun position for dramatic lighting (matches LocalSpaceScene handoff when provided)
        if (this.orbitHandoff?.sunDirFromPlanet) {
            const { sunPosition } = computeOrbitHandoffState(this.orbitHandoff, this.scales.planetRadius, 35);
            this.sunPosition = sunPosition;
        } else if (sceneData.sunDirection) {
            this.sunPosition = sceneData.sunDirection.clone().normalize().multiplyScalar(1000);
        } else {
            // Default to front-right-up lighting for good visibility if no direction provided
            this.sunPosition = new THREE.Vector3(500, 300, 500);
        }

        this.sunLight = null;
        this.sunMeshes = [];
        this.asteroidObj = null;
        this.moons = [];
        this.planetMesh = null;
        this.atmosphereMesh = null;

        this.introActive = true;
        this.introTime = 0;
        this.infoPanel = null;
        this.infoPanels = [];
        this.updatablePanels = [];
        this.raycaster = new THREE.Raycaster();
        this.shipSceneReady = false;
        this.starbox = null;
        this._builtPlanetKey = null;
    }

    /**
     * Updates the scene data with new context (e.g. passed from IntroSequence or LocalSpaceScene).
     * This ensures the scene has the latest generated data before loading.
     */
    updateSceneData(data = {}) {
        const prevKey = this._builtPlanetKey;
        if (data.planet) this.planetData = data.planet;
        if (data.systemDetails || data.system) {
            this.systemData = data.systemDetails || data.system;
        }
        if (data.species || this.systemData?.speciesCore) {
            this.speciesData = data.species || this.speciesData || this.systemData.speciesCore;
        }
        if (data.star || this.systemData?.star) {
            this.starData = data.star || this.systemData.star;
        }
        if (data.orbitHandoff) {
            this.orbitHandoff = data.orbitHandoff;
        }

        const nextKey = cleanLoreString(this.planetData?.name, '');
        const hasValidPlanet = Boolean(nextKey);

        if (hasValidPlanet && (!this.planetMesh || (prevKey && prevKey !== nextKey))) {
            Logger.message("PlanetaryOrbitScene: Received updated planet data. Rebuilding scene.");
            this.buildScene();
            if (this.isActive) {
                this.createPlanetInfoPanels();
            }
        } else if (data.orbitHandoff && this.planetMesh) {
            this.applyOrbitHandoff();
        }
    }

    applyOrbitHandoff() {
        if (!this.orbitHandoff) return;
        const radius = this.scales.planetRadius * (Number(this.planetData?.radius) || 1.0);
        const state = computeOrbitHandoffState(this.orbitHandoff, radius, this.activeCamera?.fov || 35);
        this.sunPosition.copy(state.sunPosition);
        if (this.sunLight) {
            this.sunLight.position.copy(this.sunPosition);
        }
        if (this.planetMesh) {
            this.createSunVisual();
        }
        this.fitCameraToPlanet();
    }

    async _prepare(onProgress) {
        this.scene.background = new THREE.Color(0x000000);
        this.setupLighting();
        this.setupCamera();

        // If we already have data (unlikely if preloaded early, but possible), build now.
        if (cleanLoreString(this.planetData?.name, '')) {
            await this.buildScene();
        }

        if (onProgress) onProgress({ status: 'Orbit Achieved', percent: 1.0 });
    }

    async buildScene() {
        // Clear existing objects to prevent duplicates on rebuild
        if (this.planetMesh) { this.scene.remove(this.planetMesh); this.planetMesh = null; }
        if (this.atmosphereMesh) { this.scene.remove(this.atmosphereMesh); this.atmosphereMesh = null; }
        this.moons.forEach(m => this.scene.remove(m.mesh));
        this.moons = [];
        if (this.asteroidObj) { this.scene.remove(this.asteroidObj.mesh); this.asteroidObj = null; }
        for (const sm of this.sunMeshes) { this.scene.remove(sm); }
        this.sunMeshes = [];

        if (this.orbitHandoff?.sunDirFromPlanet) {
            const radius = this.scales.planetRadius * (Number(this.planetData?.radius) || 1.0);
            const state = computeOrbitHandoffState(this.orbitHandoff, radius, this.activeCamera?.fov || 35);
            this.sunPosition.copy(state.sunPosition);
            if (this.sunLight) this.sunLight.position.copy(this.sunPosition);
        }

        this._builtPlanetKey = cleanLoreString(this.planetData?.name, 'Charted Homeworld');

        await this.createSkybox();
        this.createSunVisual();
        this.createMainPlanet();
        this.createMoons();
        this.createCinematicAsteroid();
        this.fitCameraToPlanet();
        this.fadeInObject?.(this.scene, 700);
    }

    setupLighting() {
        const sunLight = new THREE.DirectionalLight(0xffffff, 2.0);
        sunLight.position.copy(this.sunPosition);
        sunLight.castShadow = true;
        this.scene.add(sunLight);
        this.sunLight = sunLight;

        // Add Hemisphere Light for vibrant sci-fi look (Sky color, Ground color, Intensity)
        const hemiLight = new THREE.HemisphereLight(0xddeeff, 0x0f0e0d, 0.6);
        this.scene.add(hemiLight);

        const ambient = new THREE.AmbientLight(0x111111, 0.2);
        this.scene.add(ambient);

        const rimLight = new THREE.DirectionalLight(0x445566, 0.8);
        rimLight.position.set(-1, 0, -1).normalize();
        this.scene.add(rimLight);
    }

    setupCamera() {
        this.activeCamera.position.set(0, 200, 800);
        this.activeCamera.lookAt(0, 0, 0);

        // Adjust FOV to make planet fill ~50% of the view
        this.activeCamera.fov = 35;
        this.activeCamera.near = 0.1;
        this.activeCamera.far = 100000; // Increased far plane to ensure skybox visibility
        this.activeCamera.updateProjectionMatrix();
        this.scene.add(this.activeCamera);

        const camLight = new THREE.PointLight(0xffffff, 0.4);
        this.activeCamera.add(camLight);

        this.setupControls('orbit', {
            target: new THREE.Vector3(0, 0, 0),
            enableDamping: true,
            dampingFactor: 0.05,
            minDistance: 120,
            maxDistance: 1000,
            autoRotate: true,
            autoRotateSpeed: 0.12
        });
    }

    fitCameraToPlanet() {
        if (!this.planetMesh) return;

        const radius = this.scales.planetRadius * (Number(this.planetData?.radius) || 1.0);
        const state = computeOrbitHandoffState(this.orbitHandoff, radius, this.orbitHandoff?.cameraFov || this.activeCamera.fov || 35);

        if (Math.abs((this.activeCamera.fov || 35) - state.fov) > 0.1) {
            this.activeCamera.fov = state.fov;
            this.activeCamera.updateProjectionMatrix();
        }

        this.activeCamera.position.copy(state.cameraPosition);
        this.activeCamera.lookAt(0, 0, 0);

        // Update controls
        if (this.cameraControls.has('orbit')) {
            const controls = this.cameraControls.get('orbit');
            controls.target.set(0, 0, 0);
            controls.minDistance = radius * 1.2;
            controls.maxDistance = state.cameraDistance * 3;
            controls.autoRotateSpeed = 0.12;
            controls.update();
        }
    }

    async onLoad() {
        const funcName = 'PlanetaryOrbitScene.onLoad';
        Logger.start(funcName);

        // Recover full context from GameEngine if partial data reached scene construction
        const ge = this.viewManager?.gameEngine;
        if (ge) {
            if (!cleanLoreString(this.systemData?.name, '') && ge.currentSystemDetails) {
                this.systemData = ge.currentSystemDetails;
            }
            if (!cleanLoreString(this.planetData?.name, '') && Array.isArray(ge.currentPlanets)) {
                this.planetData = ge.currentPlanets.find(p => p.isHomeworld) || ge.currentPlanets[0] || this.planetData;
            }
            if (!this.speciesData && (this.systemData?.speciesCore || ge.currentSystemDetails?.speciesCore)) {
                this.speciesData = this.systemData?.speciesCore || ge.currentSystemDetails?.speciesCore;
            }
            if (!this.starData) {
                this.starData = this.systemData?.star || ge.playerStartSystem || null;
            }
        }

        if (!this.planetData || !this.planetData.name) {
            Logger.warn("PlanetaryOrbitScene: Incomplete planet data on load; using fallback survey data.");
        }

        // Ensure scene is built if it wasn't in prepare
        if (!this.planetMesh) {
            await this.buildScene();
        } else if (this.orbitHandoff) {
            this.applyOrbitHandoff();
        }

        // Call super.onLoad() BEFORE creating info panels so this.isActive === true
        // when generateSurfaceSnapshot() and generateAvatarSnapshot() begin.
        super.onLoad();
        this.createPlanetInfoPanels();

        Logger.end(funcName);
    }

    async createSkybox() {
        const r = 60000; // Increased radius to be well within far plane but background
        this.starbox = new Starbox(this.viewManager.gameEngine);
        const starOrigin = this.starData || this.systemData?.star || this.viewManager?.gameEngine?.playerStartSystem || { x: 0, y: 0, z: 0 };
        await this.starbox.generate(this.scene, starOrigin, r);
    }

    createSunVisual() {
        for (const sm of this.sunMeshes) {
            this.scene.remove(sm);
        }
        this.sunMeshes = [];

        const stars = this.systemData.stars && this.systemData.stars.length > 0
            ? this.systemData.stars
            : [{ color: this.orbitHandoff?.starColor || this.starData?.color || this.systemData.starColor || 0xffffee, radius: 1.0 }];

        // Calculate a basis for offsetting stars perpendicular to the sun direction
        const sunDir = this.sunPosition.clone().normalize();
        const up = new THREE.Vector3(0, 1, 0);
        const right = new THREE.Vector3().crossVectors(sunDir, up).normalize();
        if (right.lengthSq() < 0.01) right.set(1, 0, 0); // Handle vertical sun

        let map = null;
        if (SceneTools && typeof SceneTools.createGlowTexture === 'function') {
            map = SceneTools.createGlowTexture();
        }

        if (!map) {
            const canvas = document.createElement('canvas');
            canvas.width = 32; canvas.height = 32;
            const context = canvas.getContext('2d');
            const gradient = context.createRadialGradient(16, 16, 0, 16, 16, 16);
            gradient.addColorStop(0, 'rgba(255,255,255,1)');
            gradient.addColorStop(1, 'rgba(0,0,0,0)');
            context.fillStyle = gradient;
            context.fillRect(0, 0, 32, 32);
            map = new THREE.CanvasTexture(canvas);
        }

        stars.forEach((star, i) => {
            const starColor = star.color || 0xffffee;
            const radius = (star.radius || 1.0) * 50;

            const sunGeo = new THREE.SphereGeometry(radius, 32, 32);
            const sunMat = new THREE.MeshBasicMaterial({ color: starColor });
            const sunMesh = new THREE.Mesh(sunGeo, sunMat);

            // Offset multiple stars slightly
            const offset = right.clone().multiplyScalar((i - (stars.length - 1) / 2) * 300);
            sunMesh.position.copy(this.sunPosition).add(offset);

            this.scene.add(sunMesh);
            this.sunMeshes.push(sunMesh);

            const spriteMat = new THREE.SpriteMaterial({
                map: map,
                color: starColor,
                transparent: true,
                opacity: 0.6,
                blending: THREE.AdditiveBlending
            });
            const sprite = new THREE.Sprite(spriteMat);
            sprite.scale.set(radius * 12, radius * 12, 1);
            sunMesh.add(sprite);
        });
    }

    createMainPlanet() {
        const normalized = normalizePlanetPanelData(this.planetData, this.systemData, this.speciesData);
        Logger.message(`PlanetaryOrbitScene: Generating planet ${normalized.planetName}`);

        const pData = {
            name: normalized.planetName,
            radius: Number(this.planetData?.radius) || 1.0,
            type: normalized.planetClass,
            resources: this.planetData?.resources || [],
            atmosphere: normalized.atmosphere,
            biosphere: normalized.biosphere,
            population: this.planetData?.population || 0,
            color: this.planetData?.color
        };

        const targetRadius = this.scales.planetRadius * pData.radius;

        // Center planet at origin so cross-dissolve from LocalSpaceScene frames identically
        const planetGroup = new Planet(pData, targetRadius, true);
        planetGroup.position.set(0, 0, 0);
        this.scene.add(planetGroup);
        this.planetMesh = planetGroup; // Store ref to group for rotation
    }

    createPlanetTexture(colorData) {
        const canvas = document.createElement('canvas');
        canvas.width = 512;
        canvas.height = 256;
        const ctx = canvas.getContext('2d');

        // Base Color
        const baseColor = new THREE.Color();
        if (colorData && colorData.h !== undefined) {
            baseColor.setHSL(colorData.h, colorData.s, colorData.l);
        } else if (colorData) {
            baseColor.set(colorData);
        } else {
            baseColor.setHex(0x228833);
        }

        ctx.fillStyle = `#${baseColor.getHexString()}`;
        ctx.fillRect(0, 0, 512, 256);

        const prng = ProcGen.createPRNG(this.planetData.name || 'texture');

        // Add Bands/Noise for patterning
        for (let i = 0; i < 40; i++) {
            const y = prng.nextDouble() * 256;
            const h = prng.nextDouble() * 40 + 5;
            ctx.fillStyle = `rgba(255, 255, 255, ${prng.nextDouble() * 0.15})`;
            ctx.fillRect(0, y, 512, h);

            ctx.fillStyle = `rgba(0, 0, 0, ${prng.nextDouble() * 0.15})`;
            ctx.fillRect(0, prng.nextDouble() * 256, 512, prng.nextDouble() * 40 + 5);
        }

        return new THREE.CanvasTexture(canvas);
    }

    createAtmosphere(group) {
        const cloudGeo = new THREE.SphereGeometry(10.15, 64, 64);

        let cloudMap = null;
        if (SceneTools && typeof SceneTools.createCloudTexture === 'function') {
            cloudMap = SceneTools.createCloudTexture();
        }

        const cloudMat = new THREE.MeshStandardMaterial({
            map: cloudMap,
            transparent: true,
            opacity: 0.6,
            blending: THREE.AdditiveBlending,
            side: THREE.DoubleSide
        });
        this.atmosphereMesh = new THREE.Mesh(cloudGeo, cloudMat);
        group.add(this.atmosphereMesh);
    }

    createMoons() {
        if (!this.planetData.moons || this.planetData.moons.length === 0) return;

        Logger.message(`PlanetaryOrbitScene: Creating ${this.planetData.moons.length} moons.`);
        this.moons = [];

        const prng = ProcGen.createPRNG(this.planetData.name || 'moons');

        // Ensure at least one moon for the cinematic shot
        if (this.planetData.moons.length === 0) {
            this.planetData.moons.push({ name: 'Cinematic Moon', radius: 0.2 });
        }

        this.planetData.moons.forEach((moonData, index) => {
            let moonMesh;
            const isRound = (moonData.radius && moonData.radius > 0.1);

            try {
                if (isRound) {
                    moonMesh = this.planetGenerator.generatePlanetMesh(moonData);
                } else {
                    moonMesh = new Asteroid(5);
                }
            } catch (e) {
                moonMesh = new THREE.Mesh(
                    new THREE.SphereGeometry(5, 16, 16),
                    new THREE.MeshStandardMaterial({ color: moonData.color || 0x9aa4b2 })
                );
            }

            // Scale moon
            const moonVisualRadius = Math.min(
                this.scales.planetRadius * 0.22,
                Math.max(4, this.scales.planetRadius * (moonData.radius || 0.2) * 0.45)
            );
            const genRadius = isRound ? (moonData.radius || 0.2) * 10 : 5;
            const scale = moonVisualRadius / genRadius;

            moonMesh.scale.setScalar(scale);

            // Position moon in a cinematic orbit
            const distance = this.scales.planetRadius * 2.4 + (index * 95);
            const angle = index === 0 ? Math.PI * 0.8 : prng.nextDouble() * Math.PI * 2;
            const inclination = (prng.nextDouble() - 0.5) * 0.5; // Radians

            moonMesh.position.set(
                Math.cos(angle) * distance,
                Math.sin(angle) * distance * Math.sin(inclination),
                Math.sin(angle) * distance * Math.cos(inclination)
            );

            moonMesh.traverse(child => {
                if (child.isMesh) {
                    child.castShadow = true;
                    child.receiveShadow = true;
                }
            });

            this.scene.add(moonMesh);

            this.moons.push({
                mesh: moonMesh,
                distance: distance,
                angle: angle,
                inclination: inclination,
                speed: 0.1 / (index + 1)
            });
        });
    }

    createCinematicAsteroid() {
        const prng = ProcGen.createPRNG(this.planetData.name || 'asteroid');
        const asteroid = new Asteroid(3);
        asteroid.scale.setScalar(3.0);

        this.asteroidObj = {
            mesh: asteroid,
            velocity: new THREE.Vector3(15, 2, 5),
            rotation: new THREE.Vector3(0.2, 0.3, 0.1)
        };

        asteroid.position.set(-400, -50, 200);
        asteroid.castShadow = true;
        asteroid.receiveShadow = true;
        this.scene.add(asteroid);
    }

    async preloadShipScene() {
        await new Promise(resolve => setTimeout(resolve, 3000));

        Logger.message("PlanetaryOrbitScene: Pre-loading ShipShowcaseScene in background...");
        try {
            const shipScene = await this.viewManager.sceneManager.prepareScene('ShipShowcaseScene', {}, () => {});

            if (shipScene) {
                this.viewManager.addSceneToCache('ShipShowcaseScene', shipScene);
                Logger.message("PlanetaryOrbitScene: ShipShowcaseScene cached and ready.");
                this.shipSceneReady = true;
            }
        } catch (e) {
            Logger.warn("PlanetaryOrbitScene: Failed to preload ship scene.", e);
        }
    }

    async createPlanetInfoPanels() {
        // Cleanup existing panels
        this.infoPanels.forEach(p => {
            if (p.parentNode) p.parentNode.removeChild(p);
        });
        this.infoPanels = [];

        // --- 1. Data Gathering ---
        const panelData = this._getInfoPanelData();
        const {
            planetName, planetClass, species, society, description, gravity,
            temperature, atmosphere, biosphere, techInfo, resourcesHtml, speciesLoreHtml, poi
        } = panelData;

        const sections = [
            { title: "Anomaly Analysis", pos: { top: '5%', right: '2%' }, content: `
                <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 10px; font-size: 0.85em; margin-bottom: 15px; color: #aaccff; background: rgba(0,0,0,0.3); padding: 10px; border-radius: 4px;">
                    <div><strong>Class:</strong> ${planetClass}</div>
                    <div><strong>Gravity:</strong> ${gravity}</div>
                    <div><strong>Atmosphere:</strong> ${atmosphere}</div>
                    <div><strong>Surface Temp:</strong> ${temperature}</div>
                    <div style="grid-column: span 2;"><strong>Biosphere:</strong> ${biosphere}</div>
                    <div style="grid-column: span 2;"><strong>Technological Era:</strong> ${techInfo}</div>
                </div>
                <div style="font-size: 0.9em; line-height: 1.4; margin-bottom: 15px; color: #ffffff;">
                    ${description}
                </div>`,
                id: 'anomaly-analysis'
            },
            { title: "Species Profile", pos: { bottom: '5%', right: '2%' }, content: ``, id: 'species-profile', customCreate: (container) => {
                const speciesPanel = this._createSpeciesPanel(species, society, speciesLoreHtml);
                container.appendChild(speciesPanel);
                this.generateAvatarSnapshot(speciesPanel.querySelector('.avatar-container'), panelData);
            }},
            { title: "Resource Scan", pos: { top: '5%', left: '2%' }, content: `
                <div style="color:#00ffff; font-size:0.9em; margin-bottom:5px;">STRATEGIC RESOURCES</div>
                <div style="font-size:0.8em; line-height:1.4;">${resourcesHtml}</div>`,
                id: 'resource-scan'
            },
            { title: "Surface Snapshot", pos: { bottom: '5%', left: '2%' }, content: ``, id: 'surface-snapshot', customCreate: async (container) => {
                const landCanvasContainer = this._createSurfaceScanPanel(poi, container);
                await this.generateSurfaceSnapshot(landCanvasContainer, 0, panelData);
            }}
        ];

        let currentDelay = 500;
        const totalRevealTime = 12000;
        const delayPerSection = (totalRevealTime - currentDelay) / sections.length;

        for (let i = 0; i < sections.length; i++) {
            const section = sections[i];

            const panel = document.createElement('div');
            this._styleInfoPanel(panel);

            panel.style.top = section.pos.top || 'auto';
            panel.style.bottom = section.pos.bottom || 'auto';
            panel.style.left = section.pos.left || 'auto';
            panel.style.right = section.pos.right || 'auto';
            panel.style.width = '350px';

            panel.style.opacity = '0';
            panel.style.transform = section.pos.left ? 'translateX(-50px)' : 'translateX(50px)';

            panel.innerHTML = `
                <h2 style="margin: 0 0 10px 0; color: #00ffff; text-transform: uppercase; font-size: 1.1em; border-bottom: 1px solid #005588; padding-bottom: 5px; text-shadow: 0 0 5px #00ffff;">
                    ${planetName} | ${section.title}
                </h2>
                <div class="panel-content">${section.content}</div>`;

            document.body.appendChild(panel);
            this.infoPanels.push(panel);

            if (section.customCreate) {
                const contentContainer = panel.querySelector('.panel-content');
                await section.customCreate(contentContainer);
            }

            setTimeout(() => {
                if (!this.isActive) return;
                panel.style.transition = 'opacity 1s ease-out, transform 1s ease-out';
                panel.style.opacity = '1';
                panel.style.transform = 'translateX(0)';
            }, currentDelay);

            currentDelay += delayPerSection;
        }

        // Notify that the intro is complete after everything is revealed
        setTimeout(() => {
            if (this.isActive && !this.isComplete) this.complete();
        }, currentDelay + 2000);
    }

    _styleInfoPanel(panel) {
        Object.assign(panel.style, {
            position: 'absolute', top: '10%', right: '2%', width: '400px',
            maxHeight: '80%', overflowY: 'auto', padding: '20px',
            backgroundColor: 'rgba(0, 10, 20, 0.9)', border: '1px solid #00aaff',
            boxShadow: '0 0 20px rgba(0, 170, 255, 0.4)', color: '#e0f0ff',
            fontFamily: '"Orbitron", "Courier New", monospace', zIndex: '100',
            borderRadius: '8px', backdropFilter: 'blur(8px)',
            transition: 'opacity 1s', scrollbarWidth: 'thin'
        });
    }

    _getInfoPanelData() {
        return normalizePlanetPanelData(this.planetData, this.systemData, this.speciesData);
    }

    _createSpeciesPanel(species, society, speciesLoreHtml) {
        const speciesDiv = document.createElement('div');
        speciesDiv.style.marginBottom = '15px';
        speciesDiv.style.borderTop = '1px solid #005588';
        speciesDiv.style.paddingTop = '10px';
        speciesDiv.innerHTML = `
            <div style="color:#00ffff; font-size:1.0em; margin-bottom:5px; font-weight:bold;">DOMINANT SPECIES: ${species}</div>
            <div style="color:#aaccff; font-size:0.85em; margin-bottom:10px;">SOCIETY: ${society}</div>`;

        const avContainer = document.createElement('div');
        avContainer.className = 'avatar-container';
        Object.assign(avContainer.style, {
            width: '80px', height: '80px', border: '1px solid #005588', float: 'left',
            marginRight: '15px', marginBottom: '5px', backgroundColor: '#050510',
            borderRadius: '4px', overflow: 'hidden', textAlign: 'center', lineHeight: '80px',
            color: '#00ffff', fontSize: '10px'
        });
        avContainer.innerText = 'Scanning...';
        speciesDiv.insertBefore(avContainer, speciesDiv.children[2] || null);

        const loreTextDiv = document.createElement('div');
        loreTextDiv.style.fontSize = '0.85em';
        loreTextDiv.innerHTML = speciesLoreHtml;
        speciesDiv.appendChild(loreTextDiv);

        const clearDiv = document.createElement('div');
        clearDiv.style.clear = 'both';
        speciesDiv.appendChild(clearDiv);
        return speciesDiv;
    }

    _createSurfaceScanPanel(poi, parentDiv) {
        parentDiv.style.borderTop = '1px solid #005588';
        parentDiv.style.paddingTop = '10px';
        parentDiv.innerHTML = `<div style="color:#00ffff; font-size:0.9em; margin-bottom:5px;">SURFACE SCAN: ${poi}</div>`;

        const landCanvasContainer = document.createElement('div');
        landCanvasContainer.style.border = '1px solid #005588';
        landCanvasContainer.style.width = '100%';
        landCanvasContainer.style.height = '120px';
        landCanvasContainer.style.borderRadius = '4px';
        landCanvasContainer.style.backgroundColor = '#000';
        landCanvasContainer.style.position = 'relative';

        const placeholder = document.createElement('div');
        placeholder.style.color = '#0077bb';
        placeholder.style.font = "12px monospace";
        placeholder.innerText = "Acquiring Satellite Feed...";
        placeholder.style.padding = '10px';
        landCanvasContainer.appendChild(placeholder);

        parentDiv.appendChild(landCanvasContainer);
        return landCanvasContainer;
    }

    _sanitizeLore(text) {
        return sanitizeLoreText(text);
    }

    _disposeSceneObjects(root) {
        if (!root) return;
        root.traverse((o) => {
            try { o.geometry?.dispose?.(); } catch {}
            if (o.material) {
                const mats = Array.isArray(o.material) ? o.material : [o.material];
                for (const m of mats) {
                    try { m?.map?.dispose?.(); } catch {}
                    try { m?.dispose?.(); } catch {}
                }
            }
        });
    }

    _attachScanlineOverlay(container, width, height) {
        const scanlineCanvas = document.createElement('canvas');
        scanlineCanvas.width = width;
        scanlineCanvas.height = height;
        Object.assign(scanlineCanvas.style, {
            position: 'absolute',
            top: '0',
            left: '0',
            width: '100%',
            height: '100%',
            pointerEvents: 'none'
        });
        container.appendChild(scanlineCanvas);

        const sctx = scanlineCanvas.getContext('2d');
        const drawScanlines = () => {
            if (!this.isActive || !scanlineCanvas.parentNode) return;
            sctx.clearRect(0, 0, width, height);
            sctx.fillStyle = 'rgba(0, 255, 255, 0.1)';
            const offset = (performance.now() / 50) % 8;
            for (let y = offset; y < height; y += 4) {
                sctx.fillRect(0, y, width, 1);
            }
            requestAnimationFrame(drawScanlines);
        };
        drawScanlines();
    }

    _renderFallbackSurfaceCanvas(container, width, height, normalized) {
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');

        const col = new THREE.Color(0x28688a);
        if (this.planetData?.color) {
            if (this.planetData.color.isColor) col.copy(this.planetData.color);
            else if (this.planetData.color.h !== undefined) col.setHSL(this.planetData.color.h, this.planetData.color.s, this.planetData.color.l);
            else col.set(this.planetData.color);
        }
        const grad = ctx.createLinearGradient(0, 0, width, height);
        grad.addColorStop(0, '#071422');
        grad.addColorStop(0.55, `#${col.clone().multiplyScalar(0.55).getHexString()}`);
        grad.addColorStop(1, '#0d2638');
        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, width, height);

        const prng = ProcGen.createPRNG((normalized?.planetName || 'surface') + ':topo');
        ctx.strokeStyle = 'rgba(56, 232, 255, 0.42)';
        ctx.lineWidth = 1.1;
        for (let r = 0; r < 6; r++) {
            const cx = width * (0.25 + prng.nextDouble() * 0.5);
            const cy = height * (0.3 + prng.nextDouble() * 0.4);
            for (let ring = 1; ring <= 3; ring++) {
                ctx.beginPath();
                ctx.ellipse(cx, cy, ring * 26, ring * 12, prng.nextDouble() * 0.4, 0, Math.PI * 2);
                ctx.stroke();
            }
        }

        // Reticle
        ctx.strokeStyle = 'rgba(0, 255, 255, 0.78)';
        ctx.strokeRect(width * 0.36, height * 0.25, width * 0.28, height * 0.5);
        ctx.fillStyle = '#8ef5ff';
        ctx.font = '10px monospace';
        ctx.fillText(`TELEMETRY LOCK // ${normalized?.planetClass || 'SURFACE'}`, 10, 16);

        container.innerHTML = '';
        canvas.style.width = '100%';
        canvas.style.height = '100%';
        canvas.style.display = 'block';
        container.appendChild(canvas);
        this._attachScanlineOverlay(container, width, height);
    }

    _renderFallbackAvatarCanvas(container, width, height, normalized) {
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#061120';
        ctx.fillRect(0, 0, width, height);

        ctx.strokeStyle = 'rgba(56, 232, 255, 0.65)';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(width * 0.5, height * 0.38, width * 0.17, 0, Math.PI * 2);
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(width * 0.5, height * 0.88, width * 0.3, Math.PI * 1.12, Math.PI * 1.88);
        ctx.stroke();

        ctx.fillStyle = 'rgba(56, 232, 255, 0.18)';
        ctx.beginPath();
        ctx.arc(width * 0.5, height * 0.38, width * 0.16, 0, Math.PI * 2);
        ctx.fill();

        const initials = (normalized?.species || 'ID')
            .split(/\s+/)
            .map((w) => w[0] || '')
            .join('')
            .slice(0, 2)
            .toUpperCase();
        ctx.fillStyle = '#9cf4ff';
        ctx.font = 'bold 11px monospace';
        ctx.textAlign = 'center';
        ctx.fillText(initials, width * 0.5, height * 0.43);

        container.innerHTML = '';
        canvas.style.width = '100%';
        canvas.style.height = '100%';
        canvas.style.display = 'block';
        container.appendChild(canvas);
    }

    async generateSurfaceSnapshot(container, attempt = 0, panelData = null) {
        const width = 280;
        const height = 150;
        const normalized = panelData || this._getInfoPanelData();

        const surfaceScene = new THREE.Scene();
        surfaceScene.background = new THREE.Color(0x1a2b34);

        const camera = new THREE.PerspectiveCamera(35, width / height, 0.1, 1000);
        camera.position.set(0, 50, 100);
        camera.lookAt(0, 0, 0);

        const ambient = new THREE.AmbientLight(0xffffff, 0.5);
        surfaceScene.add(ambient);
        const dir = new THREE.DirectionalLight(0xffffff, 1.0);
        dir.position.set(50, 100, 50);
        surfaceScene.add(dir);

        let rt = null;
        try {
            if (!this.isActive) return;

            if (!this.planetData.seeds || !Array.isArray(this.planetData.seeds)) {
                if (this.planetData.meshConfig && this.planetData.meshConfig.seeds) {
                    this.planetData.seeds = this.planetData.meshConfig.seeds;
                } else {
                    const seed = this._stringToSeed(normalized.planetName || 'surface');
                    const n = Math.abs(seed % 100000) / 100000;
                    this.planetData.seeds = [n, (n * 1.5) % 1, (n * 2.5) % 1, (n * 3.5) % 1];
                }
            }

            const env = new PlanetSurfaceEnvironment({
                ...this.planetData,
                name: normalized.planetName,
                type: normalized.planetClass,
                biosphere: normalized.biosphere
            });

            const rendererHelper = new PlanetaryRenderer(surfaceScene);
            rendererHelper.render(env);

            const renderer = this.viewManager.renderer;
            if (!renderer) throw new Error("Renderer not available");

            rt = new THREE.WebGLRenderTarget(width, height);
            const currentRt = renderer.getRenderTarget();

            renderer.setRenderTarget(rt);
            renderer.render(surfaceScene, camera);
            renderer.setRenderTarget(currentRt);

            const buffer = new Uint8Array(width * height * 4);
            renderer.readRenderTargetPixels(rt, 0, 0, width, height, buffer);

            const canvas = document.createElement('canvas');
            canvas.width = width; canvas.height = height;
            const ctx = canvas.getContext('2d');
            const imgData = ctx.createImageData(width, height);

            for (let y = 0; y < height; y++) {
                const srcRow = (height - 1 - y) * width * 4;
                const dstRow = y * width * 4;
                imgData.data.set(buffer.subarray(srcRow, srcRow + width * 4), dstRow);
            }
            ctx.putImageData(imgData, 0, 0);

            container.innerHTML = '';
            const img = document.createElement('img');
            img.src = canvas.toDataURL();
            img.style.width = '100%';
            img.style.height = '100%';
            img.style.display = 'block';
            container.appendChild(img);

            this._attachScanlineOverlay(container, width, height);
        } catch (e) {
            Logger.warn(`PlanetaryOrbitScene: Surface snapshot fallback (Attempt ${attempt + 1})`, e);
            if (attempt < 1 && this.isActive) {
                setTimeout(() => this.generateSurfaceSnapshot(container, attempt + 1, normalized), 350);
            } else {
                this._renderFallbackSurfaceCanvas(container, width, height, normalized);
            }
        } finally {
            try { rt?.dispose?.(); } catch {}
            try { this._disposeSceneObjects(surfaceScene); } catch {}
        }
    }

    _stringToSeed(str) {
        let hash = 0;
        for (let i = 0; i < str.length; i++) {
            hash = ((hash << 5) - hash) + str.charCodeAt(i);
            hash |= 0;
        }
        return Math.abs(hash);
    }

    async generateAvatarSnapshot(container, panelData = null) {
        const width = 80;
        const height = 80;
        const normalized = panelData || this._getInfoPanelData();
        const scene = new THREE.Scene();
        scene.background = new THREE.Color(0x050510);

        const camera = new THREE.PerspectiveCamera(25, width / height, 0.1, 100);
        camera.position.set(0, 0.15, 0.8);
        camera.lookAt(0, 0.15, 0);

        const ambient = new THREE.AmbientLight(0xffffff, 0.7);
        scene.add(ambient);
        const spot = new THREE.DirectionalLight(0xffffff, 1.0);
        spot.position.set(1, 1, 2);
        scene.add(spot);

        let rt = null;
        try {
            if (!this.isActive) return;

            const speciesCore = this.speciesData || this.systemData?.speciesCore || {};
            const bodyPlan = resolveBodyPlan(speciesCore);
            const planName = bodyPlan.name.toUpperCase();
            const seed = normalized.planetName || 'avatar';
            const variant = planName === 'HUMANOID'
                ? makeHumanoidVariant(seed)
                : { face: makeFaceVariant(seed) };
            if (speciesCore.avatarSkins || speciesCore.color != null || speciesCore.id || speciesCore.scientificName || speciesCore.commonName || speciesCore.name) {
                const { id, ...skin } = speciesSkin(speciesCore);
                Object.assign(variant, skin);
            }
            if (planName !== 'HUMANOID' && !('skinTone' in variant)) {
                const prng = ProcGen.createPRNG(`${seed}-avatar-color`);
                variant.skinTone = new THREE.Color().setHSL(prng.nextDouble(), 0.6, 0.5).getHex();
            }
            const avatarMesh = await sharedAvatarCache.generate(bodyPlan, { seed, variant });

            // Center and scale to ensure it fits in the camera view
            const box = new THREE.Box3().setFromObject(avatarMesh);
            const size = box.getSize(new THREE.Vector3());

            const maxDim = Math.max(size.x, size.y, size.z);
            if (maxDim > 0) {
                const scale = 0.5 / maxDim;
                avatarMesh.scale.setScalar(scale);
                const newBox = new THREE.Box3().setFromObject(avatarMesh);
                avatarMesh.position.sub(newBox.getCenter(new THREE.Vector3()));
            }
            avatarMesh.position.y -= 0.1;

            scene.add(avatarMesh);

            const renderer = this.viewManager.renderer;
            if (!renderer) throw new Error("Renderer not available");

            rt = new THREE.WebGLRenderTarget(width, height);
            const currentRt = renderer.getRenderTarget();

            renderer.setRenderTarget(rt);
            renderer.render(scene, camera);
            renderer.setRenderTarget(currentRt);

            const buffer = new Uint8Array(width * height * 4);
            renderer.readRenderTargetPixels(rt, 0, 0, width, height, buffer);

            const canvas = document.createElement('canvas');
            canvas.width = width; canvas.height = height;
            const ctx = canvas.getContext('2d');
            const imgData = ctx.createImageData(width, height);

            for (let y = 0; y < height; y++) {
                const srcRow = (height - 1 - y) * width * 4;
                const dstRow = y * width * 4;
                imgData.data.set(buffer.subarray(srcRow, srcRow + width * 4), dstRow);
            }
            ctx.putImageData(imgData, 0, 0);

            container.innerHTML = '';
            const img = document.createElement('img');
            img.src = canvas.toDataURL();
            img.style.width = '100%'; img.style.height = '100%';
            container.appendChild(img);
        } catch (e) {
            Logger.warn("PlanetaryOrbitScene: Avatar snapshot fallback", e);
            this._renderFallbackAvatarCanvas(container, width, height, normalized);
        } finally {
            try { rt?.dispose?.(); } catch {}
            try { this._disposeSceneObjects(scene); } catch {}
        }
    }

    update(time, delta) {
        super.update(time, delta);
        const dt = delta * 0.001;

        if (this.starbox) {
            this.starbox.update(time * 0.001);
        }

        // Rotate Planet
        if (this.planetMesh) {
            this.planetMesh.rotation.y += 0.02 * dt;
        }

        // Rotate Atmosphere independently
        if (this.atmosphereMesh) {
            this.atmosphereMesh.rotation.y += 0.01 * dt;
        }

        // Orbit Moons
        if (this.moons) {
            this.moons.forEach(moon => {
                moon.angle += moon.speed * dt;
                moon.mesh.position.x = Math.cos(moon.angle) * moon.distance;
                moon.mesh.position.y = Math.sin(moon.angle) * moon.distance * Math.sin(moon.inclination);
                moon.mesh.position.z = Math.sin(moon.angle) * moon.distance * Math.cos(moon.inclination);
                moon.mesh.rotation.y += 0.1 * dt;
            });
        }

        // Move Asteroid
        if (this.asteroidObj) {
            this.asteroidObj.mesh.position.add(this.asteroidObj.velocity.clone().multiplyScalar(dt));
            this.asteroidObj.mesh.rotation.x += this.asteroidObj.rotation.x * dt;
            this.asteroidObj.mesh.rotation.y += this.asteroidObj.rotation.y * dt;
            this.asteroidObj.mesh.rotation.z += this.asteroidObj.rotation.z * dt;

            const prng = ProcGen.createPRNG(this.planetData.name || 'asteroid_loop');
            if (this.asteroidObj.mesh.position.x > 400) {
                this.asteroidObj.mesh.position.set(-400, -50 + (prng.nextDouble() * 100), 200);
                this.asteroidObj.velocity.set(15 + prng.nextDouble() * 5, (prng.nextDouble() - 0.5) * 5, 5);
            }
        }

        // Intro Sequence Transition Logic
        if (this.introActive) {
            this.introTime += dt;
            if (this._stagedRevealComplete && this.introTime > 15.0) {
                this.introActive = false;
            }
        }

        // Update dynamic UI panels
        if (this.updatablePanels && this.updatablePanels.length > 0 && this.planetMesh) {
            this.updatablePanels.forEach(poi => {
                const screenPos = this.getScreenPosition(poi.position3D, this.activeCamera);

                const camToPoi = poi.position3D.clone().sub(this.activeCamera.position);
                this.raycaster.set(this.activeCamera.position, camToPoi.normalize());

                const intersects = this.raycaster.intersectObject(this.planetMesh, true);

                if (intersects.length > 0 && intersects[0].distance < camToPoi.length()) {
                    poi.panel.style.display = 'none';
                } else {
                    poi.panel.style.display = 'block';
                    poi.panel.style.left = `${screenPos.x}px`;
                    poi.panel.style.top = `${screenPos.y}px`;
                }
            });
        }
    }

    getScreenPosition(position3D, camera) {
        const vector = position3D.clone().project(camera);
        const x = (vector.x + 1) / 2 * window.innerWidth;
        const y = -(vector.y - 1) / 2 * window.innerHeight;
        return { x, y };
    }

    getDockableStations() {
        const fromPlanet = Array.isArray(this.planetData?.stations) ? this.planetData.stations : [];
        const fromSystem = Array.isArray(this.systemData?.stations) ? this.systemData.stations : [];
        return fromPlanet.length > 0 ? fromPlanet : fromSystem;
    }

    async dockAtStation(stationId = null) {
        const stations = this.getDockableStations();
        const target = stationId
            ? stations.find(s => s.id === stationId || s.name === stationId)
            : stations[0];
        if (!target) return { ok: false, error: 'NO_DOCKABLE_STATION' };
        if (this.viewManager?.showShipyard && target.hasShipyard) {
            await this.viewManager.showShipyard({ station: target, system: this.systemData, planet: this.planetData });
        }
        return { ok: true, station: target };
    }

    onUnload() {
        super.onUnload();
        this.infoPanels.forEach(p => {
            if (p.parentNode) p.parentNode.removeChild(p);
        });
        this.infoPanels = [];
        this.updatablePanels = [];
    }
}
