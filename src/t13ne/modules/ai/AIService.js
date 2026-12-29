﻿import Logger from "../../core/Logger.js";

/**
 * AIService handles interactions with external AI providers.
 *
 * Supported providers and notes:
 * - openai: Uses the OpenAI SDK when apiKey is provided. Cloud-hosted, requires API key and billing.
 * - gemini: Uses Google Generative Language via REST with an API key.
 * - ollama: Local, self-hosted LLM host (default baseUrl http://localhost:11434). Requires models to be pulled into the Ollama instance.
 *
 * Design notes:
 * - The service exposes a provider-agnostic API (generateText) so callers can remain uncoupled to the provider.
 * - Ollama-specific helpers assume the Ollama HTTP API endpoints (/api/tags, /api/generate). Other local hosts with compatible endpoints can be used but may require adapting the baseUrl/endpoints.
 * - Worker/compute code uses the same provider contract so heavy tasks can run in worker threads or remote clients.
 *
 * Security & operational notes:
 * - API keys and provider configuration must be kept out of client-side builds for production use; set them server-side or in environment variables on trusted hosts.
 * - Ollama is local by default; ensure network access and model licensing are appropriate before exposing or distributing requests to other clients.
 */
class AIService {
    constructor() {
        this.openai = null;
        this.config = {
            provider: 'grace', // 'grace' (default local native), 'ollama', 'openai', 'gemini'
            apiKey: '',
            baseUrl: 'http://127.0.0.1:13130',
            graceBaseUrl: 'http://127.0.0.1:13130', // Default for native t13-client-native Grace bridge
            graceServerFallbackUrl: 'http://localhost:5713', // Optional server/index.js proxy fallback
            model: 't13-grace-gemma4-all-stage6',
            temperature: 0.5,
            systemPrompt: 'You are Grace, an AI developed to act as an automated T13 AI Referee, Yarn-Teller, and Co-author / expert developer in the T13 Narrative Game Engine.',
            retries: 3,
            retryDelay: 1000
        };
    }

    /**
     * Configures the AI Service.
     * @param {object} config 
     */
    configure(config = {}) {
        const next = { ...config };
        if (next.provider === 'mock') {
            next.provider = 'grace';
            Logger.message("AIService: Migrated legacy 'mock' provider to local 'grace'.");
        }
        this.config = { ...this.config, ...next };
        if (this.config.provider !== 'openai' || !this.config.apiKey) {
            this.openai = null;
        }
        Logger.message(`AIService: Configured for provider '${this.config.provider}'`);
    }

    async _ensureOpenAI() {
        if (this.openai) return this.openai;
        if (!this.config.apiKey) {
            throw new Error("OpenAI API Key is missing.");
        }
        const { default: OpenAI } = await import(/* @vite-ignore */ 'https://esm.sh/openai');
        this.openai = new OpenAI({
            apiKey: this.config.apiKey,
            dangerouslyAllowBrowser: true
        });
        Logger.message("AIService: OpenAI SDK initialized.");
        return this.openai;
    }

    /**
     * Generates text based on a prompt using the configured provider.
     * @param {string} prompt 
     * @param {object} [options={}] - Optional overrides (e.g. temperature, retries, retryDelay).
     * @returns {Promise<string>}
     */
    async generateText(prompt, options = {}) {
        if (!prompt) return "";

        const retries = options.retries ?? this.config.retries ?? 3;
        const retryDelay = options.retryDelay ?? this.config.retryDelay ?? 1000;
        let attempt = 0;

        while (attempt <= retries) {
            try {
                switch (this.config.provider) {
                    case 'openai':
                        return await this._generateOpenAI(prompt, options);
                    case 'gemini':
                        return await this._generateGemini(prompt, options);
                    case 'ollama':
                        return await this._generateOllama(prompt, options);
                    case 'grace':
                    default:
                        return await this._generateGrace(prompt, options);
                }
            } catch (error) {
                attempt++;
                if (attempt > retries) {
                    Logger.error(`AIService: Error generating text with ${this.config.provider} after ${attempt} attempts:`, error);
                    return `[AI Error: ${error.message}]`;
                }
                Logger.warn(`AIService: Generation failed (Attempt ${attempt}/${retries + 1}). Retrying in ${retryDelay}ms... Error: ${error.message}`);
                await new Promise(resolve => setTimeout(resolve, retryDelay));
            }
        }
    }

    /**
     * Retrieves the list of available models from the Ollama instance.
     * @returns {Promise<string[]>} A list of model names.
     */
    async getAvailableModels() {
        if (this.config.provider === 'grace') {
            const status = await this.getGraceStatus();
            if (status && status.ok) {
                return [{ name: status.modelName || 't13-grace-gemma4-all-stage6', format: status.format || 'T13GCKP6' }];
            }
            return [];
        }
        if (this.config.provider !== 'ollama') {
            Logger.warn("AIService: getAvailableModels is only supported for 'ollama' and 'grace' providers.");
            return [];
        }

        const baseUrl = this.config.baseUrl || 'http://localhost:11434';
        const url = `${baseUrl}/api/tags`;

        try {
            const response = await this._fetchWithTimeout(url, {}, 3000); // 3s timeout for model list
            if (!response.ok) {
                throw new Error(`Failed to fetch models: ${response.statusText}`);
            }
            const data = await response.json();
            return data.models || [];
        } catch (error) {
            Logger.error("AIService: Error fetching Ollama models:", error);
            return [];
        }
    }

    async _generateOpenAI(prompt, options = {}) {
        const openai = await this._ensureOpenAI();
        const model = this.config.model || 'gpt-3.5-turbo';

        const completion = await openai.chat.completions.create({
            messages: [
                { role: "system", content: this.config.systemPrompt },
                { role: "user", content: prompt }
            ],
            model: model,
            temperature: options.temperature ?? this.config.temperature,
        });

        return completion.choices[0].message.content;
    }

    async _generateGemini(prompt, options = {}) {
        if (!this.config.apiKey) throw new Error("Gemini API Key is missing.");
        const model = this.config.model || 'gemini-pro';
        const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${this.config.apiKey}`;

        const response = await this._fetchWithTimeout(url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                contents: [{ parts: [{ text: this.config.systemPrompt + "\n\n" + prompt }] }],
                generationConfig: { temperature: options.temperature ?? this.config.temperature }
            })
        });

        const data = await response.json();
        if (!response.ok) throw new Error(data.error?.message || response.statusText);
        return data.candidates?.[0]?.content?.parts?.[0]?.text || "";
    }

    async _generateOllama(prompt, options = {}) {
        const baseUrl = this.config.baseUrl || 'http://localhost:11434';
        const model = this.config.model;
        if (!model) throw new Error("AIService: Model not configured for Ollama provider.");

        const url = `${baseUrl}/api/generate`; // Use /api/generate for streaming
        Logger.message(`AIService: Calling Ollama at ${url} with model ${model}`);

        const timeout = options.timeout ?? this.config.timeout ?? 120000;
        const response = await this._fetchWithTimeout(url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                model: model,
                prompt: `${this.config.systemPrompt}\n\n${prompt}`,
                stream: false, // Set to false to get a single response object
                options: { temperature: options.temperature ?? this.config.temperature }
            })
        }, timeout);

        if (!response.ok) {
            const errorBody = await response.text();
            throw new Error(`Ollama API Error: ${response.statusText} - ${errorBody}`);
        }

        const data = await response.json();
        return data.response || "";
    }

    async _callGraceEndpoint(endpoint, method = 'GET', payload = null, timeoutMs = 15000) {
        const primary = (this.config.graceBaseUrl || 'http://127.0.0.1:13130').replace(/\/+$/, '');
        const fallback = this.config.graceServerFallbackUrl
            ? String(this.config.graceServerFallbackUrl).replace(/\/+$/, '')
            : null;
        const urls = [`${primary}${endpoint}`];
        if (fallback && fallback !== primary) urls.push(`${fallback}${endpoint}`);

        let lastErr = null;
        for (const url of urls) {
            try {
                const opts = {
                    method,
                    headers: { 'Content-Type': 'application/json' }
                };
                if (payload !== null && method !== 'GET') {
                    opts.body = JSON.stringify(payload);
                }
                const resp = await this._fetchWithTimeout(url, opts, timeoutMs);
                const data = await resp.json().catch(() => ({ ok: false, error: resp.statusText }));
                if (!resp.ok && data && data.offline) {
                    lastErr = new Error(data.error || 'Grace offline');
                    continue;
                }
                if (!resp.ok) {
                    throw new Error(data.error || `Grace HTTP ${resp.status}`);
                }
                return data;
            } catch (err) {
                lastErr = err;
            }
        }
        throw lastErr || new Error('Grace native runtime unreachable');
    }

    async _generateGrace(prompt, options = {}) {
        const data = await this.generateGraceFull(prompt, options);
        return data.text || "";
    }

    async generateGraceFull(prompt, options = {}) {
        const payload = {
            prompt,
            maxTokens: options.maxTokens ?? 48,
            temperature: options.temperature ?? this.config.temperature ?? 0.5,
            topK: options.topK ?? 40,
            scope: options.scope ?? 'player',
            seed: options.seed
        };
        const profileId = options.profileId ?? this.config.profileId;
        if (profileId) payload.profileId = profileId;
        if (options.persistTurn !== undefined) payload.persistTurn = Boolean(options.persistTurn);
        if (options.npcGeleHex) payload.npcGeleHex = options.npcGeleHex;
        if (options.npcBlend !== undefined) payload.npcBlend = options.npcBlend;
        return await this._callGraceEndpoint(
            '/api/grace/generate',
            'POST',
            payload,
            options.timeout ?? 30000
        );
    }

    async establishGraceState(profile = {}, options = {}) {
        return await this._callGraceEndpoint(
            '/api/grace/state/establish',
            'POST',
            profile,
            options.timeout ?? 20000
        );
    }

    async listGraceStates(options = {}) {
        try {
            return await this._callGraceEndpoint('/api/grace/state/list', 'GET', null, options.timeout ?? 4000);
        } catch (err) {
            return { ok: false, offline: true, states: [], error: err.message };
        }
    }

    async resetGraceState(profileId, { deleteState = false, timeout = 5000 } = {}) {
        return await this._callGraceEndpoint(
            '/api/grace/state/reset',
            'POST',
            { profileId, delete: Boolean(deleteState) },
            timeout
        );
    }

    async packNpcGele(npcProfile = {}, options = {}) {
        return await this._callGraceEndpoint(
            '/api/grace/npc/pack',
            'POST',
            npcProfile,
            options.timeout ?? 15000
        );
    }

    async saveGeleFile(spec = {}, options = {}) {
        return await this._callGraceEndpoint(
            '/api/grace/gele/save',
            'POST',
            spec,
            options.timeout ?? 15000
        );
    }

    async loadGeleFile(ref = {}, options = {}) {
        return await this._callGraceEndpoint(
            '/api/grace/gele/load',
            'POST',
            ref,
            options.timeout ?? 15000
        );
    }

    async listGeleFiles(options = {}) {
        try {
            return await this._callGraceEndpoint('/api/grace/gele/list', 'GET', null, options.timeout ?? 4000);
        } catch (err) {
            return { ok: false, offline: true, files: [], error: err.message };
        }
    }

    async getGraceStatus(options = {}) {
        try {
            return await this._callGraceEndpoint('/api/grace/status', 'GET', null, options.timeout ?? 3000);
        } catch (err) {
            return { ok: false, offline: true, error: err.message };
        }
    }

    async rankNpcActions(request = {}, options = {}) {
        try {
            return await this._callGraceEndpoint('/api/grace/jepa/rank', 'POST', request, options.timeout ?? 10000);
        } catch {
            const cands = Array.isArray(request.candidates) ? request.candidates : [];
            const ranked = [...cands]
                .map((c) => ({
                    optionId: c.id || c.optionId || 'opt',
                    totalEnergy: -(Number(c.gematriaScore || 0) * 0.5),
                    latentL2Sq: 0,
                    minkowskiDistSq: 0,
                    voidPenalty: 0,
                    harmonicBonus: Number(c.gematriaScore || 0) * 0.5
                }))
                .sort((a, b) => a.totalEnergy - b.totalEnergy);
            return { ok: true, source: 'offline_fallback', ranked, domainProbs: null };
        }
    }

    async assessProficiencyWord(word, options = {}) {
        if (!word) return null;
        try {
            return await this._callGraceEndpoint('/api/grace/facet/assess', 'POST', { word }, options.timeout ?? 4000);
        } catch {
            return null;
        }
    }

    async assessAnnexKnot(root, channel, options = {}) {
        if (!root || !channel) return null;
        try {
            return await this._callGraceEndpoint('/api/grace/facet/assess', 'POST', { root, channel }, options.timeout ?? 4000);
        } catch {
            return null;
        }
    }

    async executeOffloadJob(envelope, options = {}) {
        return await this._callGraceEndpoint('/api/grace/offload/execute', 'POST', envelope, options.timeout ?? 15000);
    }

    async verifyOffloadReceipt(payload, options = {}) {
        return await this._callGraceEndpoint('/api/grace/offload/verify', 'POST', payload, options.timeout ?? 15000);
    }

    /**
     * Helper to fetch with a timeout.
     * @param {string} url 
     * @param {object} options 
     * @param {number} timeout - Timeout in ms (default 10000)
     */
    async _fetchWithTimeout(url, options = {}, timeout = 10000) {
        const controller = new AbortController();
        const id = setTimeout(() => controller.abort(new Error(`Request timed out after ${timeout}ms`)), timeout);
        try {
            const response = await fetch(url, { ...options, signal: controller.signal });
            clearTimeout(id);
            return response;
        } catch (error) {
            clearTimeout(id);
            throw error;
        }
    }
}

export default new AIService();
