import Logger from "../../core/Logger.js";
import T13NE from '../../T13NE.js';
import CodexLoader from "../codex/CodexLoader.js";
import { InstrumentEngine } from "./t13ne-InstrumentEngine.js";
import { AudioAnalyzer } from "./t13ne-audio-analyzer.js";
import { ThemeGenerator } from "./core/ThemeGenerator.js";
import { MusicRNG } from "./core/MusicUtils.js";
import { AudioManifestManager } from "./core/AudioManifestManager.js";
import { T13Synth } from "./core/T13Synth.js";
import { WorkerPool } from "../../core/WorkerPool.js";
import { voiceLeadProgression } from "./core/MusicCompositionRules.js";
import { generateStructuredTrack } from "./core/T13ProceduralComposer.js";

/**
 * T13NE Music Module
 * Procedurally generates music based on Character Geometry and Narrative Arcs.
 */
class T13NE_Music {
    constructor() {
        this.t13ne = null;
        this.workerPool = null;
        this.geometry = null;
        this.soundEngine = null;
        this.synth = null;
        this.initialized = false;
        this.tonalModes = [];
        this.compositionCache = new Map();
        this.musicPack = null;
        this.currentLayers = new Set();
        this.lastTension = -1;
        this.themeComponents = {};
        this.activeComponents = [];
        this.currentTrackName = null;
        this.currentTrack = null; // Store active track object for live updates
        this.nextTrackBuffer = null; // Double-buffer for seamless variations
        this.isGeneratingVariation = false;
        this.currentStep = 0;
        this.trackCache = new Map(); // Cache for generated tracks to prevent hitches

        this.manifestManager = new AudioManifestManager();
        this.themeGenerator = new ThemeGenerator(this);
        this.useWorker = true;
    }

    async initialize(t13ne) {
        if (this.initialized) {
            if (this.synth) this.synth.stopAll(true); // Hard stop on re-init
            return;
        }
        this.t13ne = t13ne;
        this.geometry = t13ne.getModule('T13Geometry');
        this.soundEngine = t13ne.soundEngine;

        await this.manifestManager.loadManifest();

        let ctx = this.soundEngine?.audioContext;
        let output = this.soundEngine?.getBus?.('music') ?? this.soundEngine?.masterGain;

        if (!ctx) {
            Logger.message("T13NE_Music: Legacy SoundEngine context missing. Initializing independent AudioContext.");
            try {
                ctx = new (window.AudioContext || window.webkitAudioContext)();
                output = ctx.destination;

                // Ensure we have a soundEngine object to hold the context for other modules (like AudioDirector)
                if (!this.soundEngine) this.soundEngine = {};
                this.soundEngine.audioContext = ctx;
                this.soundEngine.masterGain = output;
            } catch (e) {
                Logger.error("T13NE_Music: Failed to create AudioContext.", e);
            }
        }

        if (ctx) {
            this.synth = new T13Synth(ctx, output);
            this.synth.instrumentEngine.manifestManager = this.manifestManager;

            // Enable runtime analysis only if in Author Mode (detected by URL or explicit author mode flags)
            const isAuthorMode = window.location.pathname.includes('t13ne-control-panel.html') ||
                window.location.pathname.includes('proficiency-manager.html') ||
                window.location.search.includes('author=true');

            if (isAuthorMode) {
                this.synth.instrumentEngine.allowRuntimeAnalysis = true;
                Logger.message("T13NE_Music: Author Mode detected. Runtime analysis enabled.");
            }

            await this.synth.instrumentEngine.init();

            const config = this.t13ne.getConfig().audio || {};
            this.synth.setMusicVolume(config.musicVolume !== undefined ? config.musicVolume : 0.4); // Safer orchestral default
            this.synth.setSFXVolume(config.sfxVolume !== undefined ? config.sfxVolume : 0.8);
            this.synth.setDialogueVolume(config.dialogueVolume !== undefined ? config.dialogueVolume : 1.0);
        } else {
            Logger.warn("T13NE_Music: No AudioContext available. Playback disabled.");
        }

        this.tonalModes = await CodexLoader.getData('geometry', 'tonalModes.json') || [];

        this._registerStandardInstruments();
        await this.themeGenerator.loadAssets();

        if (this.useWorker) {
            await this.initWorker();
        }

        this.initialized = true;
        Logger.message("T13NE_Music: Initialized.");
    }

    /**
     * Triggers the AudioBaker to analyze all samples in the manifest.
     * Intended for Author Mode.
     */
    async bakeAssets() {
        if (!this.synth) return;
        this.synth.instrumentEngine.allowRuntimeAnalysis = true;
        const analyzer = new AudioAnalyzer(this.synth.ctx);
        await analyzer.processManifest(this.manifestManager);
    }

    _registerStandardInstruments() {
        if (!this.synth) return;
        const engine = this.synth.instrumentEngine;

        // Standard placeholders (will be replaced by manifest samples if available)
        engine.defineInstrument('Drum_Kick', { type: 'synth', oscType: 'sine', pitchEnv: { startMult: 4.0, time: 0.1 }, attack: 0.001, release: 0.2 });
        engine.defineInstrument('Drum_Snare', { type: 'noise', filterType: 'lowpass', filterFreq: 2000, envelope: 'percussive', decay: 0.2 });
        engine.defineInstrument('Drum_HiHat_Closed', { type: 'noise', filterType: 'highpass', filterFreq: 5000, envelope: 'percussive', decay: 0.05 });
        engine.defineInstrument('Drum_Cowbell', { type: 'additive', partials: [{ freq: 1, amp: 1 }, { freq: 1.5, amp: 0.5 }], envelope: 'percussive', decay: 0.1 });

        engine.defineInstrument('Synth_Bass', { type: 'additive', isHarmonic: true, envelope: 'sustained', sustain: 0.7, partials: [{ freq: 1, amp: 1 }, { freq: 2, amp: 0.4 }, { freq: 3, amp: 0.3 }, { freq: 0.5, amp: 0.2 }], role: 'bass' });
        engine.defineInstrument('Synth_Lead', { type: 'additive', isHarmonic: true, envelope: 'percussive', partials: [{ freq: 1, amp: 1 }, { freq: 2, amp: 0.4 }, { freq: 3, amp: 0.3 }, { freq: 4, amp: 0.2 }, { freq: 5, amp: 0.1 }, { freq: 1.5, amp: 0.2 }], vibrato: 0.003, role: 'lead' });
        engine.defineInstrument('Synth_Pad', {
            type: 'additive',
            isHarmonic: true,
            envelope: 'sustained',
            sustain: 0.9,
            attack: 1.2,
            release: 2.5,
            partials: [
                { freq: 1, amp: 1 },
                { freq: 1.002, amp: 0.8 },
                { freq: 1.998, amp: 0.6 },
                { freq: 3.003, amp: 0.3 },
                { freq: 0.5, amp: 0.5 },
                { freq: 4.005, amp: 0.1 }
            ],
            shimmer: 0.15,
            vibrato: 0.003,
            role: 'pad',
            effects: [{ type: 'reverb', duration: 2.5, decay: 3.0 }]
        });

        engine.defineInstrument('Synth_Accent', {
            type: 'additive',
            isHarmonic: true,
            envelope: 'percussive',
            decay: 0.4,
            partials: [{ freq: 1, amp: 1 }, { freq: 2, amp: 0.6 }, { freq: 3, amp: 0.4 }, { freq: 4, amp: 0.2 }, { freq: 5.5, amp: 0.1 }],
            vibrato: 0.005,
            role: 'lead',
            effects: [{ type: 'reverb', duration: 1.0, decay: 1.5 }]
        });

        engine.defineInstrument('Synth_Pluck', {
            type: 'additive',
            isHarmonic: true,
            envelope: 'percussive',
            decay: 0.2,
            partials: [
                { freq: 1, amp: 1 },
                { freq: 2.01, amp: 0.5 },
                { freq: 3, amp: 0.4 },
                { freq: 5.2, amp: 0.2 },
                { freq: 7.4, amp: 0.1 }
            ],
            role: 'lead',
            effects: [
                { type: 'distortion', amount: 10 },
                { type: 'reverb', duration: 0.4, decay: 1.0 }
            ]
        });

        // FX-Rich Instruments
        engine.defineInstrument('Synth_WarpLead', {
            type: 'additive',
            envelope: 'percussive',
            partials: [{ freq: 1, amp: 1 }, { freq: 1.5, amp: 0.5 }, { freq: 2, amp: 0.2 }],
            effects: [
                { type: 'distortion', amount: 40 },
                { type: 'phaser', stages: 8, rate: 0.5, feedback: 0.7 }
            ]
        });

        engine.defineInstrument('Synth_SpacePad', {
            type: 'additive',
            envelope: 'sustained',
            sustain: 0.9,
            attack: 1.0,
            partials: [{ freq: 1, amp: 1 }, { freq: 2, amp: 0.3 }],
            effects: [
                { type: 'reverb', duration: 2.5, decay: 3.5 },
                { type: 'chorus', rate: 0.5, depth: 5.0, delay: 0.04 }
            ]
        });
    }

    async loadSample(name, url) {
        if (this.synth) {
            const success = await this.synth.instrumentEngine.loadSample(name, url);
            if (success) {
                this.manifestManager.addToManifest('samples', name, { filename: url.split('/').pop(), loaded: true });
                return true;
            }
        }
        return false;
    }

    async analyzeSample(id, options = {}) {
        if (!this.synth) return null;
        const buffer = this.synth.instrumentEngine.samples.get(id);
        if (!buffer) {
            Logger.warn(`T13NE_Music: Sample '${id}' not loaded in memory for analysis.`);
            return null;
        }

        const analyzer = new AudioAnalyzer(this.synth.ctx);
        const analysis = await analyzer.analyze(buffer, options);
        return analysis;
    }

    saveAnalysis(id, analysis, asNew = false) {
        if (asNew) {
            const newId = `_syn`;
            const original = this.manifestManager.manifest.samples[id];
            const entry = { ...original, analysis: analysis, type: 'synthetic', sourceId: id };
            this.manifestManager.addToManifest('samples', newId, entry);
            Logger.message(`T13NE_Music: Saved new synthetic instrument ''`);
        } else {
            this.manifestManager.updateAssetAnalysis('samples', id, analysis);
            Logger.message(`T13NE_Music: Updated analysis for ''`);
        }
    }

    injectThemeComponents(components) {
        const newComponentNames = Object.values(components).map(c => c?.name || c?.id).filter(Boolean);
        const oldComponentNames = this.activeComponents.map(c => c?.name || c?.id).filter(Boolean);

        let changed = false;
        if (newComponentNames.some(name => !oldComponentNames.includes(name))) {
            this.activeComponents.push(...Object.values(components));
            changed = true;
        }

        if (this.activeComponents.length > 5) {
            this.activeComponents = this.activeComponents.slice(-5);
        }

        if (changed) {
            this.needsRegeneration = true;
        }
        Logger.message(`T13NE_Music: Active components updated. Focal Influence: ${this.activeComponents[this.activeComponents.length - 1].name}`);
    }

    async createMainTheme(gameEngine, forceVariation = false, components = null) {
        if (!this.synth) {
            Logger.warn("T13NE_Music: createMainTheme called but synth is not initialized.");
            return;
        }

        const tensionModule = this.t13ne ? this.t13ne.getModule('Tension') : null;
        const currentTension = tensionModule ? tensionModule.getTensionLevel() : (this.lastTension >= 0 ? this.lastTension : 2);

        const themeComponents = components || this.activeComponents;

        // Generate a unique hash for the current components to enable caching
        // We do NOT sort, so the order (focus) matters. Last item is usually the conductor.
        const componentHash = themeComponents
            .map(c => c.name || c.id || 'unknown')
            .join('|');
        
        // Include tension in hash so music evolves with game state
        const fullHashString = `${componentHash}_${currentTension}`;

        let hash = 0;
        for (let i = 0; i < fullHashString.length; i++) {
            hash = ((hash << 5) - hash) + fullHashString.charCodeAt(i);
            hash |= 0;
        }
        const trackId = `theme_${Math.abs(hash)}`;

        // If not forcing a variation and we have a cache, use it
        if (!forceVariation && !this.needsRegeneration && this.trackCache.has(trackId)) {
            Logger.message(`T13NE_Music: Using cached theme '${trackId}'`);
            return this.trackCache.get(trackId);
        }

        Logger.message(`T13NE_Music: Generating ${forceVariation ? 'Variation' : 'Main Theme'} (Async)...`);

        let trackData;
        if (this.useWorker && this.workerPool) {
            // Sanitize components to plain objects for cloning to Worker
        const sanitizedComponents = themeComponents.map(c => ({
                name: c.name,
                id: c.id,
                type: c.type,
                geometry: c.geometry ? {
                    GeometryNumber: c.geometry.GeometryNumber,
                    GeoHarmonics: c.geometry.GeoHarmonics,
                    Soul: c.geometry.Soul,
                    Facade: c.geometry.Facade,
                    Nascent: c.geometry.Nascent,
                    Chi: c.geometry.Chi,
                    Octave: c.geometry.Octave
                } : null
            }));

            Logger.message(`T13NE_Music: Sending ${sanitizedComponents.length} components to worker.`);
            trackData = await this.workerPool.execute('generateMainTheme', {
                activeComponents: sanitizedComponents,
                tensionLevel: currentTension,
                forceRegeneration: this.needsRegeneration || forceVariation
            });
            Logger.message(`T13NE_Music: Worker returned track data: ${trackData ? trackData.name : 'null'}`);

            // Ensure main thread has all instruments defined
            if (trackData && trackData.voices) {
                for (const voice of trackData.voices) {
                    if (voice.instrument && !this.synth.instrumentEngine.instruments.has(voice.instrument)) {
                        await this.themeGenerator._ensureInstrumentDefined(voice.instrument);
                    }
                }
            }
        } else {
        trackData = await this.themeGenerator.createMainTheme(themeComponents, gameEngine, this.needsRegeneration || forceVariation, currentTension);
        }

        if (!trackData) {
            Logger.warn(`T13NE_Music: Failed to generate theme for '${trackId}'. No data returned.`);
            return;
        }
        
        if (!forceVariation) {
            this.trackCache.set(trackId, trackData);
            this.saveTrack(trackId, trackData);
        }
        this.needsRegeneration = false;
        return trackData;
    }

    async createWormholeTheme(ship, origin, target) {
        if (!this.synth) return;
        const trackName = `track_wormhole_${origin.name}_${target.name}`;

        let trackData;
        if (this.useWorker && this.workerPool) {
            trackData = await this.workerPool.execute('generateWormholeTheme', { ship, origin, target });
        } else {
            trackData = await this.themeGenerator.createWormholeTheme(ship, origin, target);
        }
        
        if (!trackData) return;
        this.saveTrack(trackName, trackData);
        return trackData;
    }

    async createWormholeRacersTheme() {
        if (!this.synth) return;
        const trackName = 'track_wormhole_racers';
        Logger.message("T13NE_Music: generating Wormhole Racers Theme...");
        const trackData = await this.themeGenerator.createWormholeRacersTheme();
        if (!trackData) return;
        this.saveTrack(trackName, trackData);
        Logger.message(`T13NE_Music: Saved track ''.`);
        return trackData;
    }

    async createT13NETheme() {
        if (!this.synth) return;
        const trackName = 'track_t13ne_main';
        Logger.message("T13NE_Music: generating T13NE Main Theme...");
        const trackData = await this.themeGenerator.createT13NETheme();
        if (!trackData) return;
        this.saveTrack(trackName, trackData);
        Logger.message(`T13NE_Music: Saved track ''.`);
        return trackData;
    }

    async createPactTheme(pact) {
        if (!this.synth) return;
        const trackName = `track_pact_${pact.name}`;
        const trackData = await this.themeGenerator.createPactTheme(pact);
        if (!trackData) return;
        this.saveTrack(trackName, trackData);
        return trackData;
    }

    getCharacterComposition(character, options = {}) {
        return this.themeGenerator.getCharacterComposition(character, options);
    }

    async loadMidi(name, url) {
        if (!this.manifestManager.manifest.midi[name]) {
             try {
                const response = await fetch(url);
                if (response.ok) {
                    const midiData = await response.json(); // Assuming JSON MIDI format
                    this.manifestManager.addToManifest('midi', name, { data: midiData, url: url });
                    Logger.message(`T13NE_Music: Loaded MIDI data for ''.`);
                    return midiData;
                }
             } catch (e) {
                Logger.error(`T13NE_Music: Failed to load MIDI '' from `, e);
                return null;
             }
        }
        return this.manifestManager.manifest.midi[name].data;
    }

    playCharacterComposition(character, listener = null, instrument = null) {
        if (!this.synth) return;
        const motif = this.getCharacterComposition(character);
        if (!motif) return;

        const preferredInstrument = instrument || this.themeGenerator._getInstrumentForRole('lead', character.geometry) || 'Piano';

        Logger.message(`T13NE_Music: Playing leitmotif for ${character.name}`);
        let dissonance = 0;

        if (listener && this.geometry) {
            const charGeo = character.geometry?.GeometryNumber || 0;
            const harmonics = listener.geometry?.GeoHarmonics;
            if (harmonics) {
                if (harmonics.Dissonant.includes(charGeo)) dissonance = 15;
                else if (harmonics.Nemesis === charGeo) dissonance = 50;
            }
        }

        const now = this.soundEngine.audioContext.currentTime;
        let timeCursor = now;
        const beatTime = 60 / motif.tempo;

        const rng = this.themeGenerator.music.rng || new MusicRNG(character.name + listener?.name);

        motif.sequence.forEach(note => {
            const duration = note.duration * beatTime;
            const detune = (rng.next() - 0.5) * dissonance;
            const type = dissonance > 10 ? 'sawtooth' : 'triangle';
            this.synth.playNote(note.freq, timeCursor, duration, type, detune, preferredInstrument);
            timeCursor += duration;
        });
    }

    getComposition(entity) {
        return this.themeGenerator.getComposition(entity);
    }

    playTrack(track) {
        if (!this.synth || !track) return;

        if (track.voices) {
            this.playTrackObject(track);
            return;
        }

        if (!track.sequence) {
            Logger.warn(`T13NE_Music: Track '${track.name}' has no sequence data.`);
            return;
        }

        Logger.message(`T13NE_Music: Playing Track '${track.name}'`);

        const bpm = track.bpm || 120;
        const beatTime = 60 / bpm;
        const stepTime = beatTime / 4;

        const now = this.soundEngine.audioContext.currentTime;

        track.sequence.forEach(evt => {
            const startTime = now + (evt.step * stepTime);
            let freq = evt.freq;
            if (!freq && evt.note) {
                freq = this.themeGenerator._noteToFreq(evt.note);
            }

            const durationSecs = evt.duration * 4 * stepTime;

            this.synth.playNote(freq, startTime, durationSecs, 'sine', 0, track.instrument);
        });
    }

    playTrackObject(track) {
        if (!this.synth || !track) {
            Logger.warn("T13NE_Music: playTrackObject called with missing synth or track.");
            return;
        }

        if (this.currentTrackName && this.currentTrackName !== track.name) {
            this.stopTrack();
        }
        
        this.synth.pruneChannels(track.voices.map(v => v.id));

        this.currentTrack = track;
        this.currentTrackName = track.name;
        Logger.message(`Playing Track: ${track.name}`);
        console.log(`[T13NE_Music] Starting playback for ${track.name} at BPM ${track.bpm}`);

        if (!track.bpm || track.bpm <= 0) {
            Logger.error(`T13NE_Music: Invalid BPM (${track.bpm}) in track ${track.name}. Playback aborted.`);
            return;
        }

        this.synth.setAuxDelayTempo?.(track.bpm);
        track.voices.forEach(v => {
            this.synth.setChannelParams?.(v.id, {
                volume: v.volume ?? 0.85,
                pan: v.pan ?? 0,
                reverbSend: v.reverbSend ?? 0.2,
                delaySend: v.delaySend ?? 0.1,
                mute: Boolean(v.mute),
                solo: Boolean(v.solo)
            });
        });

        const buildStepIndex = (tObj) => {
            const index = new Map();
            for (const voice of (tObj?.voices || [])) {
                const map = new Map();
                for (const note of (voice.sequence || [])) {
                    const s = Number(note.step ?? 0);
                    if (!map.has(s)) map.set(s, []);
                    map.get(s).push(note);
                }
                index.set(voice.id, map);
            }
            return index;
        };

        let voiceStepIndex = buildStepIndex(track);
        const stepTime = (60 / track.bpm) / 4;
        const lookahead = 1.2;
        this.currentStep = 0;
        let nextStepTime = this.synth.ctx.currentTime + 0.05;

        if (this.currentSequenceTimer) clearTimeout(this.currentSequenceTimer);
        this.currentSequenceTimer = null;

        const schedule = () => {
            const activeTrack = this.currentTrack;
            if (!activeTrack || !this.currentTrackName || activeTrack.name !== this.currentTrackName) return;

            if (this.synth.ctx.state === 'suspended') this.synth.ctx.resume();

            const now = this.synth.ctx.currentTime;
            
            const ts = activeTrack.timeSignature || [4, 4];
            const stepsPerMeasure = Math.floor(ts[0] * (16 / ts[1]));
            const totalSteps = activeTrack.totalSteps || (activeTrack.measures * stepsPerMeasure);
            
            const safeTotalSteps = (!totalSteps || isNaN(totalSteps)) ? 64 : totalSteps;

            // Double-Buffering: Trigger variation generation when nearing the end of the track
            if (this.currentTrackName?.startsWith('theme_') && !this.isGeneratingVariation && !this.nextTrackBuffer) {
                const stepsRemaining = safeTotalSteps - this.currentStep;
                if (stepsRemaining < (stepsPerMeasure * 2) && stepsRemaining > 0) {
                    this.isGeneratingVariation = true;
                    this.createMainTheme(null, true).then(variation => {
                        this.nextTrackBuffer = variation;
                        this.isGeneratingVariation = false;
                        Logger.message("T13NE_Music: Next theme variation buffered.");
                    }).catch(e => {
                        Logger.error("T13NE_Music: Failed to buffer variation.", e);
                        this.isGeneratingVariation = false;
                    });
                }
            }

            if (this.currentStep >= safeTotalSteps) {
                if (this.nextTrackBuffer) {
                    const nextTrack = this.nextTrackBuffer;
                    this.nextTrackBuffer = null;
                    this.updateTrack(nextTrack);
                    voiceStepIndex = buildStepIndex(this.currentTrack);
                    this.currentStep = 0;
                    Logger.message(`T13NE_Music: Successfully transitioned to buffered variation '${nextTrack.name}'.`);
                    return schedule();
                }
                this.currentStep = this.currentStep % safeTotalSteps;
            }

            if (nextStepTime < now - 0.1) {
                const missedSeconds = now - nextStepTime;
                if (missedSeconds > 2.0) {
                     nextStepTime = now + 0.02;
                     this.currentStep = (this.currentStep + 1) % safeTotalSteps;
                     Logger.message(`T13NE_Music: Large time gap detected (${missedSeconds.toFixed(2)}s). Resyncing scheduler.`);
                } else {
                    const missedSteps = Math.floor(missedSeconds / stepTime);
                    nextStepTime = now + 0.02;
                    this.currentStep = (this.currentStep + missedSteps) % safeTotalSteps;
                    Logger.warn(`T13NE_Music: Sync jump! Advanced ${missedSteps} steps to recover from lag.`);
                }
            }

            const swingAmt = Number(activeTrack.swing || 0);
            let iterations = 0;
            while (nextStepTime < now + lookahead) {
                if (iterations++ > 32) break; 

                activeTrack.voices.forEach(voice => {
                    if (voice.mute) return;

                    const loopLen = voice.loopLength || safeTotalSteps;
                    const loopStep = this.currentStep % loopLen;
                    const stepMap = voiceStepIndex.get(voice.id);
                    const notesOnStep = stepMap ? (stepMap.get(loopStep) || []) : voice.sequence.filter(n => n.step === loopStep);
                    notesOnStep.forEach(note => {
                        const freq = note.freq || this.synth.instrumentEngine._freqFromNote(note.note);
                        const dynamicVelocity = (note.velocity || 1.0) * (voice.id.includes('pad') ? 0.48 : 0.82);
                        const swingOffset = note.stepOffsetSec ?? ((loopStep % 2 === 1) ? swingAmt * stepTime : 0);
                        const durSec = note.duration || ((note.durationSteps || 1) * stepTime);

                        this.synth.playNote(
                            freq,
                            nextStepTime + swingOffset,
                            durSec,
                            'Piano',
                            0,
                            voice.instrument,
                            voice.id,
                            voice.pan ?? 0,
                            dynamicVelocity
                        );
                    });
                });

                nextStepTime += stepTime;
                this.currentStep = (this.currentStep + 1) % safeTotalSteps;
            }

            this.currentSequenceTimer = setTimeout(schedule, 30);
        };

        if (this.enableDebugVisualizer === true && typeof document !== 'undefined' && !document.getElementById('audio-debug-viz')) {
            this.createDebugVisualizer();
        }

        schedule();
    }

    updateTrack(track) {
        // IMPROVED: More lenient track matching to prevent restarts on regeneration
        const isCompatible = this.currentTrack &&
            (this.currentTrack.name === track.name ||
             this.currentTrack.name.startsWith('theme_') && track.name.startsWith('theme_'));

        if (isCompatible) {
            // Smooth update: replace data without stopping the scheduler
            this.currentTrack.voices = track.voices;
            this.currentTrack.bpm = track.bpm;
            this.currentTrack.timeSignature = track.timeSignature;
            this.currentTrack.measures = track.measures;
            this.currentTrack.totalSteps = track.totalSteps;

            // Do NOT reset currentStep - the scheduler will pick up the new voices
            // in its next lookahead cycle.

            // Prune channels that are no longer in use
            this.synth.pruneChannels(track.voices.map(v => v.id));
            Logger.message(`T13NE_Music: Smoothly updated theme '${track.name}'.`);
        } else {
            this.playTrackObject(track);
        }
    }

    createDebugVisualizer() {
        const canvas = document.createElement('canvas');
        canvas.id = 'audio-debug-viz';
        canvas.width = 300;
        canvas.height = 300;
        canvas.style.cssText = 'position:fixed; bottom:10px; right:10px; z-index:10000; background:rgba(0,0,0,0.9); border:1px solid #444; pointer-events:none;';
        document.body.appendChild(canvas);
        const ctx = canvas.getContext('2d');

        const draw = () => {
            if (!this.synth) return;
            requestAnimationFrame(draw);

            ctx.clearRect(0, 0, canvas.width, canvas.height);

            const channels = Array.from(this.synth.channels.entries());
            if (channels.length === 0) return;

            const h = canvas.height / channels.length;

            channels.forEach(([name, ch], i) => {
                const data = new Uint8Array(ch.analyser.frequencyBinCount);
                ch.analyser.getByteTimeDomainData(data);

                let sum = 0;
                for (let k = 0; k < data.length; k++) {
                    const val = (data[k] - 128) / 128.0;
                    sum += val * val;
                }
                const rms = Math.sqrt(sum / data.length);

                const y = i * h;

                ctx.fillStyle = '#0f0';
                ctx.font = '10px monospace';
                ctx.fillText(name, 2, y + 10);

                if (rms > 0.01) {
                    ctx.lineWidth = 1;
                    ctx.strokeStyle = '#0f0';
                    ctx.beginPath();

                    for (let j = 0; j < data.length; j++) {
                        const v = data[j] / 128.0;
                        const yPos = y + (v * h / 2);
                        if (j === 0) ctx.moveTo(0, yPos);
                        else ctx.lineTo(j / data.length * canvas.width, yPos);
                    }
                    ctx.stroke();
                } else {
                    ctx.strokeStyle = '#004400';
                    ctx.beginPath();
                    ctx.moveTo(0, y + h / 2);
                    ctx.lineTo(canvas.width, y + h / 2);
                    ctx.stroke();
                }
            });
        };
        draw();
    }

    stopTrack() {
        if (this.currentSequenceTimer) clearTimeout(this.currentSequenceTimer);
        this.currentTrackName = null;
    }

    /**
     * Hot-swaps the active rhythm pattern on the live track without stopping playback.
     * @param {string} patternName
     */
    setRhythm(patternName) {
        const patterns = this.themeGenerator?.drumPatterns;
        const pattern = patterns?.[patternName] ?? null;
        this.activeRhythmName = patternName;
        if (!this.currentTrack?.voices || !pattern) return false;
        const steps = pattern.steps || pattern.pattern || [];
        if (!Array.isArray(steps) || !steps.length) return false;
        for (const voice of this.currentTrack.voices) {
            if (voice.role === 'percussion' || String(voice.id).toLowerCase().includes('drum')) {
                voice.sequence = steps.map((step, idx) => ({
                    step: typeof step === 'number' ? step : (step.step ?? idx),
                    note: step.note ?? 'C2',
                    duration: step.duration ?? 0.125,
                    velocity: step.velocity ?? 0.8
                }));
            }
        }
        return true;
    }

    /**
     * Generates a structured, Mode-locked procedural DAW track directly from canonical T13 tags.
     */
    generateFromT13Tags(tagsOrEntity, opts = {}) {
        return generateStructuredTrack({ tags: tagsOrEntity?.tags || tagsOrEntity, entity: tagsOrEntity, ...opts });
    }

    /**
     * Produces a Mode-locked, voice-led chord progression using MusicCompositionRules.
     */
    voiceLeadChords(chordsOfPitchClasses, modeName = 'Ionian', rootPitchClass = 0, registerName = 'pad') {
        return voiceLeadProgression(chordsOfPitchClasses, modeName, rootPitchClass, registerName);
    }
    saveSequence(name, sequence) {
        const data = { name, sequence, timestamp: Date.now() };
        this.manifestManager.addToManifest('sequences', name, { filename: `${name}.json` });
        Logger.message(`T13NE_Music: Sequence '${name}' ready for export.`);
        return JSON.stringify(data, null, 2);
    }

    saveTrack(name, trackData) {
        const data = { name, ...trackData, timestamp: Date.now() };
        this.manifestManager.addToManifest('tracks', name, { filename: `${name}.json` });
        return JSON.stringify(data, null, 2);
    }

    saveMidi(name, notes) {
        const data = { name, notes, timestamp: Date.now() };
        this.manifestManager.addToManifest('midi', name, { filename: `${name}.json` });
        return JSON.stringify(data, null, 2);
    }

    saveLoop(name, loopData) {
        const data = { name, ...loopData, timestamp: Date.now() };
        this.manifestManager.addToManifest('loops', name, { filename: `${name}.json` });
        return JSON.stringify(data, null, 2);
    }

    async loadInstrument(name, url) {
        if (this.synth) {
            await this.loadSample(name, url);
        }
    }

    async loadMusicPack(packData) {
        if (this.synth) {
            this.musicPack = {};
            for (const key in packData) {
                this.musicPack[key] = await this.synth.loadAudio(key, packData[key]);
            }
            Logger.message("T13NE_Music: Music pack loaded.");
        }
    }

    updateAmbience(plot, gameParams = {}) {
        if (!this.synth || !this.musicPack || !plot) return;

        const tension = plot.tensionLevel || 0;
        if (this.lastTension === tension && !gameParams.playerHealth) return;

        const newLayers = new Set();

        if (tension >= 0 && this.musicPack.base) {
            newLayers.add('base');
        }
        if (tension >= 3 && this.musicPack.percussion_low) {
            newLayers.add('percussion_low');
        }
        if (tension >= 6) {
            if (this.musicPack.percussion_high) newLayers.add('percussion_high');
            if (this.musicPack.harmony) newLayers.add('harmony');
        }
        if (tension >= 8 && this.musicPack.melody) {
            newLayers.add('melody');
        }

        if (gameParams.playerHealth < 0.3 && this.musicPack.danger) {
            newLayers.add('danger');
        }

        const layersToStart = [...newLayers].filter(x => !this.currentLayers.has(x));
        const layersToStop = [...this.currentLayers].filter(x => !newLayers.has(x));

        if (layersToStart.length > 0 || layersToStop.length > 0) {
            Logger.message(`T13NE_Music: Updating layers. Tension: . Start: [${layersToStart.join(', ')}]. Stop: [${layersToStop.join(', ')}]`);
        }

        layersToStart.forEach(layerName => {
            this.synth.playLayer(layerName, this.musicPack[layerName], 0.2, true, 4.0); // Reduced to 0.2 from 0.5
        });

        layersToStop.forEach(layerName => {
            this.synth.stopLayer(layerName, 4.0);
        });

        this.currentLayers = newLayers;
        this.lastTension = tension;
    }

    stop() {
        if (!this.synth) return;
        this.synth.stopAll();
        this.currentLayers.clear();
        this.lastTension = -1;
    }

    setPerformanceMode(mode) {
        if (this.synth && this.synth.instrumentEngine && typeof this.synth.instrumentEngine.setPerformanceMode === 'function') {
            this.synth.instrumentEngine.setPerformanceMode(mode);
        }
        if (this.themeGenerator) {
            this.themeGenerator.performanceMode = mode;
        }
        if (this.useWorker && this.workerPool) {
            this.workerPool.execute('setPerformanceMode', { data: mode }).catch(e => console.warn(e));
        }
    }

    async initWorker() {
        if (this.workerPool) return;

        try {
            const workerUrl = new URL('./core/MusicWorker.js', import.meta.url);
            this.workerPool = new WorkerPool('music', workerUrl, 1);

            const patterns = {
                'music:drumpatterns.json': this.themeGenerator.drumPatterns,
                'music:harmonicpatterns.json': { patterns: this.themeGenerator.harmonicPatterns },
                'music:basspatterns.json': { patterns: this.themeGenerator.bassPatterns },
                'geometry:progressions.json': this.themeGenerator.progressions,
                'geometry:tonalModes.json': this.tonalModes
            };

            const geometryData = {
                romanChords: this.geometry?.RomanChords,
                keys: this.geometry?.keys
            };

            // Initialize the worker with data
            await this.workerPool.execute('init', {
                    codexData: patterns,
                    geometryData: geometryData,
                    manifest: this.manifestManager.manifest,
                    performanceMode: this.themeGenerator.performanceMode
            });

            Logger.message(`T13NE_Music: Worker pool ready. Pool ID: ${this.workerPool.poolId}`);
        } catch (e) {
            Logger.error("T13NE_Music: Failed to initialize worker pool.", e);
            this.useWorker = false;
        }
    }
}

export default new T13NE_Music();
