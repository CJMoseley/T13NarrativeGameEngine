/**
 * @module Modules/Workbench/MusicEditorUI
 * @description T13 Synth Studio (DAW): Multi-track Mode-locked Piano Roll & Step Sequencer,
 * Channel Strip Mixer with Aux Reverb/Delay Sends, Live Subtractive/FM/Additive Patch Designer,
 * T13 Tag-Driven Procedural Co-Pilot, and pure PCM WAV / Content-Package export.
 */

import Logger from '../../core/Logger.js';
import { SoundEngine } from '../../core/SoundEngine.js';
import { T13Synth } from '../audio/core/T13Synth.js';
import { MODE_INTERVALS, isPitchClassInMode } from '../audio/core/MusicCompositionRules.js';
import {
    NOTE_NAMES,
    T13_GENRE_MUSIC_PROFILES,
    encodeWavFromPCM,
    generateStructuredTrack,
    midiToFreq,
    midiToNoteName,
    renderTrackToPCM
} from '../audio/core/T13ProceduralComposer.js';
import { CANONICAL_FACETS, listTaxonomyTerms } from '../codex/T13TagTaxonomy.js';
import { AssetBrowser } from './t13ne-asset-browser.js';

export class MusicEditorUI {
    constructor(containerId, options = {}) {
        this.containerId = containerId;
        this.container = null;
        this.options = options;
        this.musicModule = options.musicModule || null;
        this.onSaveToPackage = options.onSaveToPackage || null;

        this.soundEngine = null;
        this.synth = null;
        this._schedulerTimer = null;
        this._meterFrameId = null;
        this._stepIndexMap = new Map();

        this.currentTrack = generateStructuredTrack({
            name: 't13_studio_sketch',
            tags: { genres: ['sci-fantasy'], eras: ['timeless'], facets: ['Wyrd'] },
            measures: 4,
            tension: 4
        });
        this.activeVoiceIndex = 2; // Lead Synth by default
        this.isPlaying = false;
        this.playheadStep = 0;
        this.modeLocked = true;
        this.noteDurationSteps = 2;
        this.noteVelocity = 0.8;
        this.selectedGenre = 'sci-fantasy';
        this.selectedEra = 'timeless';
        this.selectedFacet = 'Wyrd';
        this.selectedTension = 5;
        this.browser = null;
        this.initialized = false;
    }

    async initialize(musicModule = null) {
        if (musicModule) this.musicModule = musicModule;
        this.render();
        this.initialized = true;
    }

    async _ensureAudioReady() {
        if (this.musicModule?.synth) {
            this.synth = this.musicModule.synth;
            this.soundEngine = this.musicModule.soundEngine;
        }
        if (!this.synth) {
            if (!this.soundEngine) this.soundEngine = new SoundEngine();
            if (!this.soundEngine.isInitialized) this.soundEngine.init();
            await this.soundEngine.start().catch(() => {});
            const ctx = this.soundEngine.audioContext;
            if (!ctx) return null;
            this.synth = new T13Synth(ctx, this.soundEngine.getBus('music'));
            await this.synth.instrumentEngine.init();
        }
        if (this.synth.ctx?.state === 'suspended') {
            await this.synth.ctx.resume().catch(() => {});
        }
        this._syncInstrumentOptions();
        return this.synth;
    }

    getActiveVoice() {
        if (!this.currentTrack.voices.length) {
            this.currentTrack.voices.push({
                id: 'v_lead', name: 'Lead Synth', role: 'lead', instrument: 'FM_Bell',
                volume: 0.85, pan: 0, reverbSend: 0.25, delaySend: 0.2, mute: false, solo: false,
                loopLength: this.currentTrack.totalSteps, sequence: []
            });
            this.activeVoiceIndex = 0;
        }
        if (this.activeVoiceIndex >= this.currentTrack.voices.length) {
            this.activeVoiceIndex = this.currentTrack.voices.length - 1;
        }
        return this.currentTrack.voices[this.activeVoiceIndex];
    }

    _getAvailableInstruments() {
        if (this.synth?.instrumentEngine?.instruments?.size) {
            return Array.from(this.synth.instrumentEngine.instruments.keys());
        }
        return [
            'FM_Bell', 'FM_Brass', 'FM_AlienLead',
            'Synth_SuperSaw', 'Synth_Acid303', 'Synth_Pad', 'Synth_SpacePad', 'Synth_Pluck', 'Synth_Lead', 'Synth_Accent', 'Synth_Organ',
            'Bass_Moog', 'Bass_Acid', 'Bass_Reese', 'Bass_Sub808', 'Bass_Pluck',
            'Piano', 'sine', 'saw', 'bell',
            'Drum_Kick', 'Drum_Snare', 'Drum_HiHat_Closed', 'Drum_Clap', 'Drum_Tom'
        ];
    }

    render() {
        if (typeof document === 'undefined') return;
        this.container = document.getElementById(this.containerId);
        if (!this.container) return;

        const modeOpts = Object.keys(MODE_INTERVALS)
            .map(m => `<option value="${m}" ${m === this.currentTrack.mode ? 'selected' : ''}>${m}</option>`)
            .join('');
        const rootOpts = NOTE_NAMES
            .map((n, idx) => `<option value="${idx}" ${idx === this.currentTrack.rootPitchClass ? 'selected' : ''}>${n}</option>`)
            .join('');
        const genreOpts = listTaxonomyTerms('genres')
            .filter(g => g.slug !== 'xp')
            .map(g => `<option value="${g.slug}" ${g.slug === this.selectedGenre ? 'selected' : ''}>${g.name}</option>`)
            .join('');
        const eraOpts = listTaxonomyTerms('eras')
            .map(e => `<option value="${e.slug}" ${e.slug === this.selectedEra ? 'selected' : ''}>${e.name}</option>`)
            .join('');
        const facetOpts = CANONICAL_FACETS
            .map(f => `<option value="${f}" ${f === this.selectedFacet ? 'selected' : ''}>${f}</option>`)
            .join('');

        this.container.innerHTML = `
            <div class="t13-daw-shell" style="display:flex; flex-direction:column; gap:10px; color:#f3ecd8; font-family:'Jura',sans-serif;">
                <!-- Transport & T13 Mode Header -->
                <div style="display:flex; flex-wrap:wrap; gap:8px; align-items:center; justify-content:space-between; background:linear-gradient(180deg,rgba(22,22,66,0.92),rgba(9,6,22,0.96)); border:2px ridge rgba(216,178,54,0.5); border-radius:6px; padding:8px 10px;">
                    <div style="display:flex; flex-wrap:wrap; gap:6px; align-items:center;">
                        <button type="button" class="btn" id="daw-play-btn">▶ Play</button>
                        <button type="button" class="btn btn-secondary" id="daw-stop-btn">◼ Stop</button>
                        <label style="font-size:11px; color:#b6aac8;">BPM <input type="number" id="daw-bpm" value="${this.currentTrack.bpm}" min="50" max="220" class="t13-input" style="width:58px; padding:3px 6px;"></label>
                        <label style="font-size:11px; color:#b6aac8;">Swing <input type="number" id="daw-swing" value="${Math.round((this.currentTrack.swing || 0) * 100)}" min="0" max="40" class="t13-input" style="width:50px; padding:3px 6px;">%</label>
                        <label style="font-size:11px; color:#b6aac8;">Bars
                            <select id="daw-measures" class="t13-select" style="padding:3px 6px;">
                                <option value="2" ${this.currentTrack.measures === 2 ? 'selected' : ''}>2 Bars</option>
                                <option value="4" ${this.currentTrack.measures === 4 ? 'selected' : ''}>4 Bars</option>
                                <option value="8" ${this.currentTrack.measures === 8 ? 'selected' : ''}>8 Bars</option>
                            </select>
                        </label>
                        <label style="font-size:11px; color:#b6aac8;">Root
                            <select id="daw-root" class="t13-select" style="padding:3px 6px;">${rootOpts}</select>
                        </label>
                        <label style="font-size:11px; color:#f2cf66;" title="Musical Mode (Scale is reserved for T13)">Mode
                            <select id="daw-mode" class="t13-select" style="padding:3px 6px;">${modeOpts}</select>
                        </label>
                        <label style="font-size:11px; color:#38e8ff; display:inline-flex; align-items:center; gap:3px;">
                            <input type="checkbox" id="daw-mode-lock" ${this.modeLocked ? 'checked' : ''}> Lock Mode
                        </label>
                    </div>
                    <div style="display:flex; flex-wrap:wrap; gap:6px; align-items:center;">
                        <input type="text" id="daw-track-name" value="${this.currentTrack.name}" class="t13-input" style="width:155px; padding:4px 7px;" title="Track Name">
                        <button type="button" class="btn btn-secondary" id="daw-export-wav-btn">Export .WAV</button>
                        <button type="button" class="btn btn-secondary" id="daw-export-json-btn">Export JSON</button>
                        <button type="button" class="btn" id="daw-save-pkg-btn">Save to Package</button>
                    </div>
                </div>

                <!-- Procedural T13 Composer Strip -->
                <div style="display:flex; flex-wrap:wrap; gap:8px; align-items:center; background:rgba(12,9,32,0.88); border:1px solid rgba(216,178,54,0.35); border-radius:6px; padding:7px 10px;">
                    <span style="color:#f2cf66; font-weight:700; font-size:12px;">T13 Procedural Co-Pilot:</span>
                    <select id="daw-gen-genre" class="t13-select" style="padding:3px 6px;" title="T13 Genre">${genreOpts}</select>
                    <select id="daw-gen-era" class="t13-select" style="padding:3px 6px;" title="T13 Era">${eraOpts}</select>
                    <select id="daw-gen-facet" class="t13-select" style="padding:3px 6px;" title="T13 Facet">${facetOpts}</select>
                    <label style="font-size:11px; color:#b6aac8;">Tension <input type="range" id="daw-gen-tension" min="0" max="10" value="${this.selectedTension}" style="width:70px; vertical-align:middle;"></label>
                    <button type="button" class="btn" id="daw-generate-btn">Generate Track</button>
                    <canvas id="daw-scope" width="160" height="28" style="margin-left:auto; background:#05030e; border:1px solid rgba(56,232,255,0.35); border-radius:4px;"></canvas>
                </div>

                <!-- 3-Column Studio Body: Track Mixer | Piano Roll | Synth Designer -->
                <div style="display:grid; grid-template-columns:255px 1fr 270px; gap:10px; min-height:430px;">
                    <!-- Left: Track Strip & Mixer -->
                    <div style="display:flex; flex-direction:column; gap:8px; background:rgba(10,7,26,0.92); border:1px solid rgba(216,178,54,0.32); border-radius:6px; padding:8px;">
                        <div style="display:flex; justify-content:space-between; align-items:center;">
                            <strong style="color:#f2cf66; font-size:12px;">Tracks &amp; Mixer</strong>
                            <button type="button" class="btn btn-secondary" id="daw-add-voice-btn" style="padding:2px 8px; font-size:11px;">+ Track</button>
                        </div>
                        <div id="daw-voice-list" style="display:flex; flex-direction:column; gap:6px; overflow-y:auto; max-height:240px;"></div>
                        <div style="border-top:1px solid rgba(216,178,54,0.22); padding-top:6px;">
                            <strong style="color:#38e8ff; font-size:11px;">Active Track Mix</strong>
                            <div id="daw-channel-strip" style="display:flex; flex-direction:column; gap:5px; margin-top:4px; font-size:11px;"></div>
                        </div>
                    </div>

                    <!-- Center: Interactive Mode-Locked Piano Roll -->
                    <div style="display:flex; flex-direction:column; gap:6px; background:rgba(7,5,18,0.95); border:1px solid rgba(216,178,54,0.32); border-radius:6px; padding:8px; overflow:hidden;">
                        <div style="display:flex; flex-wrap:wrap; gap:8px; align-items:center; justify-content:space-between; font-size:11px;">
                            <div>
                                <span style="color:#f2cf66; font-weight:700;" id="daw-active-voice-title"></span>
                                <span style="color:#b6aac8; margin-left:6px;" id="daw-playhead-readout">Step 0</span>
                            </div>
                            <div style="display:flex; gap:6px; align-items:center;">
                                <label>Len
                                    <select id="daw-note-len" class="t13-select" style="padding:2px 5px; font-size:11px;">
                                        <option value="1">1/16</option>
                                        <option value="2" selected>1/8</option>
                                        <option value="4">1/4</option>
                                        <option value="8">1/2</option>
                                    </select>
                                </label>
                                <label>Vel <input type="range" id="daw-note-vel" min="0.2" max="1" step="0.05" value="${this.noteVelocity}" style="width:65px; vertical-align:middle;"></label>
                                <button type="button" class="btn btn-secondary" id="daw-clear-voice-btn" style="padding:2px 8px; font-size:11px;">Clear Notes</button>
                            </div>
                        </div>
                        <div id="daw-piano-roll" style="flex:1; overflow:auto; position:relative; border:1px solid rgba(216,178,54,0.22); background:#05030d; min-height:360px;"></div>
                    </div>

                    <!-- Right: Synth Patch Designer & Mini Keyboard -->
                    <div style="display:flex; flex-direction:column; gap:7px; background:rgba(10,7,26,0.92); border:1px solid rgba(216,178,54,0.32); border-radius:6px; padding:8px; font-size:11px;">
                        <strong style="color:#f2cf66; font-size:12px;">Synth Patch Designer</strong>
                        <select id="daw-active-instrument" class="t13-select" style="width:100%;"></select>
                        <div style="display:grid; grid-template-columns:1fr 1fr; gap:6px;">
                            <label>Engine
                                <select id="daw-patch-type" class="t13-select" style="width:100%; padding:3px;">
                                    <option value="synth">Subtractive</option>
                                    <option value="fm">2-Op FM</option>
                                    <option value="additive">Additive</option>
                                </select>
                            </label>
                            <label>Waveform
                                <select id="daw-patch-osc" class="t13-select" style="width:100%; padding:3px;">
                                    <option value="sawtooth">Sawtooth</option>
                                    <option value="square">Square</option>
                                    <option value="triangle">Triangle</option>
                                    <option value="sine">Sine</option>
                                </select>
                            </label>
                            <label>Unison <input type="number" id="daw-patch-unison" min="1" max="5" value="2" class="t13-input" style="width:100%; padding:3px;"></label>
                            <label>Detune ¢ <input type="number" id="daw-patch-detune" min="0" max="50" value="14" class="t13-input" style="width:100%; padding:3px;"></label>
                            <label>FM Ratio <input type="number" id="daw-patch-fm-ratio" min="0.5" max="12" step="0.25" value="2" class="t13-input" style="width:100%; padding:3px;"></label>
                            <label>FM Index <input type="number" id="daw-patch-fm-index" min="0" max="600" step="10" value="180" class="t13-input" style="width:100%; padding:3px;"></label>
                            <label>Attack s <input type="number" id="daw-patch-attack" min="0.002" max="2" step="0.01" value="0.02" class="t13-input" style="width:100%; padding:3px;"></label>
                            <label>Release s <input type="number" id="daw-patch-release" min="0.02" max="3" step="0.02" value="0.25" class="t13-input" style="width:100%; padding:3px;"></label>
                            <label>Filter Hz <input type="number" id="daw-patch-cutoff" min="100" max="12000" step="50" value="1400" class="t13-input" style="width:100%; padding:3px;"></label>
                            <label>Env Depth <input type="number" id="daw-patch-fenv" min="0" max="6000" step="100" value="1600" class="t13-input" style="width:100%; padding:3px;"></label>
                        </div>
                        <div style="display:flex; gap:5px;">
                            <input type="text" id="daw-patch-name" placeholder="CustomPatch_1" class="t13-input" style="flex:1; padding:3px 6px;">
                            <button type="button" class="btn" id="daw-apply-patch-btn" style="padding:3px 8px;">Apply &amp; Save</button>
                        </div>
                        <div style="border-top:1px solid rgba(216,178,54,0.22); padding-top:5px;">
                            <div style="color:#b6aac8; margin-bottom:4px;">Audition Keyboard (Click to Play)</div>
                            <div id="daw-audition-keys" style="display:flex; gap:2px; height:36px;"></div>
                        </div>
                        <div id="daw-status-msg" style="color:#38e8ff; font-size:11px; min-height:16px;"></div>
                    </div>
                </div>
            </div>
        `;

        this._syncInstrumentOptions();
        this._bindEvents();
        this._refreshVoiceList();
        this._refreshChannelStrip();
        this._syncPatchDesignerFromVoice();
        this._renderAuditionKeys();
        this._renderPianoRoll();
    }

    _setStatus(msg) {
        const el = this.container?.querySelector('#daw-status-msg');
        if (el) el.textContent = msg;
    }

    _syncInstrumentOptions() {
        const sel = this.container?.querySelector('#daw-active-instrument');
        if (!sel) return;
        const activeInst = this.getActiveVoice()?.instrument || 'FM_Bell';
        const list = this._getAvailableInstruments();
        if (!list.includes(activeInst)) list.unshift(activeInst);
        sel.innerHTML = list.map(id => `<option value="${id}" ${id === activeInst ? 'selected' : ''}>${id}</option>`).join('');
    }

    _bindEvents() {
        const q = (id) => this.container.querySelector(id);

        q('#daw-play-btn').onclick = () => this.playTrack();
        q('#daw-stop-btn').onclick = () => this.stopSequence();
        q('#daw-add-voice-btn').onclick = () => this.addVoice();
        q('#daw-clear-voice-btn').onclick = () => {
            this.getActiveVoice().sequence = [];
            this._renderPianoRoll();
        };

        q('#daw-bpm').onchange = (e) => {
            this.currentTrack.bpm = Math.max(50, Math.min(220, Number(e.target.value) || 120));
            this.synth?.setAuxDelayTempo?.(this.currentTrack.bpm);
        };
        q('#daw-swing').onchange = (e) => {
            this.currentTrack.swing = Math.max(0, Math.min(0.4, (Number(e.target.value) || 0) / 100));
        };
        q('#daw-measures').onchange = (e) => {
            const m = Math.max(1, Math.min(8, Number(e.target.value) || 4));
            this.currentTrack.measures = m;
            this.currentTrack.totalSteps = m * 16;
            this.currentTrack.voices.forEach(v => { v.loopLength = m * 16; });
            this._renderPianoRoll();
        };
        q('#daw-root').onchange = (e) => {
            this.currentTrack.rootPitchClass = Number(e.target.value) || 0;
            this.currentTrack.rootNote = NOTE_NAMES[this.currentTrack.rootPitchClass];
            this._renderPianoRoll();
            this._renderAuditionKeys();
        };
        q('#daw-mode').onchange = (e) => {
            this.currentTrack.mode = e.target.value;
            this._renderPianoRoll();
            this._renderAuditionKeys();
        };
        q('#daw-mode-lock').onchange = (e) => {
            this.modeLocked = Boolean(e.target.checked);
            this._renderPianoRoll();
        };
        q('#daw-note-len').onchange = (e) => { this.noteDurationSteps = Number(e.target.value) || 2; };
        q('#daw-note-vel').oninput = (e) => { this.noteVelocity = Number(e.target.value) || 0.8; };

        q('#daw-active-instrument').onchange = (e) => {
            const v = this.getActiveVoice();
            v.instrument = e.target.value;
            this._refreshVoiceList();
            this._syncPatchDesignerFromVoice();
        };

        q('#daw-generate-btn').onclick = () => {
            this.selectedGenre = q('#daw-gen-genre').value;
            this.selectedEra = q('#daw-gen-era').value;
            this.selectedFacet = q('#daw-gen-facet').value;
            this.selectedTension = Number(q('#daw-gen-tension').value) || 5;
            const measures = Number(q('#daw-measures').value) || 4;
            const customName = q('#daw-track-name').value?.trim() || `t13_${this.selectedGenre}_${Date.now().toString(36).slice(-4)}`;

            this.currentTrack = generateStructuredTrack({
                name: customName,
                tags: { genres: [this.selectedGenre], eras: [this.selectedEra], facets: [this.selectedFacet] },
                measures,
                tension: this.selectedTension,
                seed: `${customName}:${Math.random().toString(36).slice(2, 7)}`
            });
            q('#daw-bpm').value = String(this.currentTrack.bpm);
            q('#daw-swing').value = String(Math.round((this.currentTrack.swing || 0) * 100));
            q('#daw-root').value = String(this.currentTrack.rootPitchClass);
            q('#daw-mode').value = this.currentTrack.mode;
            q('#daw-track-name').value = this.currentTrack.name;

            this.activeVoiceIndex = Math.min(2, this.currentTrack.voices.length - 1);
            this._syncInstrumentOptions();
            this._refreshVoiceList();
            this._refreshChannelStrip();
            this._syncPatchDesignerFromVoice();
            this._renderAuditionKeys();
            this._renderPianoRoll();
            this._setStatus(`Generated ${this.currentTrack.rootNote} ${this.currentTrack.mode} track (${this.currentTrack.bpm} BPM).`);
        };

        q('#daw-apply-patch-btn').onclick = async () => {
            await this._ensureAudioReady();
            const patchId = (q('#daw-patch-name').value || '').trim() || `Custom_${this.getActiveVoice().id}`;
            const pType = q('#daw-patch-type').value;
            const def = {
                type: pType,
                oscType: q('#daw-patch-osc').value,
                carrierType: q('#daw-patch-osc').value,
                modType: 'sine',
                modRatio: Number(q('#daw-patch-fm-ratio').value) || 2,
                modIndex: Number(q('#daw-patch-fm-index').value) || 180,
                unisonVoices: Math.max(1, Math.min(5, Number(q('#daw-patch-unison').value) || 1)),
                unisonDetuneCents: Number(q('#daw-patch-detune').value) || 0,
                envelope: 'sustained',
                attack: Number(q('#daw-patch-attack').value) || 0.02,
                decay: 0.25,
                sustain: 0.72,
                release: Number(q('#daw-patch-release').value) || 0.25,
                filterType: 'lowpass',
                filterFreq: Number(q('#daw-patch-cutoff').value) || 1400,
                filterQ: 2.2,
                filterEnvAmount: Number(q('#daw-patch-fenv').value) || 0,
                filterDecay: 0.25,
                partials: [
                    { freq: 1, amp: 1.0 },
                    { freq: 2, amp: 0.55 },
                    { freq: 3, amp: 0.35 },
                    { freq: 4, amp: 0.2 }
                ]
            };
            this.synth?.instrumentEngine?.defineInstrument(patchId, def);
            if (!this.currentTrack.synthPatches) this.currentTrack.synthPatches = {};
            this.currentTrack.synthPatches[patchId] = def;
            this.getActiveVoice().instrument = patchId;
            this._syncInstrumentOptions();
            this._refreshVoiceList();
            this._auditionNote(60 + (this.currentTrack.rootPitchClass || 0));
            this._setStatus(`Applied synth patch '${patchId}' (${pType}).`);
        };

        q('#daw-export-wav-btn').onclick = () => this.exportWav();
        q('#daw-export-json-btn').onclick = () => this.exportJson();
        q('#daw-save-pkg-btn').onclick = () => {
            this.currentTrack.name = q('#daw-track-name').value?.trim() || this.currentTrack.name;
            this.musicModule?.saveTrack?.(this.currentTrack.name, this.currentTrack);
            if (typeof this.onSaveToPackage === 'function') {
                this.onSaveToPackage(this.currentTrack);
                this._setStatus(`Saved '${this.currentTrack.name}' into Content Package.`);
            } else {
                this._setStatus(`Track '${this.currentTrack.name}' prepared.`);
            }
        };
    }

    _syncPatchDesignerFromVoice() {
        const instId = this.getActiveVoice()?.instrument;
        const inst = this.synth?.instrumentEngine?.instruments?.get(instId);
        if (!inst || !this.container) return;
        const q = (id) => this.container.querySelector(id);
        if (q('#daw-patch-type') && ['synth', 'fm', 'additive'].includes(inst.type)) q('#daw-patch-type').value = inst.type;
        if (q('#daw-patch-osc') && (inst.oscType || inst.carrierType)) q('#daw-patch-osc').value = inst.oscType || inst.carrierType;
        if (q('#daw-patch-unison')) q('#daw-patch-unison').value = String(inst.unisonVoices || 1);
        if (q('#daw-patch-detune')) q('#daw-patch-detune').value = String(inst.unisonDetuneCents || 0);
        if (q('#daw-patch-fm-ratio')) q('#daw-patch-fm-ratio').value = String(inst.modRatio || 2);
        if (q('#daw-patch-fm-index')) q('#daw-patch-fm-index').value = String(inst.modIndex || 180);
        if (q('#daw-patch-attack')) q('#daw-patch-attack').value = String(inst.attack || 0.02);
        if (q('#daw-patch-release')) q('#daw-patch-release').value = String(inst.release || 0.25);
        if (q('#daw-patch-cutoff')) q('#daw-patch-cutoff').value = String(inst.filterFreq || 1400);
        if (q('#daw-patch-fenv')) q('#daw-patch-fenv').value = String(inst.filterEnvAmount || 0);
    }

    _refreshVoiceList() {
        const list = this.container?.querySelector('#daw-voice-list');
        if (!list) return;
        list.innerHTML = '';
        this.currentTrack.voices.forEach((v, i) => {
            const row = document.createElement('div');
            const active = i === this.activeVoiceIndex;
            row.style.cssText = `display:flex; align-items:center; gap:5px; padding:5px 7px; border-radius:4px; cursor:pointer; border:1px solid ${active ? '#d8b236' : 'rgba(216,178,54,0.2)'}; background:${active ? 'rgba(216,178,54,0.16)' : 'rgba(18,14,42,0.85)'}; font-size:11px;`;
            row.innerHTML = `
                <div style="flex:1; min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">
                    <div style="font-weight:700; color:${active ? '#f2cf66' : '#f3ecd8'};">${v.name}</div>
                    <div style="font-size:10px; color:#b6aac8;">${v.instrument} (${v.sequence?.length || 0})</div>
                </div>
                <button type="button" data-act="mute" style="padding:1px 5px; font-size:10px; background:${v.mute ? '#991b1b' : '#1e1b3a'}; color:#f3ecd8; border:1px solid rgba(216,178,54,0.35); border-radius:3px; cursor:pointer;">M</button>
                <button type="button" data-act="solo" style="padding:1px 5px; font-size:10px; background:${v.solo ? '#b45309' : '#1e1b3a'}; color:#f3ecd8; border:1px solid rgba(216,178,54,0.35); border-radius:3px; cursor:pointer;">S</button>
                <button type="button" data-act="del" style="padding:1px 5px; font-size:10px; background:transparent; color:#f87171; border:none; cursor:pointer;">×</button>
            `;
            row.addEventListener('click', (e) => {
                const act = e.target?.getAttribute?.('data-act');
                if (act === 'mute') {
                    v.mute = !v.mute;
                    this.synth?.setChannelParams?.(v.id, { mute: v.mute });
                    this._refreshVoiceList();
                    return;
                }
                if (act === 'solo') {
                    v.solo = !v.solo;
                    this.synth?.setChannelParams?.(v.id, { solo: v.solo });
                    this._refreshVoiceList();
                    return;
                }
                if (act === 'del') {
                    if (this.currentTrack.voices.length > 1) {
                        this.currentTrack.voices.splice(i, 1);
                        if (this.activeVoiceIndex >= this.currentTrack.voices.length) {
                            this.activeVoiceIndex = this.currentTrack.voices.length - 1;
                        }
                        this._syncInstrumentOptions();
                        this._refreshVoiceList();
                        this._refreshChannelStrip();
                        this._renderPianoRoll();
                    }
                    return;
                }
                this.activeVoiceIndex = i;
                this._syncInstrumentOptions();
                this._refreshVoiceList();
                this._refreshChannelStrip();
                this._syncPatchDesignerFromVoice();
                this._renderPianoRoll();
            });
            list.appendChild(row);
        });
    }

    _refreshChannelStrip() {
        const strip = this.container?.querySelector('#daw-channel-strip');
        if (!strip) return;
        const v = this.getActiveVoice();
        strip.innerHTML = `
            <label style="display:flex; justify-content:space-between;"><span>Volume</span><span>${Math.round((v.volume ?? 0.8) * 100)}%</span></label>
            <input type="range" id="daw-ch-vol" min="0" max="1.2" step="0.02" value="${v.volume ?? 0.8}">
            <label style="display:flex; justify-content:space-between;"><span>Pan</span><span>${(v.pan ?? 0).toFixed(2)}</span></label>
            <input type="range" id="daw-ch-pan" min="-1" max="1" step="0.05" value="${v.pan ?? 0}">
            <label style="display:flex; justify-content:space-between;"><span>Reverb Send</span><span>${Math.round((v.reverbSend ?? 0.2) * 100)}%</span></label>
            <input type="range" id="daw-ch-rev" min="0" max="0.8" step="0.02" value="${v.reverbSend ?? 0.2}">
            <label style="display:flex; justify-content:space-between;"><span>Delay Send</span><span>${Math.round((v.delaySend ?? 0.1) * 100)}%</span></label>
            <input type="range" id="daw-ch-dly" min="0" max="0.8" step="0.02" value="${v.delaySend ?? 0.1}">
        `;
        const update = () => {
            v.volume = Number(strip.querySelector('#daw-ch-vol').value);
            v.pan = Number(strip.querySelector('#daw-ch-pan').value);
            v.reverbSend = Number(strip.querySelector('#daw-ch-rev').value);
            v.delaySend = Number(strip.querySelector('#daw-ch-dly').value);
            this.synth?.setChannelParams?.(v.id, {
                volume: v.volume,
                pan: v.pan,
                reverbSend: v.reverbSend,
                delaySend: v.delaySend
            });
        };
        strip.querySelectorAll('input').forEach(inp => inp.addEventListener('input', update));
    }

    addVoice() {
        const idx = this.currentTrack.voices.length + 1;
        this.currentTrack.voices.push({
            id: `v_track_${idx}_${Date.now().toString(36).slice(-3)}`,
            name: `Synth Track ${idx}`,
            role: 'lead',
            instrument: 'Synth_SuperSaw',
            volume: 0.8,
            pan: 0,
            reverbSend: 0.22,
            delaySend: 0.15,
            mute: false,
            solo: false,
            loopLength: this.currentTrack.totalSteps,
            sequence: []
        });
        this.activeVoiceIndex = this.currentTrack.voices.length - 1;
        this._syncInstrumentOptions();
        this._refreshVoiceList();
        this._refreshChannelStrip();
        this._renderPianoRoll();
    }

    _renderAuditionKeys() {
        const host = this.container?.querySelector('#daw-audition-keys');
        if (!host) return;
        host.innerHTML = '';
        const rootPc = this.currentTrack.rootPitchClass || 0;
        const mode = this.currentTrack.mode || 'Ionian';
        for (let m = 60; m <= 72; m++) {
            const inMode = isPitchClassInMode(m, rootPc, mode);
            const name = midiToNoteName(m);
            const sharp = name.includes('#');
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.textContent = name.replace(/\d+$/, '');
            btn.style.cssText = `flex:1; min-width:0; padding:0; font-size:9px; border-radius:3px; cursor:pointer; border:1px solid ${inMode ? '#d8b236' : 'rgba(216,178,54,0.2)'}; background:${sharp ? '#0b081a' : (inMode ? '#272052' : '#14102b')}; color:${inMode ? '#f2cf66' : '#7b7494'};`;
            btn.onclick = () => this._auditionNote(m);
            host.appendChild(btn);
        }
    }

    async _auditionNote(midi) {
        await this._ensureAudioReady();
        if (!this.synth) return;
        const v = this.getActiveVoice();
        const freq = midiToFreq(midi);
        this.synth.playNote(freq, this.synth.ctx.currentTime ?? 0, 0.35, 'Piano', 0, v.instrument, v.id, v.pan || 0, this.noteVelocity);
    }

    _renderPianoRoll() {
        const grid = this.container?.querySelector('#daw-piano-roll');
        if (!grid) return;
        const v = this.getActiveVoice();
        const titleEl = this.container.querySelector('#daw-active-voice-title');
        if (titleEl) titleEl.textContent = `${v.name} [${v.instrument}]`;

        const stepsPerMeasure = 16;
        const totalSteps = Math.max(16, Number(this.currentTrack.totalSteps) || (this.currentTrack.measures * stepsPerMeasure));
        const rootPc = this.currentTrack.rootPitchClass || 0;
        const mode = this.currentTrack.mode || 'Ionian';

        // Build pitch rows descending: C5 (72) -> C2 (36) or single row for Drum voices
        const rows = [];
        if (v.isDrum || String(v.instrument).startsWith('Drum_')) {
            rows.push({ midi: 36, label: v.instrument.replace('Drum_', ''), inMode: true });
        } else {
            for (let m = 72; m >= 36; m--) {
                const inMode = isPitchClassInMode(m, rootPc, mode);
                if (this.modeLocked && !inMode) continue;
                rows.push({ midi: m, label: midiToNoteName(m), inMode });
            }
        }

        const activeMap = new Map();
        for (const n of (v.sequence || [])) {
            const m = Number.isInteger(n.midi) ? n.midi : (v.isDrum ? 36 : Math.round(69 + 12 * Math.log2((n.freq || 261.63) / 440)));
            activeMap.set(`${n.step}:${m}`, n);
        }

        const rowH = v.isDrum ? 34 : 18;
        const colW = 22;
        const labelW = 46;
        grid.innerHTML = '';

        const canvas = document.createElement('div');
        canvas.style.cssText = `position:relative; width:${labelW + totalSteps * colW}px; height:${20 + rows.length * rowH}px;`;

        // Bar header
        const header = document.createElement('div');
        header.style.cssText = `position:sticky; top:0; z-index:4; height:20px; margin-left:${labelW}px; background:#0d0921; border-bottom:1px solid rgba(216,178,54,0.35); display:flex;`;
        for (let b = 0; b < totalSteps / 16; b++) {
            const barEl = document.createElement('div');
            barEl.style.cssText = `width:${16 * colW}px; font-size:10px; line-height:20px; padding-left:4px; color:#f2cf66; border-left:1px solid rgba(216,178,54,0.45); box-sizing:border-box;`;
            barEl.textContent = `Bar ${b + 1}`;
            header.appendChild(barEl);
        }
        canvas.appendChild(header);

        rows.forEach((row, rIdx) => {
            const topY = 20 + rIdx * rowH;
            const lbl = document.createElement('div');
            lbl.textContent = row.label;
            lbl.style.cssText = `position:absolute; left:0; top:${topY}px; width:${labelW}px; height:${rowH}px; line-height:${rowH}px; font-size:10px; text-align:right; padding-right:5px; box-sizing:border-box; border-bottom:1px solid rgba(216,178,54,0.12); background:${row.inMode ? '#141030' : '#090714'}; color:${row.inMode ? '#f2cf66' : '#7b7494'};`;
            canvas.appendChild(lbl);

            for (let s = 0; s < totalSteps; s++) {
                const cell = document.createElement('div');
                const noteAt = activeMap.get(`${s}:${row.midi}`);
                const isBar = s % 16 === 0;
                const isBeat = s % 4 === 0;
                const baseBg = isBar ? 'rgba(216,178,54,0.08)' : (isBeat ? 'rgba(56,232,255,0.04)' : (row.inMode ? 'rgba(18,14,40,0.85)' : 'rgba(8,6,18,0.85)'));
                cell.style.cssText = `position:absolute; left:${labelW + s * colW}px; top:${topY}px; width:${colW - 1}px; height:${rowH - 1}px; background:${noteAt ? '#38e8ff' : baseBg}; border-left:${isBar ? '1px solid rgba(216,178,54,0.45)' : '1px solid rgba(255,255,255,0.04)'}; border-bottom:1px solid rgba(255,255,255,0.04); cursor:pointer;`;
                cell.onclick = () => {
                    const idx = v.sequence.findIndex(n => n.step === s && (v.isDrum || n.midi === row.midi));
                    if (idx >= 0) {
                        v.sequence.splice(idx, 1);
                        cell.style.background = baseBg;
                    } else {
                        const stepSec = (60 / (this.currentTrack.bpm || 120)) / 4;
                        v.sequence.push({
                            step: s,
                            midi: row.midi,
                            note: row.label,
                            freq: midiToFreq(row.midi),
                            durationSteps: this.noteDurationSteps,
                            duration: Number((this.noteDurationSteps * stepSec).toFixed(4)),
                            velocity: this.noteVelocity
                        });
                        cell.style.background = '#38e8ff';
                        this._auditionNote(row.midi);
                    }
                    this._refreshVoiceList();
                };
                canvas.appendChild(cell);
            }
        });

        grid.appendChild(canvas);
    }

    async playTrack() {
        await this._ensureAudioReady();
        if (!this.synth) {
            this._setStatus('WebAudio unavailable in this environment.');
            return;
        }
        this.stopSequence(false);
        this.isPlaying = true;
        this.playheadStep = 0;

        this.synth.setAuxDelayTempo(this.currentTrack.bpm || 120);
        this.synth.pruneChannels(this.currentTrack.voices.map(v => v.id));
        this.currentTrack.voices.forEach(v => {
            this.synth.setChannelParams(v.id, {
                volume: v.volume ?? 0.85,
                pan: v.pan ?? 0,
                reverbSend: v.reverbSend ?? 0.2,
                delaySend: v.delaySend ?? 0.1,
                mute: Boolean(v.mute),
                solo: Boolean(v.solo)
            });
        });

        const stepTime = (60 / (this.currentTrack.bpm || 120)) / 4;
        const totalSteps = Math.max(16, Number(this.currentTrack.totalSteps) || ((this.currentTrack.measures || 4) * 16));
        let nextTime = this.synth.ctx.currentTime + 0.04;

        const tick = () => {
            if (!this.isPlaying) return;
            const now = this.synth.ctx.currentTime;
            while (nextTime < now + 0.25) {
                const s = this.playheadStep;
                const swing = Number(this.currentTrack.swing || 0);
                for (const v of this.currentTrack.voices) {
                    if (v.mute) continue;
                    const notes = (v.sequence || []).filter(n => n.step === s);
                    for (const n of notes) {
                        const freq = n.freq || midiToFreq(n.midi || 60);
                        const swingOffset = n.stepOffsetSec ?? ((s % 2 === 1) ? swing * stepTime : 0);
                        const dur = n.duration || ((n.durationSteps || 1) * stepTime);
                        this.synth.playNote(freq, nextTime + swingOffset, dur, 'Piano', 0, v.instrument, v.id, v.pan ?? 0, (n.velocity ?? 0.8) * (v.volume ?? 0.85));
                    }
                }
                const ph = this.container?.querySelector('#daw-playhead-readout');
                if (ph) ph.textContent = `Bar ${Math.floor(s / 16) + 1} · Step ${(s % 16) + 1}`;
                nextTime += stepTime;
                this.playheadStep = (this.playheadStep + 1) % totalSteps;
            }
            this._schedulerTimer = setTimeout(tick, 25);
        };
        tick();
        this._startScopeLoop();
        this._setStatus(`Playing '${this.currentTrack.name}' (${this.currentTrack.bpm} BPM)...`);
    }

    stopSequence(updateUi = true) {
        this.isPlaying = false;
        if (this._schedulerTimer) {
            clearTimeout(this._schedulerTimer);
            this._schedulerTimer = null;
        }
        if (this._meterFrameId) {
            cancelAnimationFrame(this._meterFrameId);
            this._meterFrameId = null;
        }
        this.synth?.stopAll?.(false);
        if (updateUi) this._setStatus('Stopped.');
    }

    _startScopeLoop() {
        const canvas = this.container?.querySelector('#daw-scope');
        const analyser = this.soundEngine?.buses?.get('music')?.analyser || this.synth?.channels?.values()?.next()?.value?.analyser;
        if (!canvas || !analyser?.getByteTimeDomainData) return;
        const ctx = canvas.getContext('2d');
        const data = new Uint8Array(analyser.frequencyBinCount || 128);
        const draw = () => {
            if (!this.isPlaying) return;
            analyser.getByteTimeDomainData(data);
            ctx.fillStyle = '#05030e';
            ctx.fillRect(0, 0, canvas.width, canvas.height);
            ctx.strokeStyle = '#38e8ff';
            ctx.lineWidth = 1.5;
            ctx.beginPath();
            for (let i = 0; i < data.length; i++) {
                const x = (i / data.length) * canvas.width;
                const y = (data[i] / 255) * canvas.height;
                if (i === 0) ctx.moveTo(x, y);
                else ctx.lineTo(x, y);
            }
            ctx.stroke();
            this._meterFrameId = requestAnimationFrame(draw);
        };
        draw();
    }

    exportWav() {
        const pcm = renderTrackToPCM(this.currentTrack, { sampleRate: 22050 });
        const wavBytes = encodeWavFromPCM(pcm.left, pcm.right, pcm.sampleRate);
        if (typeof Blob !== 'undefined' && typeof URL !== 'undefined' && typeof document !== 'undefined') {
            const blob = new Blob([wavBytes], { type: 'audio/wav' });
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = `${this.currentTrack.name || 't13-track'}.wav`;
            a.click();
            setTimeout(() => URL.revokeObjectURL(url), 1000);
        }
        this._setStatus(`Rendered ${pcm.durationSec.toFixed(1)}s WAV (${Math.round(wavBytes.byteLength / 1024)} KB).`);
        return wavBytes;
    }

    exportJson() {
        const raw = JSON.stringify(this.currentTrack, null, 2);
        if (typeof Blob !== 'undefined' && typeof URL !== 'undefined' && typeof document !== 'undefined') {
            const blob = new Blob([raw], { type: 'application/json' });
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = `${this.currentTrack.name || 't13-track'}.json`;
            a.click();
            setTimeout(() => URL.revokeObjectURL(url), 1000);
        }
        this._setStatus('Exported DAW track JSON.');
        return raw;
    }
}

export default MusicEditorUI;
