import * as THREE from 'three';
import { LoreData } from '/src/t13ne/procgen/lore/LoreData.js';
import ProcGen from '/src/t13ne/procgen/ProcGen.js';
import Logger from '/src/t13ne/core/Logger.js';
import { Scene } from '/src/t13ne/core/Scene.js';
import { SceneTools } from '/src/t13ne/core/SceneTools.js';

export class GalaxyMapScene extends Scene {
  constructor(viewManager, sceneData) {
    super(viewManager, sceneData);

    this.galaxy = sceneData.galaxy || this.gameEngine.galaxy;
    this.startLocation = sceneData.startLocation || null;
    this.attractMode = sceneData.attractMode || false;

    this.raycaster = new THREE.Raycaster();
    this.mouseVector = new THREE.Vector2();
    this.selectedStar = null;
    this.starPoints = null; // Will hold the THREE.Points for stars
    this.flyToAnimationFrameId = null;
    this.onStarSelected = null;
    this.spriteTextures = {};
    this.currentSystemMessage = null; // To track the currently open system lore message
    this.isCinematic = false;
    this.galaxyGroup = new THREE.Group();
    this.coreHaloMesh = null;
    this.coreBulgeSprite = null;
    this.nebulaPoints = null;
    this.h2Points = null;
    this.dustPoints = null;
    this.lastCameraHandoff = null;

    this.onMouseClick = this.onMouseClick.bind(this);
    this.onMouseMove = this.onMouseMove.bind(this);
  }

  async _prepare(onProgress) {
    const funcName = 'GalaxyMapScene.prepare';
    Logger.start(funcName);
    onProgress({ status: 'Setting up camera and controls...', percent: 0.1 });

    this.setupThreeJS();
    onProgress({ status: 'Creating textures...', percent: 0.3 });
    this.createSpriteTextures();
    onProgress({ status: 'Generating galaxy visuals...', percent: 0.5 });
    this.generateAndRenderGalaxy();
    onProgress({ status: 'Ready.', percent: 1.0 });

    Logger.end(funcName);
  }

  setupThreeJS() {
    const funcName = 'GalaxyMapScene.setupThreeJS';
    Logger.start(funcName);
    this.scene.background = new THREE.Color(0x000000);
    this.scene.add(this.galaxyGroup);

    // Use the default camera from the base Scene class (60deg FOV matches cinematicCamera & LocalSpaceScene)
    this.activeCamera.fov = 60;
    this.activeCamera.far = 5000000; // Increased far plane to see distant stars
    this.activeCamera.up.set(0, 0, 1); // Set Z-axis as up so the camera orbits around the galaxy plane (XY)
    const defaultPos = new THREE.Vector3(0, -2650, 1600);
    this.activeCamera.position.copy(defaultPos);
    this.activeCamera.lookAt(0, 0, 0);
    this.activeCamera.updateProjectionMatrix();

    // Create a separate cinematic camera for transitions
    this.cinematicCamera = new THREE.PerspectiveCamera(60, window.innerWidth / window.innerHeight, 0.1, 5000000);
    this.addCamera('cinematic', this.cinematicCamera);

    const controlSettings = LoreData.controls.schemes.galaxy.settings;
    // Use TrackballControls for true free rotation (prevents gimbal lock at poles)
    this.setupControls('trackball', {
      rotateSpeed: 2.0,
      zoomSpeed: 1.2,
      panSpeed: 0.8,
      noZoom: false,
      noPan: true, // Keep center locked
      staticMoving: false,
      dynamicDampingFactor: 0.1,
      enabled: !this.attractMode
    });

    // Handle transition from system view (Zoom Out)
    if (this.startLocation) {
      const center = new THREE.Vector3(0, 0, 0);
      const sysPos = new THREE.Vector3(this.startLocation.x, this.startLocation.y, this.startLocation.z);
      const direction = sysPos.clone().sub(center).normalize();
      if (direction.lengthSq() === 0) direction.set(0, 0, 1);
      // Start close to the star we just left
      const viewDistance = 100;
      const startPos = sysPos.clone().add(direction.multiplyScalar(viewDistance));

      this.activeCamera.position.copy(startPos);
      this.activeCamera.lookAt(0, 0, 0);

      // Animate back to default galaxy view
      this.transitionFromSystem(defaultPos);
    }

    window.addEventListener('resize', () => this.onWindowResize());
    Logger.end(funcName);
  }

  createSpriteTextures() {
    const funcName = 'GalaxyMapView.createSpriteTextures';
    Logger.start(funcName);

    // Use shared tools for textures
    this.spriteTextures.glow = SceneTools.createGlowTexture();
    this.spriteTextures.nebulaWisp = SceneTools.createNebulaWispTexture('galaxy-nebula', 256);
    this.spriteTextures.dustRift = SceneTools.createDustRiftTexture('galaxy-dust', 256);

    Logger.end(funcName);
  }

  _disposeGalaxyLayers() {
    for (const key of ['starPoints', 'coreHaloMesh', 'coreBulgeSprite', 'nebulaPoints', 'h2Points', 'dustPoints']) {
      const obj = this[key];
      if (obj) {
        this.galaxyGroup.remove(obj);
        obj.geometry?.dispose?.();
        obj.material?.dispose?.();
        this[key] = null;
      }
    }
  }

  async generateAndRenderGalaxy() {
    const funcName = 'GalaxyMapScene.generateAndRenderGalaxy';
    Logger.start(funcName);

    if (!this.galaxy) {
      Logger.error("GalaxyMapScene: Galaxy data is missing.");
      return;
    }

    const rawStars = this.galaxy.stars || [];
    Logger.message(`GalaxyMapScene: Rendering ${rawStars.length} stars from Galaxy object.`);

    const stars = rawStars.filter((star, index) => {
      if (!star || star.color === undefined || !Number.isFinite(star.x) || !Number.isFinite(star.y) || !Number.isFinite(star.z)) {
        Logger.message(`ERROR: CRITICAL: Corrupted or NaN star data detected at index ${index}. Data: ${JSON.stringify(star)}`);
        return false;
      }
      return true;
    });
    Logger.message(`GalaxyMapView: Rendering ${stars.length} valid stars.`);

    this._disposeGalaxyLayers();

    // Measure actual starfield extent so gas clouds, dust lanes & core halo hug the real galaxy
    let maxStarR = 0;
    for (let i = 0; i < stars.length; i++) {
      const s = stars[i];
      const r = Math.hypot(s.x, s.y, s.z);
      if (r > maxStarR) maxStarR = r;
    }
    const actualGalaxyRadius = Math.max(500, maxStarR || 2000);
    const screenScale = (typeof window !== 'undefined' && window.innerHeight ? window.innerHeight : 800) * 0.5;
    const shaderIdx = this.viewManager?.renderStyleManager?.getPreset?.()?.shaderIndex ?? 0;

    // --- Draw Call 1: Batched Stars with Sub-linear Scaling (prevents blob swell on approach) ---
    const starCount = stars.length;
    const starPositions = new Float32Array(starCount * 3);
    const starColors = new Float32Array(starCount * 3);
    const starSizes = new Float32Array(starCount);
    const starLums = new Float32Array(starCount);
    const starAlphas = new Float32Array(starCount);
    const starPrng = ProcGen.create32PRNG(this.galaxy?.seed || 'galaxy-stars');
    const tmpCol = new THREE.Color();

    for (let i = 0; i < starCount; i++) {
      const s = stars[i];
      starPositions[i * 3] = s.x;
      starPositions[i * 3 + 1] = s.y;
      starPositions[i * 3 + 2] = s.z;
      tmpCol.set(s.color);
      starColors[i * 3] = tmpCol.r;
      starColors[i * 3 + 1] = tmpCol.g;
      starColors[i * 3 + 2] = tmpCol.b;

      const rXY = Math.hypot(s.x, s.y);
      const rNorm = rXY / actualGalaxyRadius;
      const mag = Math.pow(starPrng.nextDouble(), 3.2);
      starSizes[i] = s.isYoung ? (2.1 + mag * 2.6) : (1.5 + mag * 2.1);
      starAlphas[i] = rNorm < 0.25
        ? (0.26 + mag * 0.34)
        : Math.min(0.96, (0.45 + mag * 0.48) * (s.isYoung ? 1.15 : 1.0));
      starLums[i] = 0.25 + mag * 0.75;
    }

    const starGeometry = new THREE.BufferGeometry();
    starGeometry.setAttribute('position', new THREE.BufferAttribute(starPositions, 3));
    starGeometry.setAttribute('color', new THREE.BufferAttribute(starColors, 3));
    starGeometry.setAttribute('aSize', new THREE.BufferAttribute(starSizes, 1));
    starGeometry.setAttribute('aLum', new THREE.BufferAttribute(starLums, 1));
    starGeometry.setAttribute('aAlpha', new THREE.BufferAttribute(starAlphas, 1));

    const starMaterial = new THREE.ShaderMaterial({
      uniforms: {
        uScale: { value: screenScale },
        uRefDist: { value: 3000.0 },
        uTargetPos: { value: new THREE.Vector3() },
        uHasTarget: { value: 0.0 }
      },
      vertexShader: `
        attribute float aSize;
        attribute float aLum;
        attribute float aAlpha;
        attribute vec3 color;
        uniform float uScale;
        uniform float uRefDist;
        uniform vec3 uTargetPos;
        uniform float uHasTarget;
        varying vec3 vColor;
        varying float vLum;
        varying float vAlpha;
        varying float vIsTarget;
        void main() {
          vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
          if (mvPosition.z > -0.1) {
            gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
            gl_PointSize = 0.0;
            vAlpha = 0.0;
            vIsTarget = 0.0;
            return;
          }
          float dist = -mvPosition.z;
          bool isTarget = uHasTarget > 0.5 && distance(position, uTargetPos) < 0.5;
          float distFactor = pow(uRefDist / max(dist, 15.0), 0.22);
          float nearFade = isTarget ? 1.0 : smoothstep(3.0, 22.0, dist);

          vColor = color;
          vLum = aLum;
          vAlpha = aAlpha * nearFade;
          vIsTarget = isTarget ? 1.0 : 0.0;

          float screenAdj = clamp(uScale / 400.0, 0.75, 1.35);
          float sizePx = isTarget
            ? clamp(4.2 * pow(uRefDist / max(dist, 15.0), 0.30) * screenAdj, 4.2, 14.0)
            : clamp(aSize * distFactor * screenAdj, 1.5, 5.2);
          gl_PointSize = sizePx;
          gl_Position = projectionMatrix * mvPosition;
        }
      `,
      fragmentShader: `
        varying vec3 vColor;
        varying float vLum;
        varying float vAlpha;
        varying float vIsTarget;
        void main() {
          if (vAlpha <= 0.002) discard;
          vec2 p = gl_PointCoord - vec2(0.5);
          float d = length(p) * 2.0;
          if (d > 1.0) discard;

          float core = exp(-d * d * 22.0);
          float halo = exp(-d * 4.8) * (0.22 + 0.24 * vLum);
          float spike = 0.0;
          if (vIsTarget > 0.5) {
            spike = (exp(-abs(p.x) * 34.0) * exp(-abs(p.y) * 5.0)
                   + exp(-abs(p.y) * 34.0) * exp(-abs(p.x) * 5.0)) * 0.35;
          }
          vec3 col = mix(vColor, vec3(1.0), core * 0.58);
          float alpha = clamp((core * 0.96 + halo + spike) * vAlpha, 0.0, 0.98);
          if (alpha < 0.004) discard;
          gl_FragColor = vec4(col, alpha);
        }
      `,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      transparent: true
    });

    this.starPoints = new THREE.Points(starGeometry, starMaterial);
    this.starPoints.userData.stars = stars; // Keep raycasting target array
    this.starPoints.renderOrder = 2;
    this.galaxyGroup.add(this.starPoints);

    // --- Draw Call 2: Smooth Exponential Galactic Core Bulge & Radial Halo ---
    const coreSize = actualGalaxyRadius * 2.3;
    const coreGeom = new THREE.PlaneGeometry(coreSize, coreSize);
    const coreMat = new THREE.ShaderMaterial({
      uniforms: {
        u_shaderMode: { value: shaderIdx },
        uCoreAlpha: { value: 1.0 }
      },
      vertexShader: `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        uniform float u_shaderMode;
        uniform float uCoreAlpha;
        varying vec2 vUv;
        void main() {
          float d = length(vUv - vec2(0.5)) * 2.0;
          if (d > 1.0) discard;
          float inner = exp(-d * d * 30.0) * 0.58;
          float mid = exp(-d * 4.8) * 0.26;
          float outer = exp(-d * 2.1) * 0.14;
          float edgeMask = smoothstep(1.0, 0.52, d);
          vec3 outerCol = abs(u_shaderMode - 1.0) < 0.5
            ? vec3(0.28, 0.46, 0.96)
            : vec3(0.18, 0.36, 0.72);
          vec3 midCol = abs(u_shaderMode - 1.0) < 0.5
            ? vec3(0.88, 0.55, 0.68)
            : vec3(0.92, 0.65, 0.40);
          vec3 col = (vec3(1.0, 0.92, 0.75) * inner + midCol * mid + outerCol * outer) * edgeMask * uCoreAlpha;
          float a = clamp((inner + mid + outer) * edgeMask * uCoreAlpha, 0.0, 0.88);
          if (a < 0.003) discard;
          gl_FragColor = vec4(col, a);
        }
      `,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      transparent: true,
      side: THREE.DoubleSide
    });
    this.coreHaloMesh = new THREE.Mesh(coreGeom, coreMat);
    this.coreHaloMesh.renderOrder = 0;
    this.galaxyGroup.add(this.coreHaloMesh);

    this.coreBulgeSprite = new THREE.Sprite(new THREE.SpriteMaterial({
      map: this.spriteTextures.glow,
      color: 0xffdeb0,
      transparent: true,
      opacity: 0.42,
      blending: THREE.AdditiveBlending,
      depthWrite: false
    }));
    this.coreBulgeSprite.scale.set(actualGalaxyRadius * 0.52, actualGalaxyRadius * 0.52, 1);
    this.coreBulgeSprite.renderOrder = 0;
    this.galaxyGroup.add(this.coreBulgeSprite);

    // --- Draw Calls 3, 4 & 5: Batched Wispy Nebulae, H-II Starburst Knots & Dark Dust Rifts ---
    this.generateNebulaeAndDust(stars, actualGalaxyRadius, screenScale, shaderIdx);

    this.scene.add(new THREE.AmbientLight(0xffffff, 0.4));
    Logger.end(funcName);
  }

  generateNebulaeAndDust(stars = [], actualGalaxyRadius = 2000, screenScale = 400, shaderIdx = 0) {
    const genParams = this.gameEngine?.galaxyGenerator?.params || {};
    const prng = ProcGen.create32PRNG(genParams.seed || this.galaxy?.seed || 'galaxy-visuals');
    const discStars = stars.filter((s) => {
      const r = Math.hypot(s.x, s.y);
      return r > actualGalaxyRadius * 0.08 && Math.abs(s.z) < actualGalaxyRadius * 0.06;
    });
    const armPool = discStars.length > 0 ? discStars : stars;
    if (armPool.length === 0) return;

    const youngRaw = discStars.filter((s) => s.isYoung);
    const youngPool = youngRaw.length >= 60 ? youngRaw : armPool;
    const tmpCol = new THREE.Color();

    const makeRotatedSplatMaterial = ({ map, blending, defaultAlphaScale, maxPointSize, nearFadeStart, nearFadeEnd }) => new THREE.ShaderMaterial({
      uniforms: {
        map: { value: map },
        uScale: { value: screenScale },
        u_shaderMode: { value: shaderIdx },
        uAlphaScale: { value: defaultAlphaScale },
        uMaxPointSize: { value: maxPointSize },
        uNearFadeStart: { value: nearFadeStart },
        uNearFadeEnd: { value: nearFadeEnd }
      },
      vertexShader: `
        attribute vec3 color;
        attribute float aSize;
        attribute float aRotation;
        attribute float aAlpha;
        uniform float uScale;
        uniform float uMaxPointSize;
        uniform float uNearFadeStart;
        uniform float uNearFadeEnd;
        varying vec3 vColor;
        varying float vAlpha;
        varying float vRot;
        void main() {
          vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
          if (mvPosition.z > -0.1) {
            gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
            gl_PointSize = 0.0;
            vAlpha = 0.0;
            return;
          }
          float dist = -mvPosition.z;
          float nearFade = smoothstep(uNearFadeStart, uNearFadeEnd, dist);
          vColor = color;
          vRot = aRotation;
          vAlpha = aAlpha * nearFade;
          gl_PointSize = clamp(aSize * (uScale / max(dist, 120.0)) * (0.4 + 0.6 * nearFade), 2.5, uMaxPointSize);
          gl_Position = projectionMatrix * mvPosition;
        }
      `,
      fragmentShader: `
        uniform sampler2D map;
        uniform float u_shaderMode;
        uniform float uAlphaScale;
        varying vec3 vColor;
        varying float vAlpha;
        varying float vRot;
        void main() {
          if (vAlpha <= 0.002) discard;
          vec2 uv = gl_PointCoord - vec2(0.5);
          float c = cos(vRot);
          float s = sin(vRot);
          vec2 rotUv = vec2(uv.x * c - uv.y * s, uv.x * s + uv.y * c) + vec2(0.5);
          if (rotUv.x < 0.0 || rotUv.x > 1.0 || rotUv.y < 0.0 || rotUv.y > 1.0) discard;
          vec4 texColor = texture2D(map, rotUv);
          float density = texColor.a * vAlpha * uAlphaScale;
          if (density < 0.003) discard;
          vec3 col = abs(u_shaderMode - 1.0) < 0.5 ? mix(vColor, vec3(0.35, 0.82, 1.0), 0.16) : vColor;
          gl_FragColor = vec4(col, clamp(density, 0.0, 0.85));
        }
      `,
      transparent: true,
      blending,
      depthWrite: false
    });

    const buildSplatPoints = ({ count, pool, pickSample, map, blending, defaultAlphaScale, maxPointSize, nearFadeStart, nearFadeEnd, renderOrder }) => {
      const pos = new Float32Array(count * 3);
      const col = new Float32Array(count * 3);
      const size = new Float32Array(count);
      const rot = new Float32Array(count);
      const alpha = new Float32Array(count);
      let written = 0;

      for (let i = 0; i < count * 2 && written < count; i++) {
        const star = pool[Math.floor(prng.nextDouble() * pool.length)];
        const sample = pickSample(star);
        if (!sample) continue;
        tmpCol.set(sample.colorHex);
        pos[written * 3] = sample.x;
        pos[written * 3 + 1] = sample.y;
        pos[written * 3 + 2] = sample.z;
        col[written * 3] = tmpCol.r;
        col[written * 3 + 1] = tmpCol.g;
        col[written * 3 + 2] = tmpCol.b;
        size[written] = sample.size;
        rot[written] = sample.rot;
        alpha[written] = sample.alpha;
        written++;
      }

      const geom = new THREE.BufferGeometry();
      geom.setAttribute('position', new THREE.BufferAttribute(pos.subarray(0, written * 3), 3));
      geom.setAttribute('color', new THREE.BufferAttribute(col.subarray(0, written * 3), 3));
      geom.setAttribute('aSize', new THREE.BufferAttribute(size.subarray(0, written), 1));
      geom.setAttribute('aRotation', new THREE.BufferAttribute(rot.subarray(0, written), 1));
      geom.setAttribute('aAlpha', new THREE.BufferAttribute(alpha.subarray(0, written), 1));

      const pts = new THREE.Points(geom, makeRotatedSplatMaterial({
        map,
        blending,
        defaultAlphaScale,
        maxPointSize,
        nearFadeStart,
        nearFadeEnd
      }));
      pts.renderOrder = renderOrder;
      this.galaxyGroup.add(pts);
      return pts;
    };

    const WARM_ARM_COLORS = [0xc48f58, 0xb07446];
    const OUTER_ARM_COLORS = [0x2c62b8, 0x427cd6, 0x5a4ea8, 0x2f85b8];
    const H2_COLORS = [0xd4527e, 0xe36c96, 0x44b8cc, 0xb05ad0];
    const DUST_COLORS = [0x060407, 0x110908, 0x0a0710];
    const jitter = () => (prng.nextDouble() - 0.5) * 2.0 * actualGalaxyRadius * 0.025;

    // --- Draw Call 3: Diffuse Spiral Arm Gas Splats ---
    this.nebulaPoints = buildSplatPoints({
      count: 540,
      pool: armPool,
      map: this.spriteTextures.nebulaWisp,
      blending: THREE.AdditiveBlending,
      defaultAlphaScale: 0.95,
      maxPointSize: 130.0,
      nearFadeStart: 90.0,
      nearFadeEnd: 420.0,
      renderOrder: 1,
      pickSample: (star) => {
        const rNorm = Math.hypot(star.x, star.y) / actualGalaxyRadius;
        const palette = rNorm < 0.30 ? WARM_ARM_COLORS : OUTER_ARM_COLORS;
        const angle = Math.atan2(star.y, star.x) + Math.PI * 0.5;
        return {
          x: star.x + jitter(),
          y: star.y + jitter(),
          z: star.z * 0.35,
          colorHex: palette[Math.floor(prng.nextDouble() * palette.length)],
          size: actualGalaxyRadius * (0.042 + prng.nextDouble() * 0.060),
          rot: angle + (prng.nextDouble() - 0.5) * 0.6,
          alpha: 0.16 + prng.nextDouble() * 0.18
        };
      }
    });

    // --- Draw Call 4: Compact H-II Starburst Knots along young arms ---
    this.h2Points = buildSplatPoints({
      count: 240,
      pool: youngPool,
      map: this.spriteTextures.nebulaWisp,
      blending: THREE.AdditiveBlending,
      defaultAlphaScale: 0.95,
      maxPointSize: 58.0,
      nearFadeStart: 80.0,
      nearFadeEnd: 360.0,
      renderOrder: 1,
      pickSample: (star) => ({
        x: star.x + jitter() * 0.4,
        y: star.y + jitter() * 0.4,
        z: star.z * 0.3,
        colorHex: H2_COLORS[Math.floor(prng.nextDouble() * H2_COLORS.length)],
        size: actualGalaxyRadius * (0.020 + prng.nextDouble() * 0.028),
        rot: Math.atan2(star.y, star.x) + (prng.nextDouble() - 0.5) * 0.8,
        alpha: 0.28 + prng.nextDouble() * 0.22
      })
    });

    // --- Draw Call 5: Backlit Dark Dust Rifts along inner/trailing edges of arms ---
    this.dustPoints = buildSplatPoints({
      count: 900,
      pool: armPool,
      map: this.spriteTextures.dustRift,
      blending: THREE.NormalBlending,
      defaultAlphaScale: 0.92,
      maxPointSize: 78.0,
      nearFadeStart: 100.0,
      nearFadeEnd: 420.0,
      renderOrder: 3,
      pickSample: (star) => {
        const r = Math.hypot(star.x, star.y);
        const rNorm = r / actualGalaxyRadius;
        if (rNorm < 0.08 || rNorm > 0.88) return null;
        const innerR = r * 0.93;
        const theta = Math.atan2(star.y, star.x) - 0.08 + (prng.nextDouble() - 0.5) * 0.14;
        return {
          x: Math.cos(theta) * innerR,
          y: Math.sin(theta) * innerR,
          z: star.z * 0.18,
          colorHex: DUST_COLORS[Math.floor(prng.nextDouble() * DUST_COLORS.length)],
          size: actualGalaxyRadius * (0.032 + prng.nextDouble() * 0.044),
          rot: theta + Math.PI * 0.5 + (prng.nextDouble() - 0.5) * 0.35,
          alpha: 0.34 + prng.nextDouble() * 0.28
        };
      }
    });
  }


  setupInteractions() {
    const funcName = 'GalaxyMapView.setupInteractions';
    // Moved to onLoad
  }

  onLoad() {
    super.onLoad();
    this.viewManager?.renderStyleManager?.applyToScene?.(this.scene);
    this.renderer?.domElement?.addEventListener('click', this.onMouseClick);
    this.renderer?.domElement?.addEventListener('mousemove', this.onMouseMove);
  }

  onUnload() {
    super.onUnload();
    this.renderer?.domElement?.removeEventListener('click', this.onMouseClick);
    this.renderer?.domElement?.removeEventListener('mousemove', this.onMouseMove);
  }

  transitionFromSystem(targetPos) {
    const duration = 2000;
    const startTime = performance.now();
    const startPos = this.activeCamera.position.clone();
    const controls = this.cameraControls.get('default');

    if (controls) controls.enabled = false;

    const animateZoomOut = () => {
      const now = performance.now();
      const progress = Math.min((now - startTime) / duration, 1);
      const ease = 1 - Math.pow(1 - progress, 3); // Cubic ease-out

      this.activeCamera.position.lerpVectors(startPos, targetPos, ease);
      if (controls) this.activeCamera.lookAt(controls.target);

      if (progress < 1) {
        requestAnimationFrame(animateZoomOut);
      } else {
        if (controls) controls.enabled = true;
      }
    };
    requestAnimationFrame(animateZoomOut);
  }

  async onMouseClick(event) {
    const funcName = 'GalaxyMapView.onMouseClick';
    Logger.start(funcName);

    const mouse = SceneTools.getMouseVector(event, this.renderer.domElement);

    let closestStar = null;
    let minDistance = Infinity;
    const starPosition = new THREE.Vector3();
    const matrix = new THREE.Matrix4();

    // Use Raycaster against Points
    this.raycaster.setFromCamera(mouse, this.activeCamera);
    this.raycaster.params.Points.threshold = 5; // Adjust threshold for point selection
    const intersects = this.raycaster.intersectObject(this.starPoints);

    if (intersects.length > 0) {
      // Get the closest intersection
      const index = intersects[0].index;
      closestStar = this.starPoints.userData.stars[index];

      // Start Zoom Animation immediately
      const zoomPromise = this.focusOnSystem(closestStar);

      // --- UI Feedback: Start Loading ---
      document.body.style.cursor = 'wait';
      const loadingOverlay = document.createElement('div');
      loadingOverlay.style.position = 'absolute';
      loadingOverlay.style.top = '50%';
      loadingOverlay.style.left = '50%';
      loadingOverlay.style.transform = 'translate(-50%, -50%)';
      loadingOverlay.style.padding = '20px';
      loadingOverlay.style.background = 'rgba(0, 0, 0, 0.8)';
      loadingOverlay.style.color = '#fff';
      loadingOverlay.style.borderRadius = '8px';
      loadingOverlay.style.zIndex = '10000';
      loadingOverlay.style.fontFamily = 'monospace';
      loadingOverlay.innerText = 'Generating System...';
      document.body.appendChild(loadingOverlay);

      // Yield to the browser to allow the UI to render the loading message
      await new Promise(resolve => requestAnimationFrame(() => setTimeout(resolve, 0)));

      try {
        const systemDetails = await this.gameEngine.galaxyGenerator.getSystemDetails(closestStar);

        // Safety check: Ensure the generator exists
        let systemGen = this.gameEngine.loreMaster.stellarSystemGenerator;

        if (!systemGen) {
          Logger.message("GalaxyMapScene: StellarSystemGenerator missing on LoreMaster.");
          // It should be there if LoreMaster initialized, but if not, we can't easily recover without NameGenerator
        }

        let planets = [];

        if (systemGen && typeof systemGen.generatePlanets === 'function') {
          planets = await systemGen.generatePlanets(systemDetails);
        } else {
          Logger.message("WARNING: StellarSystemGenerator not found on GameEngine. Skipping planet generation.");
        }

        Logger.message(`GalaxyMapView: Lore and planets generated for star: ${systemDetails.name}`);

        this.selectedStar = { star: closestStar, systemDetails, planets };

        // Wait for the zoom animation to finish before switching scenes
        await zoomPromise;

        // Transition to the SolarSystemScene
        this.viewManager.showSolarSystem(this.selectedStar);

      } catch (error) {
        Logger.message("ERROR: Failed to generate system details or planets.", error);
        console.error(error);
        alert(`System Generation Failed: ${error.message}`);
      } finally {
        // --- UI Feedback: Cleanup ---
        document.body.style.cursor = 'default';
        if (loadingOverlay.parentNode) loadingOverlay.parentNode.removeChild(loadingOverlay);
      }
    }
    Logger.end(funcName);
  }

  onMouseMove(event) {
    const mouse = SceneTools.getMouseVector(event, this.renderer.domElement);
    this.raycaster.setFromCamera(mouse, this.activeCamera);
    // Hover effect with InstancedMesh is more complex and can be added later.
  }

  onWindowResize() {
    const funcName = 'GalaxyMapView.onWindowResize';
    Logger.start(funcName);
    const width = window.innerWidth;
    const height = window.innerHeight;

    this.activeCamera.aspect = width / height;
    this.activeCamera.updateProjectionMatrix();
    if (this.viewManager?.resizeRenderer) {
      this.viewManager.resizeRenderer(width, height);
    } else {
      this.renderer.setSize(width, height);
    }
    const controls = this.cameraControls.get('default');
    if (controls) controls.handleResize();
    const screenScale = height * 0.5;
    for (const obj of [this.starPoints, this.nebulaPoints, this.h2Points, this.dustPoints]) {
      if (obj?.material?.uniforms?.uScale) {
        obj.material.uniforms.uScale.value = screenScale;
      }
    }
    Logger.end(funcName);
  }

  /**
   * Moves and rotates the camera smoothly to focus on a target star system, recording the
   * exit heading so LocalSpaceScene enters along the exact same direction.
   * @param {object} system - The star object to focus on.
   */
  focusOnSystem(system) {
    const funcName = 'GalaxyMapView.focusOnSystem';
    Logger.start(funcName);
    return new Promise((resolve) => {
      const controls = this.cameraControls.get('default');
      if (!system || !controls) {
        resolve(null);
        return;
      }

      if (this.flyToAnimationFrameId) {
        cancelAnimationFrame(this.flyToAnimationFrameId);
      }

      // 1. Stop Galaxy Rotation immediately so target & skybox heading stay locked
      this.attractMode = false;
      this.galaxyGroup.updateMatrixWorld();

      this.isCinematic = true;
      this.cinematicCamera.position.copy(this.activeCamera.position);
      this.cinematicCamera.quaternion.copy(this.activeCamera.quaternion);
      this.cinematicCamera.up.set(0, 0, 1);
      this.setActiveCamera('cinematic');

      const localPos = new THREE.Vector3(system.x, system.y, system.z);
      if (this.starPoints?.material?.uniforms?.uTargetPos && this.starPoints?.material?.uniforms?.uHasTarget) {
        this.starPoints.material.uniforms.uTargetPos.value.copy(localPos);
        this.starPoints.material.uniforms.uHasTarget.value = 1.0;
      }
      const sysWorldPos = localPos.clone().applyMatrix4(this.galaxyGroup.matrixWorld);
      const startPosition = this.cinematicCamera.position.clone();

      const flightVector = new THREE.Vector3().subVectors(sysWorldPos, startPosition);
      const direction = flightVector.lengthSq() > 0.0001
        ? flightVector.clone().normalize()
        : new THREE.Vector3(0, 1, 0);

      const stopDistance = 45;
      const endPosition = sysWorldPos.clone().sub(direction.clone().multiplyScalar(stopDistance));

      const startQuaternion = this.cinematicCamera.quaternion.clone();
      this.cinematicCamera.position.copy(endPosition);
      this.cinematicCamera.lookAt(sysWorldPos);
      const endQuaternion = this.cinematicCamera.quaternion.clone();
      this.cinematicCamera.position.copy(startPosition);
      this.cinematicCamera.quaternion.copy(startQuaternion);

      const invGalQuat = this.galaxyGroup.quaternion.clone().invert();
      const localApproachDir = direction.clone().applyQuaternion(invGalQuat).normalize();
      const handoff = {
        approachDirGalactic: { x: localApproachDir.x, y: localApproachDir.y, z: localApproachDir.z },
        starPositionGalactic: { x: system.x, y: system.y, z: system.z },
        starColor: system.color || 0xffffaa,
        fov: this.cinematicCamera.fov
      };
      this.lastCameraHandoff = handoff;

      const duration = 3600;
      const startTime = performance.now();

      controls.enabled = false;
      this.shouldUpdateControls = false;

      const animateFlyTo = () => {
        const now = performance.now();
        const progress = Math.min((now - startTime) / duration, 1);
        const ease = progress < 0.5
          ? 4 * progress * progress * progress
          : 1 - Math.pow(-2 * progress + 2, 3) / 2;

        this.cinematicCamera.position.lerpVectors(startPosition, endPosition, ease);
        this.cinematicCamera.quaternion.slerpQuaternions(startQuaternion, endQuaternion, ease);

        if (progress < 1) {
          this.flyToAnimationFrameId = requestAnimationFrame(animateFlyTo);
        } else {
          this.flyToAnimationFrameId = null;
          this.shouldUpdateControls = true;
          if (controls) controls.enabled = true;
          resolve(handoff);
        }
      };

      this.flyToAnimationFrameId = requestAnimationFrame(animateFlyTo);
    });
  }

  updateParams(params) {
    const funcName = 'GalaxyMapView.updateParams';
    Logger.start(funcName);
    this.gameEngine.galaxyGenerator.updateParams(params);
    this.scene.children = this.scene.children.filter(child => !(child.userData && child.userData.star));
    this.generateAndRenderGalaxy();
    Logger.end(funcName);
  }

  update(time, delta) {
    super.update(time, delta); // Call base class update if it has any logic

    if (this.attractMode && this.galaxyGroup) {
      this.galaxyGroup.rotation.z += 0.0005;
    }

    if (this.activeCamera && (this.coreBulgeSprite || this.coreHaloMesh)) {
      const camDist = this.activeCamera.position.length();
      const coreFade = THREE.MathUtils.clamp((camDist - 80) / 300, 0.25, 1.0);
      if (this.coreBulgeSprite?.material) {
        this.coreBulgeSprite.material.opacity = 0.42 * coreFade;
      }
      if (this.coreHaloMesh?.material?.uniforms?.uCoreAlpha) {
        this.coreHaloMesh.material.uniforms.uCoreAlpha.value = coreFade;
      }
    }
  }

  dispose() {
    this._disposeGalaxyLayers();
    super.dispose(); // Call the base class dispose method

    if (this.flyToAnimationFrameId) {
      cancelAnimationFrame(this.flyToAnimationFrameId);
    }

    Logger.message("GalaxyMapScene specific resources disposed.");
  }
}
