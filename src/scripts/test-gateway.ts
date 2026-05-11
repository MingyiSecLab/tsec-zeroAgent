/**
 * Test script: verify model gateway via Mastra Agent.generate()
 *
 * Uses the same model config as the project (from model-config.ts).
 *
 * Usage:  npx tsx src/scripts/test-gateway.ts
 */

import { Agent } from "@mastra/core/agent";
import { model } from "../mastra/model-config.js";

async function main() {
  console.log("=== Gateway Test ===\n");
  console.log(`Gateway  : ${process.env.MINIMAX_GATEWAY_URL || "http://10.0.0.24/367_bnywm5xz/v1"}`);
  console.log(`Model    : MiniMax-M2.5 via @ai-sdk/anthropic\n`);

  const agent = new Agent({
    id: "test-agent",
    name: "Gateway Test",
    instructions: "You are a helpful test assistant. Reply briefly.",
    model,
  });

  console.log("Agent created. Calling generate()...\n");

  const start = Date.now();

  try {
    const result = await agent.generate("Say hello in exactly 5 words.", {
      modelSettings: { maxOutputTokens: 64 },
    });

    const elapsed = Date.now() - start;

    console.log(`Time     : ${elapsed} ms`);
    console.log(`Response : ${result.text}`);
    console.log(`Usage    : ${JSON.stringify(result.usage ?? "n/a")}`);
    console.log();
    console.log("✅  Gateway working — agent responded successfully.");
  } catch (err: any) {
    const elapsed = Date.now() - start;
    console.log(`Time     : ${elapsed} ms\n`);
    console.log("❌  generate() failed:");
    console.log(`   ${err.message}`);

    let cause = err.cause;
    while (cause) {
      console.log(`   Caused by: ${cause.message ?? cause}`);
      cause = cause.cause;
    }

    console.log();
    if (err.message?.includes("fetch") || err.message?.includes("ECONNREFUSED") || err.message?.includes("timeout")) {
      console.log("Network issue — gateway unreachable. Check VPN / internal network.");
    }
    process.exit(1);
  }
}

main();
