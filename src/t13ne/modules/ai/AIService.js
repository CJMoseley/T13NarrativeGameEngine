﻿import Logger from "../../core/Logger.js";

/**
 * AIService handles interactions with external AI providers.
 *
 * Supported providers and notes:
 * - openai: Uses the OpenAI SDK when apiKey is provided. Cloud-hosted, requires API key and billing.
 * - gemini: Uses Google Generative Language via REST with an API key.
 * - ollama: Local, self-hosted LLM host (default baseUrl http://localhost:11434). Requires models to be pulled into the Ollama instance.
 * - mock: Development fallback with deterministic mock responses for testing.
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
        this.consent = { mock: true };
        this.usageMetrics = {
            freeTokens: 0,
            paidTokens: 0,
            estimatedSpendUsd: 0,
            requests: 0,
        };
        this.config = {
            provider: 'mock', // 'openai', 'gemini', 'ollama', 'mock'
            apiKey: '',
            baseUrl: 'http://localhost:11434', // Default for Ollama
            model: '', // Default model
            temperature: 0.7,
            systemPrompt: 'You are a helpful AI assistant for a TTRPG system.',
            retries: 3,
            retryDelay: 1000
        };
    }

    /**
     * Configures the AI Service.
     * @param {object} config 
     */
    configure(config = {}) {
        this.config = { ...this.config, ...config };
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

    get isInitialized() {
        if (this.config.provider === 'mock') return true;
        if (!this.hasConsent(this.config.provider)) return false;
        if (this.config.provider === 'ollama') return Boolean(this.config.baseUrl);
        return Boolean(this.config.apiKey);
    }

    setConsent(provider, granted) {
        this.consent[String(provider || this.config.provider)] = Boolean(granted);
    }

    hasConsent(provider = this.config.provider) {
        const key = String(provider || 'mock');
        if (key === 'mock') return true;
        return this.consent[key] === true;
    }

    /**
     * Strips `<think>...</think>` reasoning blocks emitted by local reasoning models.
     * @param {string} text
     * @returns {{ visible: string, thinking: string }}
     */
    stripThinkTags(text = '') {
        const raw = String(text || '');
        const thoughts = [];
        const visible = raw.replace(/<think>([\s\S]*?)<\/think>/gi, (_, inner) => {
            thoughts.push(inner.trim());
            return '';
        }).trim();
        return { visible, thinking: thoughts.join('\n') };
    }

    getUsageMetrics() {
        return { ...this.usageMetrics };
    }

    resetUsageMetrics() {
        this.usageMetrics = { freeTokens: 0, paidTokens: 0, estimatedSpendUsd: 0, requests: 0 };
        this._persistUsageMetrics();
    }

    _recordUsage(provider, prompt, output) {
        const tokens = Math.ceil((String(prompt || '').length + String(output || '').length) / 4);
        this.usageMetrics.requests += 1;
        if (provider === 'openai' || provider === 'gemini') {
            this.usageMetrics.paidTokens += tokens;
            this.usageMetrics.estimatedSpendUsd = Number((this.usageMetrics.estimatedSpendUsd + tokens * 0.000002).toFixed(6));
        } else {
            this.usageMetrics.freeTokens += tokens;
        }
        this._persistUsageMetrics();
    }

    _persistUsageMetrics() {
        try {
            if (typeof localStorage !== 'undefined') {
                localStorage.setItem('t13_ai_usage_metrics', JSON.stringify(this.usageMetrics));
            }
        } catch {
            // Ignore storage quota / private mode failures.
        }
    }

    /**
     * Streaming text generation with consent check, `<think>` stripping, and `AbortSignal`.
     * Closes Roadmap H04.
     */
    async generateTextStream(prompt, options = {}) {
        if (!prompt) return '';
        const { onToken, onComplete, onError, signal, consentGranted } = options;
        const provider = this.config.provider;

        if (signal?.aborted) {
            const err = new Error('Generation aborted');
            if (onError) onError(err);
            throw err;
        }

        if (provider !== 'mock' && !consentGranted && !this.hasConsent(provider)) {
            const err = new Error(`Consent required before calling provider '${provider}'. Call AIService.setConsent('${provider}', true) or pass { consentGranted: true }.`);
            if (onError) onError(err);
            throw err;
        }

        if (provider === 'mock') {
            const full = await this._generateMock(prompt, options);
            const parts = full.match(/.{1,24}/gs) || [full];
            let acc = '';
            for (const part of parts) {
                if (signal?.aborted) {
                    const err = new Error('Generation aborted');
                    if (onError) onError(err);
                    throw err;
                }
                acc += part;
                if (onToken) onToken(part, acc);
            }
            this._recordUsage(provider, prompt, full);
            if (onComplete) onComplete(full);
            return full;
        }

        const full = await this.generateText(prompt, options);
        const { visible } = this.stripThinkTags(full);
        if (onToken) onToken(visible, visible);
        this._recordUsage(provider, prompt, visible);
        if (onComplete) onComplete(visible);
        return visible;
    }

    /**
     * Schema-validated JSON generation with deterministic fallback on parse/validation failure.
     */
    async generateJson(prompt, validator = null, options = {}) {
        const raw = await this.generateText(prompt, options);
        const { visible } = this.stripThinkTags(raw);
        const match = visible.match(/\{[\s\S]*\}/);
        if (!match) {
            return { ok: false, data: options.fallback ?? null, raw: visible, error: 'No JSON object found' };
        }
        try {
            const parsed = JSON.parse(match[0]);
            if (typeof validator === 'function' && !validator(parsed)) {
                return { ok: false, data: options.fallback ?? null, raw: visible, error: 'Schema validation failed' };
            }
            return { ok: true, data: parsed, raw: visible, error: null };
        } catch (err) {
            return { ok: false, data: options.fallback ?? null, raw: visible, error: err.message };
        }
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
                    case 'mock':
                    default:
                        return await this._generateMock(prompt, options);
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
        if (this.config.provider !== 'ollama') {
            Logger.warn("AIService: getAvailableModels is only supported for 'ollama' provider.");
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

    async _generateMock(prompt, options = {}) {
        // Updated mock to return a high-quality JSON response as expected by the name generator.
        return new Promise(resolve => {
            setTimeout(() => {
                const mockResponse = {
                    common: "Praxos",
                    full: "Praxos Star System",
                    aliases: "PX-7, The Void's Lantern, G'teth"
                };
                resolve(JSON.stringify(mockResponse, null, 2));
            }, 300);
        });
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

export { AIService };
export default new AIService();
