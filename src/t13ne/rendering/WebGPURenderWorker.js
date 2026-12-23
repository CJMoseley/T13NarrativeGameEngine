/**
 * @module Rendering/WebGPURenderWorker
 * @description Wave 11: Dedicated OffscreenCanvas Render Worker owning the WebGPU backend
 * so HTML VTT/Workbench UI remains completely unblocked.
 * Headless-safe for static Node.js imports.
 */

import { WebGPURenderBackend } from './WebGPURenderBackend.js';

let workerBackend = null;

export async function handleWorkerMessage(data = {}) {
    const type = data.type;
    if (type === 'init') {
        workerBackend = new WebGPURenderBackend({ width: data.width || 1280, height: data.height || 720 });
        const diagnostics = await workerBackend.initialize({
            canvas: data.canvas || null,
            width: data.width || 1280,
            height: data.height || 720
        });
        return { type: 'initialized', diagnostics };
    }
    if (type === 'resize' && workerBackend) {
        workerBackend.width = Math.max(1, Math.floor(data.width || 1280));
        workerBackend.height = Math.max(1, Math.floor(data.height || 720));
        return { type: 'resized', width: workerBackend.width, height: workerBackend.height };
    }
    if (type === 'dispatch' && workerBackend) {
        const res = workerBackend.dispatchComputeKernel(data.kernelId, data.workgroups || [1, 1, 1]);
        return { type: 'dispatched', result: res };
    }
    if (type === 'dispose' && workerBackend) {
        workerBackend.dispose();
        workerBackend = null;
        return { type: 'disposed' };
    }
    return { type: 'noop' };
}

if (typeof self !== 'undefined' && typeof self.addEventListener === 'function' && typeof self.postMessage === 'function') {
    self.addEventListener('message', async (event) => {
        const reply = await handleWorkerMessage(event.data || {});
        self.postMessage(reply);
    });
}
