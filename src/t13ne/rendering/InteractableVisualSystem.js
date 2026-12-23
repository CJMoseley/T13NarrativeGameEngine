import { createSelectionOutlineMaterial } from './ParticleAndBeamShaders.js';

/**
 * @module Rendering/InteractableVisualSystem
 * @description Wave 11B: Selection Outlines on interactable 3D objects and
 * proximity-based HUD tutorial popups respecting client accessibility toggles.
 * Headless-safe (DOM rendering guarded by typeof document !== 'undefined').
 */
export class InteractableVisualSystem {
    constructor(options = {}) {
        this.interactables = new Map();
        this.dismissed = new Set();
        this.hoveredId = null;
        this.selectedId = null;
        this.activePopups = [];
        this.outlineMaterial = createSelectionOutlineMaterial(options.outline || {});
    }

    registerInteractable(id, spec = {}) {
        if (!id) throw new Error('Interactable id is required.');
        const entry = {
            id,
            object3D: spec.object3D || null,
            label: spec.label || id,
            actionPrompt: spec.actionPrompt || 'Interact',
            keybind: spec.keybind || 'E',
            triggerRadius: Number.isFinite(spec.triggerRadius) ? spec.triggerRadius : 6.0,
            tutorialText: spec.tutorialText || '',
            category: spec.category || 'general',
            position: spec.position || (spec.object3D?.position ? [spec.object3D.position.x, spec.object3D.position.y, spec.object3D.position.z] : [0, 0, 0])
        };
        this.interactables.set(id, entry);
        return entry;
    }

    unregisterInteractable(id) {
        this.interactables.delete(id);
        this.dismissed.delete(id);
        if (this.hoveredId === id) this.hoveredId = null;
        if (this.selectedId === id) this.selectedId = null;
    }

    setHovered(id) {
        this.hoveredId = id && this.interactables.has(id) ? id : null;
        return this.hoveredId;
    }

    setSelected(id) {
        this.selectedId = id && this.interactables.has(id) ? id : null;
        return this.selectedId;
    }

    dismissTutorial(id) {
        this.dismissed.add(id);
    }

    updateProximity(playerPosition = [0, 0, 0], settings = {}, elapsedTime = 0) {
        const client = settings.client || settings || {};
        const hudOn = client.interactiveHudEnabled !== false;
        const popupsOn = client.tutorialPopupsEnabled !== false;
        const outlinesOn = client.selectionOutlinesEnabled !== false;

        if (this.outlineMaterial?.uniforms?.uTime) {
            this.outlineMaterial.uniforms.uTime.value = elapsedTime;
        }

        const px = Array.isArray(playerPosition) ? (playerPosition[0] || 0) : (playerPosition?.x || 0);
        const py = Array.isArray(playerPosition) ? (playerPosition[1] || 0) : (playerPosition?.y || 0);
        const pz = Array.isArray(playerPosition) ? (playerPosition[2] || 0) : (playerPosition?.z || 0);

        const nearby = [];
        if (hudOn && popupsOn) {
            for (const entry of this.interactables.values()) {
                if (this.dismissed.has(entry.id)) continue;
                const pos = entry.object3D?.position
                    ? [entry.object3D.position.x, entry.object3D.position.y, entry.object3D.position.z]
                    : entry.position;
                const dist = Math.hypot((pos[0] || 0) - px, (pos[1] || 0) - py, (pos[2] || 0) - pz);
                if (dist <= entry.triggerRadius) {
                    nearby.push({
                        id: entry.id,
                        label: entry.label,
                        actionPrompt: entry.actionPrompt,
                        keybind: entry.keybind,
                        tutorialText: entry.tutorialText,
                        distance: Number(dist.toFixed(2)),
                        category: entry.category
                    });
                }
            }
            nearby.sort((a, b) => a.distance - b.distance);
        }

        this.activePopups = nearby;
        return {
            activePopups: this.activePopups,
            hoveredId: outlinesOn ? this.hoveredId : null,
            selectedId: outlinesOn ? this.selectedId : null,
            outlinesEnabled: outlinesOn
        };
    }

    renderHudPopups(container) {
        if (typeof document === 'undefined' || !container) return null;
        container.innerHTML = '';
        for (const p of this.activePopups) {
            const card = document.createElement('div');
            card.className = 't13-interactable-popup';
            card.textContent = `[${p.keybind}] ${p.actionPrompt}: ${p.label}${p.tutorialText ? ' — ' + p.tutorialText : ''}`;
            container.appendChild(card);
        }
        return container;
    }

    dispose() {
        this.interactables.clear();
        this.dismissed.clear();
        this.activePopups = [];
        this.outlineMaterial?.dispose?.();
    }
}

export default InteractableVisualSystem;
