/**
 * @module Core/CommsWindowController
 * @description Diegetic in-cockpit / in-ship communications window controller for Station
 * contacts, NPCs, and T13 Social Ordeal dialogues. Throttles avatar portrait animation FPS
 * and introduces wormhole static / packet-drop disruptions below 60/30/15 FPS thresholds
 * while preserving essential text clarity and manual flight controls.
 */

export const COMMS_RENDER_MODES = Object.freeze([
    'live_3d',
    'throttled_portrait',
    'waveform_static',
    'text_burst_only'
]);

function clamp(v, min, max) {
    return Math.min(max, Math.max(min, v));
}

export class CommsWindowController {
    constructor() {
        this.isOpen = false;
        this.activeChannel = null;
        this.staticIntensity = 0;
        this.signalIntegrity = 1.0;
        this.effectiveAnimFps = 30;
        this.renderMode = 'live_3d';
        this.glitchActive = false;
        this.avatarFrameIndex = 0;
        this._animAccumulator = 0;
        this.messageLog = [];
    }

    openChannel({
        id = 'comms-1',
        title = 'Station Link',
        speakerName = 'Station Control',
        speakerRole = 'contact',
        stationName = null,
        species = 'human',
        formation = 'Key',
        voiceProfile = null,
        text = 'Channel open.',
        dialogueOptions = [],
        locationStory = null
    } = {}) {
        this.isOpen = true;
        this.activeChannel = {
            id,
            title,
            speakerName,
            speakerRole,
            stationName,
            species,
            formation,
            voiceProfile,
            rawText: String(text || ''),
            displayText: String(text || ''),
            dialogueOptions: Array.isArray(dialogueOptions) ? [...dialogueOptions] : [],
            locationStory: locationStory || null
        };
        this.messageLog.push({
            id,
            speakerName,
            text: this.activeChannel.rawText,
            timestamp: Date.now()
        });
        if (this.messageLog.length > 24) this.messageLog.shift();
        return this.getWindowState();
    }

    closeChannel() {
        this.isOpen = false;
        this.activeChannel = null;
        return this.getWindowState();
    }

    _formatDistortedText(rawText, staticIntensity, renderMode) {
        const clean = String(rawText || '');
        if (!clean || staticIntensity < 0.78) return clean;

        // Preserve readability while showing deterministic wormhole/CPU-starved burst static
        const words = clean.split(/\s+/);
        if (words.length <= 4) return `[STATIC] ${clean}`;
        return words
            .map((w, idx) => (idx % 5 === 3 && renderMode === 'text_burst_only' ? '[...]' : w))
            .join(' ');
    }

    /**
     * Advances the comms window accumulator, throttling or suspending animation updates when
     * the FPS governor degrades below 60 / 30 / 15 FPS or wormhole instability spikes.
     */
    step(dt = 1 / 60, { wormholeInstability = 0, budget = null } = {}) {
        const safeDt = Math.max(0.001, Math.min(0.25, Number(dt) || (1 / 60)));
        const inst = clamp(Number(wormholeInstability) || 0, 0, 1);

        const budgetAnimFps = Number.isFinite(budget?.commsAnimFps) ? budget.commsAnimFps : 30;
        const budgetGlitch = Number.isFinite(budget?.commsGlitchLevel) ? budget.commsGlitchLevel : 0;
        const requestedMode = COMMS_RENDER_MODES.includes(budget?.commsRenderMode)
            ? budget.commsRenderMode
            : 'live_3d';

        // Instability increases static and can cap effective portrait animation rate
        this.staticIntensity = clamp(Math.max(budgetGlitch, inst * 0.65 + budgetGlitch * 0.45), 0, 1);
        this.signalIntegrity = clamp(1 - this.staticIntensity * 0.85, 0.05, 1);
        this.effectiveAnimFps = budgetAnimFps <= 0 ? 0 : Math.max(1, Math.round(budgetAnimFps * (1 - inst * 0.35)));
        this.renderMode = requestedMode;
        this.glitchActive = this.staticIntensity >= 0.2 || inst >= 0.55;

        let shouldAdvanceAvatarFrame = false;
        if (this.isOpen && this.effectiveAnimFps > 0) {
            const framePeriod = 1 / this.effectiveAnimFps;
            this._animAccumulator += safeDt;
            if (this._animAccumulator >= framePeriod) {
                this._animAccumulator %= framePeriod;
                this.avatarFrameIndex++;
                shouldAdvanceAvatarFrame = true;
            }
        }

        if (this.activeChannel) {
            this.activeChannel.displayText = this._formatDistortedText(
                this.activeChannel.rawText,
                this.staticIntensity,
                this.renderMode
            );
        }

        return {
            ...this.getWindowState(),
            shouldAdvanceAvatarFrame
        };
    }

    getWindowState() {
        return {
            isOpen: this.isOpen,
            renderMode: this.renderMode,
            effectiveAnimFps: this.effectiveAnimFps,
            avatarFrameIndex: this.avatarFrameIndex,
            staticIntensity: Number(this.staticIntensity.toFixed(3)),
            signalIntegrity: Number(this.signalIntegrity.toFixed(3)),
            glitchActive: this.glitchActive,
            channel: this.activeChannel ? { ...this.activeChannel } : null
        };
    }
}
