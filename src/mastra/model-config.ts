import "dotenv/config";
import { createAnthropic } from "@ai-sdk/anthropic";

/**
 * Shared model configuration for all agents.
 *
 * Uses @ai-sdk/anthropic SDK with custom baseURL pointing to
 * the competition gateway proxy. The gateway is Anthropic-compatible,
 * serving MiniMax-M2.5 behind the scenes.
 *
 * Env vars:
 *   MINIMAX_GATEWAY_URL — gateway URL (e.g. http://10.0.0.24/367_bnywm5xz/v1)
 *   MINIMAX_API_KEY     — API key
 *
 * Note: @ai-sdk/anthropic appends "/messages" to baseURL for the chat endpoint.
 * The gateway should accept: {baseURL}/messages
 */

// Ensure no trailing slash
let gatewayUrl = process.env.MINIMAX_GATEWAY_URL || "http://10.0.0.24/367_bnywm5xz/v1";
gatewayUrl = gatewayUrl.replace(/\/+$/, "");

console.log(`[Model] Gateway: ${gatewayUrl}`);

const anthropic = createAnthropic({
  baseURL: gatewayUrl,
  apiKey: process.env.MINIMAX_API_KEY || "sk-placeholder",
});

export const model = anthropic("MiniMax-M2.5");
