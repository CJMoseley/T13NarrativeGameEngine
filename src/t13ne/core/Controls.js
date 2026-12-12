import Logger from './Logger.js';
import { EventBus } from './EventBus.js';

/**
 * Canonical catalog of all remappable actions across T13 Engine scenes and Wormhole Racers.
 * Unified actions control both 1st-person and 3rd-person perspectives identically across
 * 'interior' and 'flight' contexts.
 */
export const DEFAULT_CONTROL_ACTIONS = Object.freeze({
    // --- Locomotion & Flight (Unified 1st/3rd Person) ---
    MOVE_FORWARD: Object.freeze({
        id: 'MOVE_FORWARD',
        category: 'Locomotion & Flight',
        label: 'Move Forward / Thrust / Roll Accel',
        diegeticLabel: 'Drive Thrust / Move Forward',
        primary: 'KeyW',
        secondary: 'ArrowUp',
        gamepad: 'gamepad_axis_1_neg',
        legacySchemes: Object.freeze([
            ['flight_air', 'THRUST'],
            ['rolling_mode', 'ACCEL_ROLL']
        ])
    }),
    BRAKE_BACKWARD: Object.freeze({
        id: 'BRAKE_BACKWARD',
        category: 'Locomotion & Flight',
        label: 'Brake / Move Backward',
        diegeticLabel: 'Brake / Move Backward',
        primary: 'KeyS',
        secondary: 'ArrowDown',
        gamepad: 'gamepad_axis_1_pos',
        legacySchemes: Object.freeze([
            ['flight_air', 'BRAKE'],
            ['rolling_mode', 'BRAKE'],
            ['galaxy', 'BRAKE']
        ])
    }),
    STEER_LEFT: Object.freeze({
        id: 'STEER_LEFT',
        category: 'Locomotion & Flight',
        label: 'Strafe Left / Roll Counter-Clockwise',
        diegeticLabel: 'Strafe / Roll Left',
        primary: 'KeyA',
        secondary: 'ArrowLeft',
        gamepad: 'gamepad_axis_0_neg',
        legacySchemes: Object.freeze([
            ['flight_air', 'STEER_LEFT'],
            ['rolling_mode', 'STEER_LEFT'],
            ['sliding_mode', 'STEER_LEFT']
        ])
    }),
    STEER_RIGHT: Object.freeze({
        id: 'STEER_RIGHT',
        category: 'Locomotion & Flight',
        label: 'Strafe Right / Roll Clockwise',
        diegeticLabel: 'Strafe / Roll Right',
        primary: 'KeyD',
        secondary: 'ArrowRight',
        gamepad: 'gamepad_axis_0_pos',
        legacySchemes: Object.freeze([
            ['flight_air', 'STEER_RIGHT'],
            ['rolling_mode', 'STEER_RIGHT'],
            ['sliding_mode', 'STEER_RIGHT']
        ])
    }),
    SLIDE_JUMP: Object.freeze({
        id: 'SLIDE_JUMP',
        category: 'Locomotion & Flight',
        label: 'Hold to Slide / Release to Jump Up',
        diegeticLabel: 'Shield Slide (Hold) / Jump Up (Release)',
        primary: 'Space',
        secondary: null,
        gamepad: 'gamepad_button_0',
        legacySchemes: Object.freeze([
            ['rolling_mode', 'SLIDE'],
            ['sliding_mode', 'JUMP'],
            ['flight_air', 'BOOST']
        ])
    }),
    PITCH_UP: Object.freeze({
        id: 'PITCH_UP',
        category: 'Locomotion & Flight',
        label: 'Pitch Up / Look Up',
        diegeticLabel: 'Pitch Up / Ascend',
        primary: 'KeyR',
        secondary: null,
        gamepad: 'gamepad_axis_3_neg',
        legacySchemes: Object.freeze([['flight_air', 'PITCH_UP']])
    }),
    PITCH_DOWN: Object.freeze({
        id: 'PITCH_DOWN',
        category: 'Locomotion & Flight',
        label: 'Pitch Down / Look Down',
        diegeticLabel: 'Pitch Down / Descend',
        primary: 'KeyF',
        secondary: null,
        gamepad: 'gamepad_axis_3_pos',
        legacySchemes: Object.freeze([['flight_air', 'PITCH_DOWN']])
    }),
    SPRINT_BOOST: Object.freeze({
        id: 'SPRINT_BOOST',
        category: 'Locomotion & Flight',
        label: 'Sprint / Overdrive Surge',
        diegeticLabel: 'Sprint / Drive Surge',
        primary: 'ShiftLeft',
        secondary: 'ShiftRight',
        gamepad: 'gamepad_button_1',
        legacySchemes: Object.freeze([['flight_air', 'OVERDRIVE']])
    }),
    INTERACT: Object.freeze({
        id: 'INTERACT',
        category: 'Locomotion & Flight',
        label: 'Interact / Station Action',
        diegeticLabel: 'Interact / Operate Console',
        primary: 'KeyE',
        secondary: 'Enter',
        gamepad: 'gamepad_button_2',
        legacySchemes: Object.freeze([['ui', 'INTERACT']])
    }),

    // --- Harmonics, Shields & Combat ---
    RETUNE_UP: Object.freeze({
        id: 'RETUNE_UP',
        category: 'Harmonics & Combat',
        label: 'Retune Shield Harmonic Up',
        diegeticLabel: 'Step Shield Harmonic Up',
        primary: 'BracketRight',
        secondary: 'Equal',
        gamepad: 'gamepad_button_5',
        legacySchemes: Object.freeze([['rolling_mode', 'RETUNE_UP']])
    }),
    RETUNE_DOWN: Object.freeze({
        id: 'RETUNE_DOWN',
        category: 'Harmonics & Combat',
        label: 'Retune Shield Harmonic Down',
        diegeticLabel: 'Step Shield Harmonic Down',
        primary: 'BracketLeft',
        secondary: 'Minus',
        gamepad: 'gamepad_button_4',
        legacySchemes: Object.freeze([['rolling_mode', 'RETUNE_DOWN']])
    }),
    RETUNE_SEMITONE_UP: Object.freeze({
        id: 'RETUNE_SEMITONE_UP',
        category: 'Harmonics & Combat',
        label: 'Retune Semitone Up',
        diegeticLabel: 'Step Semitone Up',
        primary: 'KeyE',
        secondary: null,
        gamepad: 'gamepad_button_16',
        legacySchemes: Object.freeze([['rolling_mode', 'RETUNE_SEMITONE_UP']])
    }),
    RETUNE_SEMITONE_DOWN: Object.freeze({
        id: 'RETUNE_SEMITONE_DOWN',
        category: 'Harmonics & Combat',
        label: 'Retune Semitone Down',
        diegeticLabel: 'Step Semitone Down',
        primary: 'KeyQ',
        secondary: null,
        gamepad: 'gamepad_button_17',
        legacySchemes: Object.freeze([['rolling_mode', 'RETUNE_SEMITONE_DOWN']])
    }),
    RETUNE_FIFTH_UP: Object.freeze({
        id: 'RETUNE_FIFTH_UP',
        category: 'Harmonics & Combat',
        label: 'Retune Circle of Fifths Up',
        diegeticLabel: 'Step Fifth Up (+5th)',
        primary: 'ShiftLeft',
        secondary: 'ShiftRight',
        gamepad: 'gamepad_button_18',
        legacySchemes: Object.freeze([['rolling_mode', 'RETUNE_FIFTH_UP']])
    }),
    RETUNE_FIFTH_DOWN: Object.freeze({
        id: 'RETUNE_FIFTH_DOWN',
        category: 'Harmonics & Combat',
        label: 'Retune Circle of Fifths Down',
        diegeticLabel: 'Step Fifth Down (-5th)',
        primary: 'ControlLeft',
        secondary: 'ControlRight',
        gamepad: 'gamepad_button_19',
        legacySchemes: Object.freeze([['rolling_mode', 'RETUNE_FIFTH_DOWN']])
    }),
    SHIELD_DISTORTION: Object.freeze({
        id: 'SHIELD_DISTORTION',
        category: 'Harmonics & Combat',
        label: 'Shield Distortion',
        diegeticLabel: 'Shield Distortion',
        primary: 'KeyZ',
        secondary: 'Backslash',
        gamepad: 'gamepad_button_20',
        legacySchemes: Object.freeze([['rolling_mode', 'DISTORTION']])
    }),
    SHIELD_TUNE_CYCLE: Object.freeze({
        id: 'SHIELD_TUNE_CYCLE',
        category: 'Harmonics & Combat',
        label: 'Cycle Mutual Shield Tuning',
        diegeticLabel: 'Cycle Shield Tuning (Neutral/Attract/Repel)',
        primary: 'KeyT',
        secondary: null,
        gamepad: 'gamepad_button_6',
        legacySchemes: Object.freeze([['combat', 'SHIELD_TUNE_CYCLE']])
    }),
    POUND_SHIELD: Object.freeze({
        id: 'POUND_SHIELD',
        category: 'Harmonics & Combat',
        label: 'Pounding Shield Slam / Pulse Discharge',
        diegeticLabel: 'Shield Slam / Pulse',
        primary: 'KeyG',
        secondary: null,
        gamepad: 'gamepad_button_11',
        legacySchemes: Object.freeze([['combat', 'POUND_SHIELD']])
    }),
    FIRE_WEAPON: Object.freeze({
        id: 'FIRE_WEAPON',
        category: 'Harmonics & Combat',
        label: 'Fire Primary Weapon / Ordinance',
        diegeticLabel: 'Fire Primary Weapon',
        primary: 'mouse0',
        secondary: 'KeyX',
        gamepad: 'gamepad_button_7',
        legacySchemes: Object.freeze([['combat', 'FIRE_WEAPON']])
    }),
    VORTEX_HACK: Object.freeze({
        id: 'VORTEX_HACK',
        category: 'Harmonics & Combat',
        label: 'Trigger Vortex Manipulator Hack',
        diegeticLabel: 'Vortex Disruptor Injection',
        primary: 'KeyH',
        secondary: null,
        gamepad: 'gamepad_button_12',
        legacySchemes: Object.freeze([['combat', 'VORTEX_HACK']])
    }),
    MICRO_CHRONO_ANCHOR: Object.freeze({
        id: 'MICRO_CHRONO_ANCHOR',
        category: 'Harmonics & Combat',
        label: 'Deploy Micro-Chrono / Slip Anchor',
        diegeticLabel: 'Slip-Phase Anchor Return',
        primary: 'KeyZ',
        secondary: null,
        gamepad: 'gamepad_button_14',
        legacySchemes: Object.freeze([['combat', 'MICRO_CHRONO_ANCHOR']])
    }),
    CREW_STATION_NEXT: Object.freeze({
        id: 'CREW_STATION_NEXT',
        category: 'Harmonics & Combat',
        label: 'Cycle Crew Station',
        diegeticLabel: 'Cycle Crew Console',
        primary: 'Tab',
        secondary: null,
        gamepad: 'gamepad_button_8',
        legacySchemes: Object.freeze([['crew', 'NEXT_STATION']])
    }),
    SCOOP_TOGGLE: Object.freeze({
        id: 'SCOOP_TOGGLE',
        category: 'Harmonics & Combat',
        label: 'Toggle Molecular / Dark Matter Scoop',
        diegeticLabel: 'Toggle Molecular / Dark Matter Scoop',
        primary: 'KeyQ',
        secondary: null,
        gamepad: 'gamepad_button_10',
        legacySchemes: Object.freeze([['flight_air', 'SCOOP']])
    }),
    TOGGLE_MAG_BOOTS: Object.freeze({
        id: 'TOGGLE_MAG_BOOTS',
        category: 'Locomotion & Flight',
        label: 'Toggle Mag Boots & Gloves',
        diegeticLabel: 'Toggle Mag Boots & Gloves',
        primary: 'KeyM',
        secondary: null,
        gamepad: 'gamepad_button_13',
        legacySchemes: Object.freeze([['interior', 'MAG_BOOTS']])
    }),

    // --- Camera, Comms & System ---
    TOGGLE_PERSPECTIVE: Object.freeze({
        id: 'TOGGLE_PERSPECTIVE',
        category: 'Camera, Comms & System',
        label: 'Toggle 1st / 3rd Person Perspective',
        diegeticLabel: 'Toggle 1st / 3rd Person Camera',
        primary: 'KeyV',
        secondary: null,
        gamepad: 'gamepad_button_3',
        legacySchemes: Object.freeze([['camera', 'TOGGLE_PERSPECTIVE']])
    }),
    TOGGLE_COMMS: Object.freeze({
        id: 'TOGGLE_COMMS',
        category: 'Camera, Comms & System',
        label: 'Open / Close Comms Window',
        diegeticLabel: 'Toggle Comms Window',
        primary: 'KeyC',
        secondary: null,
        gamepad: 'gamepad_button_15',
        legacySchemes: Object.freeze([['comms', 'TOGGLE_COMMS']])
    }),
    VOIP_PTT: Object.freeze({
        id: 'VOIP_PTT',
        category: 'Camera, Comms & System',
        label: 'VOIP Push-to-Talk',
        diegeticLabel: 'Squad Mic Push-to-Talk',
        primary: 'KeyP',
        secondary: null,
        gamepad: null,
        legacySchemes: Object.freeze([['comms', 'VOIP_PTT']])
    }),
    PAUSE_MENU: Object.freeze({
        id: 'PAUSE_MENU',
        category: 'Camera, Comms & System',
        label: 'Pause / Settings Menu',
        diegeticLabel: 'Pause / Menu',
        primary: 'Escape',
        secondary: null,
        gamepad: 'gamepad_button_9',
        legacySchemes: Object.freeze([['system_actions', 'PAUSE_MENU']])
    }),
    DEBUG_TOGGLE: Object.freeze({
        id: 'DEBUG_TOGGLE',
        category: 'Camera, Comms & System',
        label: 'Toggle Debug Telemetry Overlays',
        diegeticLabel: 'Toggle Diagnostic HUD',
        primary: 'Backquote',
        secondary: 'F3',
        gamepad: null,
        legacySchemes: Object.freeze([['system_actions', 'DEBUG_TOGGLE']])
    })
});

export const CONTROL_ACTION_IDS = Object.freeze(Object.keys(DEFAULT_CONTROL_ACTIONS));

const CODE_TO_LEGACY_KEY = Object.freeze({
    Space: 'space',
    Enter: 'enter',
    Escape: 'escape',
    Tab: 'tab',
    ShiftLeft: 'shift',
    ShiftRight: 'shift',
    ControlLeft: 'control',
    ControlRight: 'control',
    BracketLeft: '[',
    BracketRight: ']',
    Equal: '=',
    Minus: '-',
    Backquote: '`',
    ArrowUp: 'arrowup',
    ArrowDown: 'arrowdown',
    ArrowLeft: 'arrowleft',
    ArrowRight: 'arrowright'
});

const LEGACY_TO_CODE = Object.freeze({
    ' ': 'Space',
    space: 'Space',
    w: 'KeyW',
    a: 'KeyA',
    s: 'KeyS',
    d: 'KeyD',
    r: 'KeyR',
    f: 'KeyF',
    e: 'KeyE',
    v: 'KeyV',
    c: 'KeyC',
    p: 'KeyP',
    t: 'KeyT',
    g: 'KeyG',
    x: 'KeyX',
    h: 'KeyH',
    z: 'KeyZ',
    '[': 'BracketLeft',
    ']': 'BracketRight',
    '=': 'Equal',
    '-': 'Minus',
    '`': 'Backquote',
    '@': 'Backquote',
    '£': 'F3',
    escape: 'Escape',
    enter: 'Enter',
    tab: 'Tab',
    shift: 'ShiftLeft',
    arrowup: 'ArrowUp',
    arrowdown: 'ArrowDown',
    arrowleft: 'ArrowLeft',
    arrowright: 'ArrowRight'
});

/**
 * Normalizes any key string, DOM event code, mouse identifier, or gamepad binding into a canonical form.
 */
export function normalizeBindingCode(raw) {
    if (raw === null || raw === undefined) return null;
    const str = String(raw).trim();
    if (!str) return null;
    if (str.startsWith('mouse') || str.startsWith('gamepad_')) return str.toLowerCase();
    const lower = str.toLowerCase();
    if (LEGACY_TO_CODE[lower]) return LEGACY_TO_CODE[lower];
    if (/^key[a-z]$/i.test(str)) return `Key${str.slice(3).toUpperCase()}`;
    if (/^digit\d$/i.test(str)) return `Digit${str.slice(5)}`;
    if (/^[a-z]$/i.test(str)) return `Key${str.toUpperCase()}`;
    if (/^\d$/.test(str)) return `Digit${str}`;
    if (/^f\d{1,2}$/i.test(str)) return str.toUpperCase();
    return str;
}

/**
 * Converts a canonical binding code back to a legacy lowercase key token (used by BasicPhysicsEngine.keys).
 */
export function bindingToLegacyKey(bindingCode) {
    const norm = normalizeBindingCode(bindingCode);
    if (!norm) return null;
    if (norm.startsWith('mouse') || norm.startsWith('gamepad_')) return norm;
    if (CODE_TO_LEGACY_KEY[norm]) return CODE_TO_LEGACY_KEY[norm];
    if (norm.startsWith('Key') && norm.length === 4) return norm.slice(3).toLowerCase();
    if (norm.startsWith('Digit') && norm.length === 6) return norm.slice(5);
    return norm.toLowerCase();
}

const GAMEPAD_BUTTON_LABELS = Object.freeze({
    10: 'GP L3',
    11: 'GP R3',
    12: 'GP D-Up',
    13: 'GP D-Down',
    14: 'GP D-Left',
    15: 'GP D-Right'
});

export function formatBindingDisplay(bindingCode) {
    if (!bindingCode) return 'Unbound';
    if (bindingCode === 'Space') return '<SPACE>';
    if (bindingCode.startsWith('Key') && bindingCode.length === 4) return bindingCode.slice(3);
    if (bindingCode.startsWith('Digit') && bindingCode.length === 6) return bindingCode.slice(5);
    if (bindingCode.startsWith('mouse')) {
        const idx = bindingCode.slice(5);
        return idx === '0' ? 'Mouse Left' : idx === '1' ? 'Mouse Middle' : idx === '2' ? 'Mouse Right' : `Mouse ${idx}`;
    }
    if (bindingCode.startsWith('gamepad_button_')) {
        const btnIdx = parseInt(bindingCode.slice('gamepad_button_'.length), 10);
        if (GAMEPAD_BUTTON_LABELS[btnIdx]) return GAMEPAD_BUTTON_LABELS[btnIdx];
        return `Pad Btn ${btnIdx}`;
    }
    if (bindingCode.startsWith('gamepad_')) {
        return bindingCode.replace('gamepad_axis_', 'Pad Axis ');
    }
    return bindingCode;
}

/**
 * Manages remappable Keyboard, Mouse, and Gamepad controls across T13 Engine and Wormhole Racers.
 * Supports configurable bindings, conflict detection/resolution, live key capture, settings persistence,
 * and backwards-compatible scheme queries.
 */
export class ControlsManager {
    constructor() {
        this.schemes = {};
        this.actions = {};
        this._isLoaded = false;
        this.keyboardState = {};
        this.mouseState = {
            mouse0: false, // Left click
            mouse1: false, // Middle click
            mouse2: false, // Right click
            movementX: 0,
            movementY: 0,
            wheelDelta: 0
        };
        this.gamepadState = {
            axes: [0, 0, 0, 0], // Left Stick X/Y, Right Stick X/Y
            buttons: {}, // Map of button index to boolean
            connected: false,
            id: null,
            index: null
        };
        this.config = {
            gamepadDeadzone: 0.15,
            mouseSensitivity: 1.0,
            invertX: false,
            invertY: false
        };
        this.lockingEnabled = false; // Disabled by default for menus
        this._captureSession = null;

        this._initDefaultActions();
        this._syncLegacySchemesFromActions();
        this.initMouseListeners();
        this.initKeyboardListeners();
    }

    _initDefaultActions() {
        this.actions = {};
        for (const [id, def] of Object.entries(DEFAULT_CONTROL_ACTIONS)) {
            this.actions[id] = {
                ...def,
                primary: def.primary,
                secondary: def.secondary,
                gamepad: def.gamepad
            };
        }
    }

    /**
     * Keeps legacy `this.schemes` synchronized with `this.actions` so existing callers
     * (`Controls.isPressed(keys, 'flight_air', 'THRUST')`, etc.) honor user rebinds automatically.
     */
    _syncLegacySchemesFromActions() {
        for (const def of Object.values(this.actions)) {
            if (!Array.isArray(def.legacySchemes)) continue;
            for (const [schemeName, actionName] of def.legacySchemes) {
                if (!this.schemes[schemeName]) this.schemes[schemeName] = {};
                const prev = this.schemes[schemeName][actionName] || {};
                this.schemes[schemeName][actionName] = {
                    ...prev,
                    actionId: def.id,
                    key: bindingToLegacyKey(def.primary),
                    alt_key: bindingToLegacyKey(def.secondary),
                    gamepad: def.gamepad,
                    label: def.diegeticLabel || def.label,
                    display: formatBindingDisplay(def.primary)
                };
            }
        }
    }

    setLockingEnabled(enabled) {
        this.lockingEnabled = Boolean(enabled);
        if (!this.lockingEnabled && typeof document !== 'undefined' && document.pointerLockElement) {
            document.exitPointerLock?.();
        }
    }

    initKeyboardListeners() {
        if (typeof window === 'undefined' || typeof window.addEventListener !== 'function') return;
        window.addEventListener('keydown', (e) => {
            if (this._captureSession && this._handleCaptureKey(e)) {
                return;
            }
            const code = normalizeBindingCode(e.code || e.key);
            const legacy = bindingToLegacyKey(code);
            if (code) this.keyboardState[code] = true;
            if (legacy) this.keyboardState[legacy] = true;
            if (e.key) this.keyboardState[String(e.key).toLowerCase()] = true;
        });
        window.addEventListener('keyup', (e) => {
            const code = normalizeBindingCode(e.code || e.key);
            const legacy = bindingToLegacyKey(code);
            if (code) this.keyboardState[code] = false;
            if (legacy) this.keyboardState[legacy] = false;
            if (e.key) this.keyboardState[String(e.key).toLowerCase()] = false;
        });
        window.addEventListener('blur', () => {
            this.keyboardState = {};
            this.mouseState.mouse0 = false;
            this.mouseState.mouse1 = false;
            this.mouseState.mouse2 = false;
        });
    }

    initMouseListeners() {
        if (typeof window === 'undefined' || typeof window.addEventListener !== 'function') return;
        window.addEventListener('mousedown', (e) => {
            const key = `mouse${e.button}`;
            if (this._captureSession) {
                this._completeCapture(key);
                return;
            }
            if (this.mouseState[key] !== undefined) this.mouseState[key] = true;

            if (this.lockingEnabled) {
                if (!document.pointerLockElement && e.button === 0) {
                    const canvas = document.querySelector('canvas');
                    if (canvas && e.target === canvas) {
                        canvas.requestPointerLock?.();
                    }
                } else if (document.pointerLockElement && e.button === 2) {
                    document.exitPointerLock?.();
                }
            }
        });
        window.addEventListener('mouseup', (e) => {
            const key = `mouse${e.button}`;
            if (this.mouseState[key] !== undefined) this.mouseState[key] = false;
        });
        window.addEventListener('mousemove', (e) => {
            this.mouseState.movementX += e.movementX || 0;
            this.mouseState.movementY += e.movementY || 0;
        });
        window.addEventListener('wheel', (e) => {
            this.mouseState.wheelDelta += e.deltaY || 0;
        });
        window.addEventListener('contextmenu', (e) => {
            if (this.lockingEnabled || e.target?.tagName === 'CANVAS') {
                e.preventDefault();
            }
        });
    }

    /**
     * Resets mouse deltas after they've been consumed.
     */
    consumeMouseMovement() {
        const sens = Number(this.config.mouseSensitivity) || 1.0;
        const deltas = {
            x: this.mouseState.movementX * sens * (this.config.invertX ? -1 : 1),
            y: this.mouseState.movementY * sens * (this.config.invertY ? -1 : 1),
            wheel: this.mouseState.wheelDelta
        };
        this.mouseState.movementX = 0;
        this.mouseState.movementY = 0;
        this.mouseState.wheelDelta = 0;
        return deltas;
    }

    /**
     * Polls connected gamepads and updates internal state.
     * Also fulfills active gamepad capture sessions.
     */
    update() {
        const gamepads = typeof navigator !== 'undefined' && navigator.getGamepads ? navigator.getGamepads() : [];
        let found = false;
        for (let i = 0; i < gamepads.length; i++) {
            const gp = gamepads[i];
            if (gp) {
                found = true;
                this.gamepadState.connected = true;
                this.gamepadState.id = gp.id || `Gamepad ${i}`;
                this.gamepadState.index = i;
                this.gamepadState.axes = gp.axes;
                for (let b = 0; b < gp.buttons.length; b++) {
                    const pressed = Boolean(gp.buttons[b].pressed);
                    if (pressed && this._captureSession && this._captureSession.slot === 'gamepad' && !this.gamepadState.buttons[b]) {
                        this._completeCapture(`gamepad_button_${b}`);
                    }
                    this.gamepadState.buttons[b] = pressed;
                }
                break;
            }
        }
        if (!found) {
            this.gamepadState.connected = false;
            this.gamepadState.id = null;
            this.gamepadState.index = null;
        }
    }

    /**
     * Returns metadata about the active connected gamepad, if any.
     */
    getConnectedGamepadInfo() {
        return {
            connected: Boolean(this.gamepadState.connected),
            id: this.gamepadState.id || null,
            index: this.gamepadState.index ?? null
        };
    }

    /**
     * Loads base schemes from /data/controls.json (optional fallback/augmentation in browser).
     */
    async load() {
        const funcName = 'ControlsManager.load';
        Logger.start(funcName);
        if (this._isLoaded) return;

        try {
            if (typeof fetch !== 'function') {
                this._isLoaded = true;
                return;
            }
            const response = await fetch('/data/controls.json');
            if (!response.ok) throw new Error(`Failed to load controls.json: ${response.status}`);

            const data = await response.json();
            if (data.schemes) {
                for (const [schemeName, schemeVal] of Object.entries(data.schemes)) {
                    this.schemes[schemeName] = { ...(this.schemes[schemeName] || {}), ...schemeVal };
                }
                this._syncLegacySchemesFromActions();
            }

            this._isLoaded = true;
            Logger.message('ControlsManager: Controls loaded successfully.');
        } catch (error) {
            Logger.error('ControlsManager: Error loading controls', error);
        }
        Logger.end(funcName);
    }

    setOptions({ gamepadDeadzone, mouseSensitivity, invertX, invertY } = {}) {
        if (Number.isFinite(Number(gamepadDeadzone))) {
            this.config.gamepadDeadzone = Math.min(0.6, Math.max(0.02, Number(gamepadDeadzone)));
        }
        if (Number.isFinite(Number(mouseSensitivity))) {
            this.config.mouseSensitivity = Math.min(5.0, Math.max(0.1, Number(mouseSensitivity)));
        }
        if (invertX !== undefined) this.config.invertX = Boolean(invertX);
        if (invertY !== undefined) this.config.invertY = Boolean(invertY);
        return { ...this.config };
    }

    getActionDefinitions({ diegetic = false } = {}) {
        return CONTROL_ACTION_IDS.map((id) => {
            const act = this.actions[id];
            return {
                id: act.id,
                category: act.category,
                label: diegetic ? act.diegeticLabel : act.label,
                primary: act.primary,
                secondary: act.secondary,
                gamepad: act.gamepad,
                primaryDisplay: formatBindingDisplay(act.primary),
                secondaryDisplay: formatBindingDisplay(act.secondary),
                gamepadDisplay: formatBindingDisplay(act.gamepad)
            };
        });
    }

    getBinding(actionId) {
        const act = this.actions[actionId];
        if (!act) return null;
        return {
            primary: act.primary,
            secondary: act.secondary,
            gamepad: act.gamepad
        };
    }

    getConflict(actionId, slot, bindingCode) {
        const norm = normalizeBindingCode(bindingCode);
        if (!norm) return null;
        for (const [otherId, act] of Object.entries(this.actions)) {
            if (otherId === actionId) continue;
            if (slot === 'gamepad') {
                if (normalizeBindingCode(act.gamepad) === norm) return otherId;
            } else {
                if (normalizeBindingCode(act.primary) === norm) return otherId;
                if (normalizeBindingCode(act.secondary) === norm) return otherId;
            }
        }
        return null;
    }

    rebindAction(actionId, slot = 'primary', rawBinding = null, { resolveConflict = 'swap' } = {}) {
        const target = this.actions[actionId];
        if (!target) return { ok: false, error: 'UNKNOWN_ACTION' };
        if (!['primary', 'secondary', 'gamepad'].includes(slot)) {
            return { ok: false, error: 'INVALID_SLOT' };
        }

        const nextCode = rawBinding === null ? null : normalizeBindingCode(rawBinding);
        if (slot === 'gamepad' && nextCode && !nextCode.startsWith('gamepad_')) {
            return { ok: false, error: 'GAMEPAD_SLOT_REQUIRES_GAMEPAD_INPUT' };
        }
        if (slot !== 'gamepad' && nextCode && nextCode.startsWith('gamepad_')) {
            return { ok: false, error: 'KEYBOARD_MOUSE_SLOT_CANNOT_TAKE_GAMEPAD' };
        }

        const prevCode = target[slot];
        let swappedWith = null;

        if (nextCode && resolveConflict !== 'allow') {
            const conflictId = this.getConflict(actionId, slot, nextCode);
            if (conflictId) {
                const other = this.actions[conflictId];
                const conflictSlot = slot === 'gamepad'
                    ? 'gamepad'
                    : (normalizeBindingCode(other.primary) === nextCode ? 'primary' : 'secondary');
                if (resolveConflict === 'swap') {
                    other[conflictSlot] = prevCode;
                    swappedWith = { actionId: conflictId, slot: conflictSlot, receivedBinding: prevCode };
                } else if (resolveConflict === 'unbind') {
                    other[conflictSlot] = null;
                    swappedWith = { actionId: conflictId, slot: conflictSlot, receivedBinding: null };
                }
            }
        }

        target[slot] = nextCode;
        this._syncLegacySchemesFromActions();

        const payload = {
            ok: true,
            actionId,
            slot,
            binding: nextCode,
            previousBinding: prevCode,
            swappedWith
        };
        EventBus.emit('controls:rebound', payload);
        return payload;
    }

    unbindAction(actionId, slot = 'primary') {
        return this.rebindAction(actionId, slot, null, { resolveConflict: 'allow' });
    }

    resetAction(actionId) {
        const def = DEFAULT_CONTROL_ACTIONS[actionId];
        if (!def) return { ok: false, error: 'UNKNOWN_ACTION' };
        this.actions[actionId] = {
            ...def,
            primary: def.primary,
            secondary: def.secondary,
            gamepad: def.gamepad
        };
        this._syncLegacySchemesFromActions();
        EventBus.emit('controls:rebound', { actionId, reset: true });
        return { ok: true, actionId, binding: this.getBinding(actionId) };
    }

    resetAllBindings() {
        this._initDefaultActions();
        this._syncLegacySchemesFromActions();
        EventBus.emit('controls:rebound', { resetAll: true });
        return this.serializeBindings();
    }

    serializeBindings() {
        const out = {};
        for (const id of CONTROL_ACTION_IDS) {
            const act = this.actions[id];
            const def = DEFAULT_CONTROL_ACTIONS[id];
            if (act.primary !== def.primary || act.secondary !== def.secondary || act.gamepad !== def.gamepad) {
                out[id] = {
                    primary: act.primary,
                    secondary: act.secondary,
                    gamepad: act.gamepad
                };
            }
        }
        return out;
    }

    applyBindingOverrides(overrides = {}) {
        this._initDefaultActions();
        if (overrides && typeof overrides === 'object') {
            for (const [id, patch] of Object.entries(overrides)) {
                const target = this.actions[id];
                if (!target || !patch || typeof patch !== 'object') continue;
                if (patch.primary !== undefined) target.primary = normalizeBindingCode(patch.primary);
                if (patch.secondary !== undefined) target.secondary = normalizeBindingCode(patch.secondary);
                if (patch.gamepad !== undefined) target.gamepad = normalizeBindingCode(patch.gamepad);
            }
        }
        this._syncLegacySchemesFromActions();
        return this.serializeBindings();
    }

    startCapture(actionId, slot = 'primary', onComplete = null) {
        if (!this.actions[actionId]) return { ok: false, error: 'UNKNOWN_ACTION' };
        this._captureSession = { actionId, slot, onComplete };
        return { ok: true, actionId, slot };
    }

    cancelCapture() {
        const had = Boolean(this._captureSession);
        this._captureSession = null;
        return { ok: true, cancelled: had };
    }

    _handleCaptureKey(e) {
        if (!this._captureSession) return false;
        e.preventDefault?.();
        e.stopPropagation?.();
        const code = normalizeBindingCode(e.code || e.key);
        // Pressing Escape cancels capture UNLESS user is intentionally rebinding PAUSE_MENU
        if (code === 'Escape' && this._captureSession.actionId !== 'PAUSE_MENU') {
            const cb = this._captureSession.onComplete;
            this._captureSession = null;
            cb?.({ ok: false, cancelled: true });
            return true;
        }
        return this._completeCapture(code);
    }

    _completeCapture(bindingCode) {
        if (!this._captureSession) return false;
        const { actionId, slot, onComplete } = this._captureSession;
        this._captureSession = null;
        const result = this.rebindAction(actionId, slot, bindingCode, { resolveConflict: 'swap' });
        onComplete?.(result);
        return true;
    }

    _checkSingleInput(id, externalKeys = null) {
        if (!id) return false;
        const norm = normalizeBindingCode(id);
        if (!norm) return false;

        if (norm.startsWith('mouse')) {
            return Boolean(this.mouseState[norm]);
        }

        if (norm.startsWith('gamepad_')) {
            if (norm.includes('button')) {
                const btnIndex = parseInt(norm.split('_')[2], 10);
                return Boolean(this.gamepadState.buttons[btnIndex]);
            }
            if (norm.includes('axis')) {
                const parts = norm.split('_');
                const axisIndex = parseInt(parts[2], 10);
                const direction = parts[3];
                const val = Number(this.gamepadState.axes[axisIndex] || 0);
                const deadzone = this.config.gamepadDeadzone ?? 0.15;
                if (direction === 'pos') return val > deadzone;
                if (direction === 'neg') return val < -deadzone;
            }
            return false;
        }

        const legacyKey = bindingToLegacyKey(norm);
        if (externalKeys) {
            if (externalKeys[norm]?.isDown) return true;
            if (legacyKey && externalKeys[legacyKey]?.isDown) return true;
            const rawLower = String(id).toLowerCase();
            if (externalKeys[rawLower]?.isDown) return true;
        }
        if (this.keyboardState[norm]) return true;
        if (legacyKey && this.keyboardState[legacyKey]) return true;
        return false;
    }

    /**
     * Checks whether a canonical actionId is currently held down.
     */
    isActionPressed(actionId, externalKeys = null) {
        const act = this.actions[actionId];
        if (!act) return false;
        return this._checkSingleInput(act.primary, externalKeys)
            || this._checkSingleInput(act.secondary, externalKeys)
            || this._checkSingleInput(act.gamepad, externalKeys);
    }

    /**
     * Alias for `isActionPressed` for scene input samplers.
     */
    isActionActive(actionId, externalKeys = null) {
        return this.isActionPressed(actionId, externalKeys);
    }

    /**
     * Checks whether a single KeyboardEvent matches the bound primary or secondary key for an action.
     */
    matchesEvent(actionId, event) {
        const act = this.actions[actionId];
        if (!act || !event) return false;
        const evCode = normalizeBindingCode(event.code || event.key);
        const evKeyCode = normalizeBindingCode(event.key);
        return (
            (act.primary && (act.primary === evCode || act.primary === evKeyCode))
            || (act.secondary && (act.secondary === evCode || act.secondary === evKeyCode))
        );
    }

    /**
     * Checks if an action is pressed in a legacy scheme (e.g., 'flight_air', 'THRUST').
     * Respects live remapped bindings automatically via synced schemes.
     */
    isPressed(keys, schemeName, actionName) {
        const scheme = this.schemes[schemeName];
        if (!scheme) return false;

        const actionDef = scheme[actionName];
        if (!actionDef) return false;

        if (actionDef.actionId && this.actions[actionDef.actionId]) {
            return this.isActionPressed(actionDef.actionId, keys);
        }

        return this._checkSingleInput(actionDef.key, keys)
            || this._checkSingleInput(actionDef.alt_key, keys)
            || this._checkSingleInput(actionDef.gamepad, keys);
    }

    /**
     * Samples live keyboard/mouse/gamepad state into the unified normalized control format expected
     * by `UnifiedCameraController.normalizeControls(...)`, ensuring identical handling in 1st & 3rd
     * person across both 'interior' and 'flight' contexts.
     */
    sampleUnifiedInput(context = 'flight', externalKeys = null) {
        const mouse = this.consumeMouseMovement();
        const deadzone = this.config.gamepadDeadzone ?? 0.15;

        const gpLeftX = Math.abs(this.gamepadState.axes[0] || 0) > deadzone ? this.gamepadState.axes[0] : 0;
        const gpLeftY = Math.abs(this.gamepadState.axes[1] || 0) > deadzone ? this.gamepadState.axes[1] : 0;
        const gpRightX = Math.abs(this.gamepadState.axes[2] || 0) > deadzone ? this.gamepadState.axes[2] : 0;
        const gpRightY = Math.abs(this.gamepadState.axes[3] || 0) > deadzone ? this.gamepadState.axes[3] : 0;

        const fwdDigital = (this.isActionPressed('MOVE_FORWARD', externalKeys) ? 1 : 0)
            - (this.isActionPressed('BRAKE_BACKWARD', externalKeys) ? 1 : 0);
        const forward = Math.max(-1, Math.min(1, fwdDigital !== 0 ? fwdDigital : -gpLeftY));

        const strafeDigital = (this.isActionPressed('STEER_RIGHT', externalKeys) ? 1 : 0)
            - (this.isActionPressed('STEER_LEFT', externalKeys) ? 1 : 0);
        const strafe = Math.max(-1, Math.min(1, strafeDigital !== 0 ? strafeDigital : gpLeftX));

        const pitchDigital = (this.isActionPressed('PITCH_UP', externalKeys) ? 1 : 0)
            - (this.isActionPressed('PITCH_DOWN', externalKeys) ? 1 : 0);
        const lookXSign = this.config.invertX ? -1 : 1;
        const lookYSign = this.config.invertY ? -1 : 1;
        const pitch = Math.max(-2, Math.min(2, (pitchDigital * lookYSign) + (-gpRightY * lookYSign) - (mouse.y * 0.015)));
        const yaw = Math.max(-2, Math.min(2, (gpRightX * lookXSign) + (mouse.x * 0.015)));

        const retuneDelta = (this.isActionPressed('RETUNE_UP', externalKeys) ? 1 : 0)
            - (this.isActionPressed('RETUNE_DOWN', externalKeys) ? 1 : 0);

        const slideHeld = this.isActionPressed('SLIDE_JUMP', externalKeys);
        const sprintBoost = this.isActionPressed('SPRINT_BOOST', externalKeys);
        const interact = this.isActionPressed('INTERACT', externalKeys);

        return {
            context,
            forward,
            thrust: sprintBoost && forward > 0 ? 1.5 : Math.max(0, forward),
            strafe,
            vertical: slideHeld ? 1 : 0,
            yaw,
            pitch,
            primaryAction: context === 'interior' ? interact : slideHeld,
            secondaryAction: context === 'interior' ? sprintBoost : false,
            interact,
            sprint: sprintBoost,
            togglePerspective: this.isActionPressed('TOGGLE_PERSPECTIVE', externalKeys),
            toggleComms: this.isActionPressed('TOGGLE_COMMS', externalKeys),
            toggleScoop: this.isActionPressed('SCOOP_TOGGLE', externalKeys),
            toggleMagBoots: this.isActionPressed('TOGGLE_MAG_BOOTS', externalKeys),
            fireWeapon: this.isActionPressed('FIRE_WEAPON', externalKeys),
            poundShield: this.isActionPressed('POUND_SHIELD', externalKeys),
            shieldTuneCycle: this.isActionPressed('SHIELD_TUNE_CYCLE', externalKeys),
            vortexHack: this.isActionPressed('VORTEX_HACK', externalKeys),
            microChronoAnchor: this.isActionPressed('MICRO_CHRONO_ANCHOR', externalKeys),
            crewStationNext: this.isActionPressed('CREW_STATION_NEXT', externalKeys),
            pauseMenu: this.isActionPressed('PAUSE_MENU', externalKeys),
            retuneDelta
        };
    }

    /**
     * Gets all actions for a scheme (useful for UI)
     */
    getActions(schemeName) {
        return this.schemes[schemeName] || {};
    }
}

export const Controls = new ControlsManager();
