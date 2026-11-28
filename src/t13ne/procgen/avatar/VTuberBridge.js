import * as THREE from 'three';

function clamp(v, lo, hi) {
    return Math.max(lo, Math.min(hi, Number.isFinite(v) ? v : 0));
}

/**
 * Extracts speech visemes (`viseme_aa`, `viseme_ee`, `viseme_oh`, `viseme_oo`, `jawOpen`),
 * subtle conversational head bob/lean, and procedural blink cadence from FFT frequency bins.
 * Zero DOM dependencies — runs identically in Node tests and browsers.
 */
export function extractAudioPuppetFrame(freqBins, {
    timeSec = 0,
    sampleRate = 48000,
    fftSize = 512
} = {}) {
    const len = freqBins?.length || 0;
    const nyquist = sampleRate / 2;
    const binHz = len > 0 ? nyquist / len : nyquist / (fftSize / 2);

    let lowSum = 0, lowCount = 0;   // 250 - 750 Hz (fundamental + F1 -> aa/oh/oo)
    let midSum = 0, midCount = 0;   // 750 - 2400 Hz (F2 -> ee/aa)
    let highSum = 0, highCount = 0; // 2400 - 4500 Hz (fricatives/clarity)

    for (let i = 0; i < len; i++) {
        const hz = i * binHz;
        const val = freqBins[i] / 255;
        if (hz >= 200 && hz < 750) { lowSum += val; lowCount++; }
        else if (hz >= 750 && hz < 2400) { midSum += val; midCount++; }
        else if (hz >= 2400 && hz <= 4500) { highSum += val; highCount++; }
    }

    const lowE = lowCount ? lowSum / lowCount : 0;
    const midE = midCount ? midSum / midCount : 0;
    const highE = highCount ? highSum / highCount : 0;
    const energy = clamp(lowE * 0.55 + midE * 0.35 + highE * 0.1, 0, 1);

    const jawOpen = clamp(energy * 1.4, 0, 1);
    const viseme_aa = clamp((lowE * 0.8 + midE * 0.5) * 1.1, 0, 1);
    const viseme_ee = clamp(Math.max(0, midE - lowE * 0.4) * 1.5, 0, 1);
    const viseme_oh = clamp(Math.max(0, lowE - midE * 0.3) * 1.3, 0, 1);
    const viseme_oo = clamp(Math.max(0, lowE * 0.9 - (midE + highE) * 0.45) * 1.4, 0, 1);

    // Natural blink every ~3.7 seconds
    const blinkCycle = timeSec % 3.7;
    const blink = blinkCycle < 0.14 ? Math.sin((blinkCycle / 0.14) * Math.PI) : 0;

    // Subtle conversational head motion when speaking
    const headPitch = energy > 0.05 ? Math.sin(timeSec * 5.2) * 0.08 * energy : Math.sin(timeSec * 1.1) * 0.02;
    const headYaw = energy > 0.05 ? Math.cos(timeSec * 3.1) * 0.07 * energy : 0;

    return {
        jawOpen,
        viseme_aa,
        viseme_ee,
        viseme_oh,
        viseme_oo,
        blink,
        headPitch,
        headYaw,
        energy
    };
}

/**
 * Encodes a puppet frame into compact quantized integers (< 200 bytes JSON) for VTT sync.
 */
export function encodePuppetPacket(frame = {}) {
    const q01 = (v) => Math.round(clamp(v, 0, 1) * 100);
    const qAngle = (v) => Math.round(clamp(v, -1.5, 1.5) * 100);
    return {
        j: q01(frame.jawOpen),
        aa: q01(frame.viseme_aa),
        ee: q01(frame.viseme_ee),
        oh: q01(frame.viseme_oh),
        oo: q01(frame.viseme_oo),
        bl: q01(frame.blink),
        sm: Math.round(clamp(frame.smile, -1, 1) * 100),
        fr: q01(frame.frown),
        hp: qAngle(frame.headPitch),
        hy: qAngle(frame.headYaw),
        hr: qAngle(frame.headRoll)
    };
}

export function decodePuppetPacket(packet = {}) {
    return {
        jawOpen: clamp((packet.j ?? 0) / 100, 0, 1),
        viseme_aa: clamp((packet.aa ?? 0) / 100, 0, 1),
        viseme_ee: clamp((packet.ee ?? 0) / 100, 0, 1),
        viseme_oh: clamp((packet.oh ?? 0) / 100, 0, 1),
        viseme_oo: clamp((packet.oo ?? 0) / 100, 0, 1),
        blink: clamp((packet.bl ?? 0) / 100, 0, 1),
        smile: clamp((packet.sm ?? 0) / 100, -1, 1),
        frown: clamp((packet.fr ?? 0) / 100, 0, 1),
        headPitch: clamp((packet.hp ?? 0) / 100, -1.5, 1.5),
        headYaw: clamp((packet.hy ?? 0) / 100, -1.5, 1.5),
        headRoll: clamp((packet.hr ?? 0) / 100, -1.5, 1.5)
    };
}

/**
 * Extracts head orientation and facial blendshapes from raw 468-point MediaPipe FaceMesh landmarks.
 */
function extractFromRawFaceLandmarks(lm, currentJawValue = 0) {
    const nose = lm[1];
    const forehead = lm[10];
    const chin = lm[152];
    const cheekL = lm[234];
    const cheekR = lm[454];
    if (!nose || !forehead || !chin || !cheekL || !cheekR) return null;

    const faceW = Math.max(0.05, Math.hypot(cheekR.x - cheekL.x, cheekR.y - cheekL.y));
    const faceH = Math.max(0.05, Math.hypot(chin.x - forehead.x, chin.y - forehead.y));
    const midCheekX = (cheekL.x + cheekR.x) * 0.5;
    const midVertY = (forehead.y + chin.y) * 0.5;

    const headYaw = clamp(((nose.x - midCheekX) / faceW) * 2.2, -0.7, 0.7);
    const headPitch = clamp(((nose.y - midVertY) / faceH) * 1.8, -0.7, 0.7);
    const headRoll = clamp(Math.atan2(cheekR.y - cheekL.y, cheekR.x - cheekL.x), -0.7, 0.7);

    const lipTop = lm[13];
    const lipBot = lm[14];
    const mouthL = lm[61];
    const mouthR = lm[291];
    const eyeLU = lm[159];
    const eyeLD = lm[145];
    const eyeRU = lm[386];
    const eyeRD = lm[374];

    const lipGap = lipTop && lipBot ? Math.abs(lipBot.y - lipTop.y) / faceH : 0;
    const mouthW = mouthL && mouthR ? Math.hypot(mouthR.x - mouthL.x, mouthR.y - mouthL.y) / faceW : 0.34;
    const eyeGapL = eyeLU && eyeLD ? Math.abs(eyeLD.y - eyeLU.y) / faceH : 0.055;
    const eyeGapR = eyeRU && eyeRD ? Math.abs(eyeRD.y - eyeRU.y) / faceH : 0.055;

    const eyeBlinkLeft = clamp(1 - (eyeGapL / 0.045), 0, 1);
    const eyeBlinkRight = clamp(1 - (eyeGapR / 0.045), 0, 1);
    const mouthOpen = clamp((lipGap - 0.01) / 0.14, 0, 1);
    const viseme_ee = clamp((mouthW - 0.36) * 4.0, 0, 1);
    const jawOpen = Math.max(mouthOpen, currentJawValue);

    return {
        euler: { x: headPitch, y: headYaw, z: headRoll },
        blendShapes: {
            eyeBlinkLeft,
            eyeBlinkRight,
            blink: (eyeBlinkLeft + eyeBlinkRight) * 0.5,
            jawOpen,
            viseme_aa: mouthOpen,
            viseme_ee
        }
    };
}

/**
 * Bridges webcam tracking (MediaPipe + Kalidokit with zero-WASM camera tracker fallback)
 * and shared VOIP audio-driven formant puppeting without touching document.body on import or construction.
 */
export class VTuberBridge {
    constructor(options = {}) {
        this.assetBaseUrl = options.assetBaseUrl ?? '/mediapipe/holistic';
        this.analyser = options.analyser ?? null;
        this.sampleRate = options.sampleRate ?? 48000;
        this.holistic = null;
        this.camera = null;
        this.videoElement = null;
        this._pipVideoElement = options.pipVideoElement ?? null;
        this._mediaStream = null;
        this._prevLumaFrame = null;
        this._smoothPose = { pitch: 0, yaw: 0, roll: 0, jaw: 0 };
        this.webcamBackend = 'none'; // 'none' | 'mediapipe' | 'camera-fallback'
        this.onUpdate = null;
        this.jawValue = 0;
        this.mode = 'idle'; // 'idle' | 'audio' | 'webcam'
        this._rafId = null;
        this._startTime = Date.now();
    }

    setPipVideoElement(videoEl) {
        this._pipVideoElement = videoEl || null;
        if (this._pipVideoElement && this._mediaStream && 'srcObject' in this._pipVideoElement) {
            this._pipVideoElement.srcObject = this._mediaStream;
        }
    }

    setSharedAnalyser(analyser, sampleRate = 48000) {
        this.analyser = analyser;
        this.sampleRate = sampleRate;
    }

    /**
     * Starts zero-webcam audio-driven puppeting using a shared VOIPManager analyser.
     */
    startAudioOnly(sharedAnalyser = null) {
        if (sharedAnalyser) this.analyser = sharedAnalyser;
        this.webcamBackend = 'none';
        this.mode = 'audio';
        if (typeof requestAnimationFrame === 'function' && !this._rafId) {
            const loop = () => {
                if (this.mode !== 'audio' && this.mode !== 'webcam') return;
                if (this.mode === 'audio') {
                    this.tickAudio((Date.now() - this._startTime) / 1000);
                }
                this._rafId = requestAnimationFrame(loop);
            };
            this._rafId = requestAnimationFrame(loop);
        }
        return true;
    }

    /**
     * Synchronous audio-frame step (also directly callable in headless tests).
     */
    tickAudio(timeSec = (Date.now() - this._startTime) / 1000, explicitBins = null) {
        let bins = explicitBins;
        if (!bins && this.analyser?.frequencyBinCount) {
            bins = new Uint8Array(this.analyser.frequencyBinCount);
            this.analyser.getByteFrequencyData(bins);
        }
        if (!bins) return null;

        const audioFrame = extractAudioPuppetFrame(bins, {
            timeSec,
            sampleRate: this.sampleRate,
            fftSize: this.analyser?.fftSize ?? bins.length * 2
        });
        this.jawValue = audioFrame.jawOpen;

        const data = {
            rotations: {
                head: new THREE.Quaternion().setFromEuler(new THREE.Euler(audioFrame.headPitch, audioFrame.headYaw, 0))
            },
            blendShapes: {
                jawOpen: audioFrame.jawOpen,
                viseme_aa: audioFrame.viseme_aa,
                viseme_ee: audioFrame.viseme_ee,
                viseme_oh: audioFrame.viseme_oh,
                viseme_oo: audioFrame.viseme_oo,
                blink: audioFrame.blink
            },
            jawOpen: audioFrame.jawOpen,
            frame: audioFrame
        };
        this.onUpdate?.(data);
        return data;
    }

    /**
     * Opt-in webcam tracking: tries MediaPipe Holistic first, and falls back to
     * a zero-WASM native getUserMedia optical centroid/motion tracker when MediaPipe assets are absent.
     */
    async startWebcam() {
        if (typeof document === 'undefined' || typeof navigator === 'undefined') {
            throw new Error('Webcam puppeting requires a browser DOM.');
        }
        try {
            const [{ Holistic }, { Camera }] = await Promise.all([
                import('@mediapipe/holistic'),
                import('@mediapipe/camera_utils')
            ]);

            if (!this.videoElement) {
                this.videoElement = this._pipVideoElement || document.createElement('video');
                if (this.videoElement !== this._pipVideoElement) {
                    this.videoElement.style.display = 'none';
                    document.body.appendChild(this.videoElement);
                }
            }

            const base = this.assetBaseUrl.replace(/\/$/, '');
            this.holistic = new Holistic({
                locateFile: (file) => `${base}/${file}`
            });
            this.holistic.setOptions({
                modelComplexity: 1,
                smoothLandmarks: true,
                minDetectionConfidence: 0.5,
                minTrackingConfidence: 0.5
            });
            this.holistic.onResults((results) => this.processLandmarkFixture(results));

            this.camera = new Camera(this.videoElement, {
                onFrame: async () => {
                    if (this.holistic && this.videoElement) {
                        await this.holistic.send({ image: this.videoElement });
                    }
                },
                width: 640,
                height: 480
            });

            this.mode = 'webcam';
            this.webcamBackend = 'mediapipe';
            await this.camera.start();
            return true;
        } catch (mpErr) {
            console.warn('MediaPipe Holistic unavailable, falling back to native camera tracker:', mpErr?.message || mpErr);
            return this.startWebcamFallback();
        }
    }

    /**
     * Zero-WASM getUserMedia + offscreen canvas centroid/motion head & jaw tracker.
     */
    async startWebcamFallback() {
        if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
            throw new Error('Camera access (getUserMedia) is unavailable in this browser context.');
        }
        const stream = await navigator.mediaDevices.getUserMedia({
            video: { width: 320, height: 240, facingMode: 'user' },
            audio: false
        });
        this._mediaStream = stream;

        const targetVideo = this._pipVideoElement || this.videoElement || document.createElement('video');
        targetVideo.playsInline = true;
        targetVideo.muted = true;
        targetVideo.autoplay = true;
        targetVideo.srcObject = stream;
        if (!targetVideo.parentNode && targetVideo !== this._pipVideoElement) {
            targetVideo.style.display = 'none';
            document.body.appendChild(targetVideo);
        }
        this.videoElement = targetVideo;
        await targetVideo.play?.().catch(() => {});

        const w = 48;
        const h = 36;
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d', { willReadFrequently: true });

        this.mode = 'webcam';
        this.webcamBackend = 'camera-fallback';
        this._prevLumaFrame = null;

        const loop = () => {
            if (this.mode !== 'webcam') return;
            if (ctx && targetVideo.readyState >= 2) {
                ctx.drawImage(targetVideo, 0, 0, w, h);
                const img = ctx.getImageData(0, 0, w, h).data;
                this._trackCameraFrame(img, w, h, (Date.now() - this._startTime) / 1000);
            }
            this._rafId = requestAnimationFrame(loop);
        };
        if (typeof requestAnimationFrame === 'function') {
            this._rafId = requestAnimationFrame(loop);
        }
        return true;
    }

    _trackCameraFrame(rgba, w, h, timeSec) {
        let sumW = 0;
        let sumX = 0;
        let sumY = 0;
        let mouthDelta = 0;
        let mouthPixels = 0;
        const luma = new Float32Array(w * h);

        for (let y = 0; y < h; y++) {
            for (let x = 0; x < w; x++) {
                const idx = (y * w + x) * 4;
                const r = rgba[idx], g = rgba[idx + 1], b = rgba[idx + 2];
                const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
                const p = y * w + x;
                luma[p] = lum;
                // Center-weighted skin/subject salience
                const nx = (x / w) - 0.5;
                const ny = (y / h) - 0.5;
                const weight = Math.max(0.05, 1.0 - (nx * nx + ny * ny) * 2.2) * (0.25 + lum);
                sumW += weight;
                sumX += nx * weight;
                sumY += ny * weight;
                if (this._prevLumaFrame && Math.abs(nx) < 0.22 && y > h * 0.45 && y < h * 0.78) {
                    mouthDelta += Math.abs(lum - this._prevLumaFrame[p]);
                    mouthPixels++;
                }
            }
        }
        this._prevLumaFrame = luma;

        const targetYaw = sumW > 0 ? clamp(-(sumX / sumW) * 4.2, -0.55, 0.55) : 0;
        const targetPitch = sumW > 0 ? clamp((sumY / sumW) * 3.4, -0.45, 0.45) : 0;
        const rawJaw = mouthPixels > 0 ? clamp((mouthDelta / mouthPixels) * 6.0, 0, 1) : 0;

        const alpha = 0.28;
        this._smoothPose.yaw += (targetYaw - this._smoothPose.yaw) * alpha;
        this._smoothPose.pitch += (targetPitch - this._smoothPose.pitch) * alpha;
        this._smoothPose.jaw += (Math.max(rawJaw, this.jawValue) - this._smoothPose.jaw) * 0.4;

        const blinkCycle = timeSec % 3.9;
        const blink = blinkCycle < 0.14 ? Math.sin((blinkCycle / 0.14) * Math.PI) : 0;

        const data = {
            rotations: {
                head: this._toQuaternion({
                    x: this._smoothPose.pitch,
                    y: this._smoothPose.yaw,
                    z: this._smoothPose.yaw * 0.18
                }, 0.7)
            },
            blendShapes: {
                jawOpen: this._smoothPose.jaw,
                viseme_aa: this._smoothPose.jaw,
                eyeBlinkLeft: blink,
                eyeBlinkRight: blink,
                blink
            },
            jawOpen: this._smoothPose.jaw
        };
        this.onUpdate?.(data);
        return data;
    }

    async start() {
        return this.startAudioOnly();
    }

    stop() {
        this.mode = 'idle';
        this.webcamBackend = 'none';
        if (this._rafId && typeof cancelAnimationFrame === 'function') {
            cancelAnimationFrame(this._rafId);
            this._rafId = null;
        }
        try { this.camera?.stop?.(); } catch (e) {}
        this.camera = null;
        if (this._mediaStream) {
            try { this._mediaStream.getTracks?.().forEach(t => t.stop()); } catch (e) {}
            this._mediaStream = null;
        }
        if (this._pipVideoElement && 'srcObject' in this._pipVideoElement) {
            this._pipVideoElement.srcObject = null;
        }
        if (this.videoElement && this.videoElement !== this._pipVideoElement && this.videoElement.parentNode) {
            this.videoElement.parentNode.removeChild(this.videoElement);
        }
        this.videoElement = null;
        this._prevLumaFrame = null;
    }

    /**
     * Processes MediaPipe/Kalidokit landmarks or deterministic test fixtures.
     */
    processLandmarkFixture(results = {}) {
        if (!results.face && !results.pose && !results.faceLandmarks && !results.poseLandmarks) return null;

        const riggedFace = results.face ?? null;
        const riggedPose = results.pose ?? null;

        const data = {
            rotations: {},
            blendShapes: {},
            jawOpen: this.jawValue
        };

        if (riggedFace) {
            if (riggedFace.head) data.rotations.head = this._toQuaternion(riggedFace.head, 0.7);
            if (riggedFace.neck) data.rotations.neck = this._toQuaternion(riggedFace.neck, 0.45);
            const eyeL = clamp(1 - (riggedFace.eye?.l ?? 1), 0, 1);
            const eyeR = clamp(1 - (riggedFace.eye?.r ?? 1), 0, 1);
            const mouthY = clamp(riggedFace.mouth?.y ?? riggedFace.mouth?.shape?.y ?? 0, 0, 1);
            data.blendShapes = {
                eyeBlinkLeft: eyeL,
                eyeBlinkRight: eyeR,
                blink: (eyeL + eyeR) * 0.5,
                jawOpen: Math.max(mouthY, this.jawValue),
                viseme_aa: mouthY,
                viseme_ee: clamp(riggedFace.mouth?.shape?.x ?? 0, 0, 1)
            };
            data.jawOpen = data.blendShapes.jawOpen;
        } else if (Array.isArray(results.faceLandmarks) && results.faceLandmarks.length > 0) {
            const rawDerived = extractFromRawFaceLandmarks(results.faceLandmarks, this.jawValue);
            if (rawDerived) {
                data.rotations.head = this._toQuaternion(rawDerived.euler, 0.7);
                data.blendShapes = rawDerived.blendShapes;
                data.jawOpen = rawDerived.blendShapes.jawOpen;
            }
        }

        if (riggedPose) {
            if (riggedPose.spine) data.rotations.spine = this._toQuaternion(riggedPose.spine, 0.45);
            if (riggedPose.hips) data.rotations.hips = this._toQuaternion(riggedPose.hips, 0.35);
            if (riggedPose.leftUpperArm) data.rotations.arm_l = this._toQuaternion(riggedPose.leftUpperArm, 1.2);
            if (riggedPose.rightUpperArm) data.rotations.arm_r = this._toQuaternion(riggedPose.rightUpperArm, 1.2);
        }

        this.onUpdate?.(data);
        return data;
    }

    _toQuaternion(euler, maxRad = 0.8) {
        const x = clamp(euler?.x ?? 0, -maxRad, maxRad);
        const y = clamp(euler?.y ?? 0, -maxRad, maxRad);
        const z = clamp(euler?.z ?? 0, -maxRad, maxRad);
        return new THREE.Quaternion().setFromEuler(new THREE.Euler(x, y, z));
    }
}
