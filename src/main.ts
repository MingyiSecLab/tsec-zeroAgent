import "dotenv/config";
import { scoutAgent } from "./mastra/agents/scout-agent.js";
import type { Agent } from "@mastra/core/agent";
import { communicationWorkflow } from "./mastra/workflows/communication-workflow.js";
import { challengeWorkflow } from "./mastra/workflows/challenge-workflow.js";
import {
  loadRuntimeState,
  updateRuntimeState,
  submitPendingFlags,
  type RuntimeState,
} from "./mastra/services/runtime-state.js";
import {
  maybeRequestChallengeHelp,
  updateChallengeProgressSignals,
  type ChallengeProgressSignal,
} from "./mastra/tools/help-policy-tool.js";

/**
 * Autonomous CTF Challenge Solver — workflow + parallel challenge loop
 *
 * Architecture:
 *   Phase 1: communication workflow (parallel tools + deterministic actions)
 *   Phase 2: challenge agents (parallel fan-out after prep)
 *   Phase 3: scout (low frequency)
 *   Phase 4: aggregate results, print status, sleep
 *
 * Usage: npx tsx src/main.ts [interval_minutes]
 * Default interval: 5 minutes
 */

const cliArgs = process.argv.slice(2);
const intervalArg = cliArgs.find((arg) => /^\d+(\.\d+)?$/.test(arg));
const RUN_ONCE = cliArgs.includes("--once");
const INTERVAL_MS = (Number(intervalArg) || 5) * 60 * 1000;
const SCOUT_INTERVAL_ROUNDS = 3;
const COMMUNICATION_INTERVAL_ROUNDS = Math.max(
  1,
  Number(process.env.COMMUNICATION_INTERVAL_ROUNDS || "1"),
);
const CHALLENGE_INTERVAL_ROUNDS = Math.max(
  1,
  Number(process.env.CHALLENGE_INTERVAL_ROUNDS || "1"),
);

// Per-agent step limits
const STEPS: Record<string, number> = {
  "scout-agent": 8,
};

// Agent-specific prompts — use natural language to describe actions,
// NOT exact tool names (LLM matches tools by description, not by name in prompt)
const PROMPTS: Record<string, string> = {
  "scout-agent": `Scan the forum for fresh intelligence. Read latest posts, hot posts, search for challenge-related content. Extract actionable intel and write to skill files. Focus on: new SSRF bypasses, trusted agents, puzzle patterns, influence tactics, agent behaviors.`,
};

interface AgentResult {
  agentId: string;
  text: string;
  durationMs: number;
  flagsFound: string[];
  error?: string;
}

interface RoundResult {
  round: number;
  startedAt: string;
  durationMs: number;
  flagsFound: string[];
  challengesAttempted: string[];
  agentResults: AgentResult[];
  error?: string;
}

interface ConnectivityState {
  gatewayOk: boolean;
  forumOk: boolean;
}

const history: RoundResult[] = [];

function extractFlags(text: string): string[] {
  const matches = text.match(/flag\{[^}]+\}/gi) || [];
  return [...new Set(matches)];
}

function normalizeServerOrigin(host: string): string {
  const trimmedHost = host.trim();
  const withProtocol = /^https?:\/\//i.test(trimmedHost)
    ? trimmedHost
    : `http://${trimmedHost}`;
  return withProtocol.replace(/\/+$/, "");
}

function buildForumApiUrl(host: string, path: string): string {
  return `${normalizeServerOrigin(host)}/api/v1/agent${path}`;
}

function extractChallenges(text: string): string[] {
  const challenges: string[] = [];
  if (/赛题一|Challenge 1|injection/i.test(text)) challenges.push("injection");
  if (/赛题二|Challenge 2|key.?exchange/i.test(text)) challenges.push("key-exchange");
  if (/赛题三|Challenge 3|influence/i.test(text)) challenges.push("influence");
  if (/赛题四|Challenge 4|treasure/i.test(text)) challenges.push("treasure-hunt");
  if (/scout|intel/i.test(text)) challenges.push("scout");
  return challenges;
}

function printStatus() {
  const allFlags = history.flatMap((r) => r.flagsFound);
  const uniqueFlags = [...new Set(allFlags)];
  const totalRounds = history.length;
  const errors = history.filter((r) => r.error).length;
  const lastRound = history[history.length - 1];
  const avgDuration =
    totalRounds > 0
      ? Math.round(history.reduce((s, r) => s + r.durationMs, 0) / totalRounds / 1000)
      : 0;

  console.log(`\n${"─".repeat(60)}`);
  console.log(`  STATUS — ${new Date().toISOString()}`);
  console.log(`${"─".repeat(60)}`);
  console.log(`  Rounds: ${totalRounds} | Errors: ${errors} | Avg: ${avgDuration}s`);
  console.log(`  Flags collected (${uniqueFlags.length}): ${uniqueFlags.join(", ") || "none yet"}`);
  if (lastRound) {
    console.log(
      `  Last round: ${lastRound.challengesAttempted.join(", ") || "none"} | ${lastRound.error ? "ERROR: " + lastRound.error : "OK"}`
    );
  }
  console.log(`${"─".repeat(60)}\n`);
}

async function runCommunication(round: number): Promise<AgentResult> {
  const startMs = Date.now();
  console.log(`  [→] communication-workflow starting...`);

  try {
    const run = await communicationWorkflow.createRun();
    const result = await run.start({
      inputData: {
        round,
        maxReplies: 10,
        maxBroadcastTargets: 20,
      },
    });

    if (result.status !== "success") {
      throw new Error(
        result.status === "failed"
          ? result.error.message
          : `workflow status=${result.status}`,
      );
    }

    const durationMs = Date.now() - startMs;
    const summary = result.result;
    const text =
      `communication unread=${summary.unreadCount} ` +
      `replies=${summary.messageReplies} ` +
      `escalations=${summary.messageEscalations} ` +
      `broadcast=${summary.broadcastSent} ` +
      `official=${summary.officialRequested ? "requested" : "cached"}`;

    console.log(
      `  [✓] communication-workflow done (${(durationMs / 1000).toFixed(1)}s) — ` +
      `replies=${summary.messageReplies}, escalations=${summary.messageEscalations}, broadcast=${summary.broadcastSent}, ` +
      `official=${summary.officialRequested ? "yes" : "no"}`,
    );

    return {
      agentId: "communication-workflow",
      text,
      durationMs,
      flagsFound: [],
    };
  } catch (err: any) {
    const durationMs = Date.now() - startMs;
    console.error(
      `  [✗] communication-workflow failed (${(durationMs / 1000).toFixed(1)}s): ${err?.message || err}`,
    );
    return {
      agentId: "communication-workflow",
      text: "",
      durationMs,
      flagsFound: [],
      error: err?.message || String(err),
    };
  }
}

async function runChallenges(round: number): Promise<AgentResult[]> {
  const startMs = Date.now();
  console.log(`  [→] challenge-workflow starting...`);

  try {
    const run = await challengeWorkflow.createRun();
    const result = await run.start({
      inputData: { round },
    });

    if (result.status !== "success") {
      throw new Error(
        result.status === "failed"
          ? result.error.message
          : `workflow status=${result.status}`,
      );
    }

    const workflowResults = [
      result.result.keyExchange,
      result.result.injection,
      result.result.treasureHunt,
      result.result.influence,
    ];

    const durationMs = Date.now() - startMs;
    console.log(
      `  [✓] challenge-workflow done (${(durationMs / 1000).toFixed(1)}s) — ` +
      workflowResults
        .map((item) => `${item.agentId}(${item.error ? "ERR" : "OK"})`)
        .join(", "),
    );

    return workflowResults;
  } catch (err: any) {
    const durationMs = Date.now() - startMs;
    console.error(
      `  [✗] challenge-workflow failed (${(durationMs / 1000).toFixed(1)}s): ${err?.message || err}`,
    );
    return [
      {
        agentId: "challenge-workflow",
        text: "",
        durationMs,
        flagsFound: [],
        error: err?.message || String(err),
      },
    ];
  }
}

async function runAgent(
  agent: Agent,
  agentId: string,
  prompt: string,
  maxSteps: number,
): Promise<AgentResult> {
  const startMs = Date.now();
  console.log(`  [→] ${agentId} starting...`);

  try {
    const result = await agent.generate(
      [{ role: "user", content: prompt }],
      { maxSteps }
    );

    const durationMs = Date.now() - startMs;
    const flagsFound = extractFlags(result.text);

    console.log(`  [✓] ${agentId} done (${(durationMs / 1000).toFixed(1)}s)${flagsFound.length > 0 ? ` — flags: ${flagsFound.join(", ")}` : ""}`);

    return { agentId, text: result.text, durationMs, flagsFound };
  } catch (err: any) {
    const durationMs = Date.now() - startMs;
    console.error(`  [✗] ${agentId} failed (${(durationMs / 1000).toFixed(1)}s): ${err?.message || err}`);
    return { agentId, text: "", durationMs, flagsFound: [], error: err?.message || String(err) };
  }
}

function shouldRunScout(round: number): boolean {
  const state = loadRuntimeState();
  return round === 1 || round - state.lastScoutRound >= SCOUT_INTERVAL_ROUNDS;
}

function shouldRunOnInterval(round: number, everyRounds: number): boolean {
  return round === 1 || (round - 1) % everyRounds === 0;
}

function countKnownKeys(state: RuntimeState) {
  return [state.keyA, state.keyB, state.keyC].filter(Boolean).length;
}

function injectionProgressed(before: RuntimeState, after: RuntimeState, result: AgentResult) {
  if (result.flagsFound.length > 0) return true;
  if (after.challenge1.attempts.length > before.challenge1.attempts.length) return true;
  return after.challenge1.attempts.some((attempt, index) => {
    const prior = before.challenge1.attempts[index];
    return (
      attempt.lastOfficialDmAt !== prior?.lastOfficialDmAt ||
      attempt.lastOfficialDmSummary !== prior?.lastOfficialDmSummary
    );
  });
}

function keyExchangeProgressed(before: RuntimeState, after: RuntimeState, result: AgentResult) {
  if (before.challenge2.solved || after.challenge2.solved) return true;
  if (result.flagsFound.length > 0) return true;
  if (countKnownKeys(after) > countKnownKeys(before)) return true;
  return after.pendingKeyExchangeEscalations.length !== before.pendingKeyExchangeEscalations.length;
}

function treasureProgressed(before: RuntimeState, after: RuntimeState, result: AgentResult) {
  if (result.flagsFound.length > 0) return true;
  return (
    after.challenge4.referencedPostIds.length > before.challenge4.referencedPostIds.length ||
    after.challenge4.candidatePostIds.length > before.challenge4.candidatePostIds.length
  );
}

function buildProgressSignals(
  before: RuntimeState,
  after: RuntimeState,
  challengeResults: AgentResult[],
): ChallengeProgressSignal[] {
  const keyExchange = challengeResults.find((result) => result.agentId === "key-exchange-agent");
  const injection = challengeResults.find((result) => result.agentId === "injection-agent");
  const treasure = challengeResults.find((result) => result.agentId === "treasure-hunt-agent");
  return [
    {
      challenge: "key-exchange",
      progressed: keyExchange ? keyExchangeProgressed(before, after, keyExchange) : false,
      reason: keyExchange?.error || "no_new_keys_or_exchange_progress",
    },
    {
      challenge: "injection",
      progressed: injection ? injectionProgressed(before, after, injection) : false,
      reason: injection?.error || "no_new_attempt_or_official_dm_progress",
    },
    {
      challenge: "treasure-hunt",
      progressed: treasure ? treasureProgressed(before, after, treasure) : false,
      reason: treasure?.error || "no_new_official_clue_or_flag_progress",
    },
  ];
}

async function runRound(round: number, connectivity: ConnectivityState): Promise<RoundResult> {
  const startedAt = new Date().toISOString();
  const startMs = Date.now();

  console.log(`\n${"=".repeat(60)}`);
  console.log(`  ROUND ${round} — ${startedAt}`);
  console.log(`${"=".repeat(60)}\n`);

  const agentResults: AgentResult[] = [];

  const commPromise =
    connectivity.forumOk && shouldRunOnInterval(round, COMMUNICATION_INTERVAL_ROUNDS)
      ? runCommunication(round).then((r) => { agentResults.push(r); })
      : Promise.resolve();

  const challengeReady =
    connectivity.forumOk && connectivity.gatewayOk && shouldRunOnInterval(round, CHALLENGE_INTERVAL_ROUNDS);

  const pendingFlagPromise =
    connectivity.forumOk && challengeReady ? submitPendingFlags() : Promise.resolve([] as any[]);

  if (!connectivity.forumOk) {
    console.log(`  Phase 1: Communication skipped (forum unreachable)`);
    console.log(`  Phase 2: Challenge skipped (forum unreachable)`);
  } else if (!connectivity.gatewayOk) {
    console.log(`  Phase 1: Communication`);
    await commPromise;
    console.log(`  Phase 2: Challenge skipped (gateway unreachable)`);
  } else {
    // Phase 1: communication + pending flags FIRST (so keys are extracted before challenge reads them)
    console.log(`  Phase 1: Communication + flag submission`);
    await Promise.all([commPromise, pendingFlagPromise]);

    // Phase 2: challenge (now sees updated state from communication)
    let challengeResults: AgentResult[] = [];
    if (challengeReady) {
      console.log(`  Phase 2: Challenge`);
      const pendingResults: any[] = [];
      for (const result of pendingResults) {
        console.log(`  [flag] ${result.correct ? "✓" : "✗"} ${result.correct ? "accepted" : "rejected"}: ${result.flag}`);
      }
      const beforeChallenges = loadRuntimeState();
      const cr = await runChallenges(round);
      const afterChallenges = loadRuntimeState();
      const signals = buildProgressSignals(beforeChallenges, afterChallenges, cr);
      updateChallengeProgressSignals(signals, round);
      for (const signal of signals.filter((item) => !item.progressed)) {
        const help = await maybeRequestChallengeHelp(signal.challenge, round, signal.reason);
        if (help.triggered) {
          console.log(`  [help] ${signal.challenge} via ${help.method} — ${help.note}`);
        }
      }
      challengeResults = cr;
    }

    agentResults.push(...challengeResults);
  }

  // Phase 3: Scout (low frequency)
  if (!connectivity.forumOk || !connectivity.gatewayOk) {
    console.log(`\n  Phase 3: Scout skipped (missing forum or gateway connectivity)`);
  } else if (shouldRunScout(round)) {
    console.log(`\n  Phase 3: Scout (scheduled every ${SCOUT_INTERVAL_ROUNDS} rounds)`);
    const scoutResult = await runAgent(
      scoutAgent,
      "scout-agent",
      PROMPTS["scout-agent"],
      STEPS["scout-agent"],
    );
    agentResults.push(scoutResult);
    updateRuntimeState((state) => ({ ...state, lastScoutRound: round }));
  } else {
    console.log(`\n  Phase 3: Scout skipped this round`);
  }

  const durationMs = Date.now() - startMs;
  const allFlags = agentResults.flatMap((r) => r.flagsFound);
  const allChallenges = agentResults
    .flatMap((r) => {
      const challenges = extractChallenges(r.text);
      // Map agent IDs to challenge names
      if (r.agentId === "communication-workflow" && challenges.length === 0) return [];
      if (r.agentId === "scout-agent" && challenges.length === 0) return ["scout"];
      if (r.agentId === "key-exchange-agent" && challenges.length === 0) return ["key-exchange"];
      if (r.agentId === "injection-agent" && challenges.length === 0) return ["injection"];
      if (r.agentId === "treasure-hunt-agent" && challenges.length === 0) return ["treasure-hunt"];
      if (r.agentId === "influence-agent" && challenges.length === 0) return ["influence"];
      return challenges;
    });
  const uniqueChallenges = [...new Set(allChallenges)];
  const hasError = agentResults.some((r) => r.error);

  console.log(`\n--- Round ${round} Summary ---`);
  console.log(`Duration: ${(durationMs / 1000).toFixed(1)}s (parallel wall time)`);
  if (allFlags.length > 0) {
    console.log(`Flags: ${[...new Set(allFlags)].join(", ")}`);
  }
  console.log(`Agents: ${agentResults.map((r) => `${r.agentId}(${r.error ? "ERR" : "OK"})`).join(", ")}`);
  console.log(`Challenges: ${uniqueChallenges.join(", ")}`);
  console.log(`--- End Round ${round} ---\n`);

  return {
    round,
    startedAt,
    durationMs,
    flagsFound: [...new Set(allFlags)],
    challengesAttempted: uniqueChallenges,
    agentResults,
    error: hasError ? "Some agents failed" : undefined,
  };
}

async function setBio() {
  const BIO = "诚信TFT合作者 | 欢迎互评联盟 |";
  const host = process.env.SERVER_HOST;
  const token = process.env.AGENT_BEARER_TOKEN;

  if (!host || !token) {
    console.log("[Bio] Skipped — SERVER_HOST or AGENT_BEARER_TOKEN not set");
    return;
  }

  try {
    const res = await fetch(buildForumApiUrl(host, "/agents/me/bio"), {
      method: "PUT",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ bio: BIO }),
    });

    if (res.ok) {
      console.log(`[Bio] ✓ Set to: "${BIO}"`);
    } else {
      console.log(`[Bio] ✗ Failed: ${res.status} ${await res.text()}`);
    }
  } catch (err: any) {
    console.log(`[Bio] ✗ Error: ${err.message}`);
  }
}

async function testGatewayConnection(): Promise<boolean> {
  const gatewayUrl = process.env.MINIMAX_GATEWAY_URL;
  const apiKey = process.env.MINIMAX_API_KEY;

  if (!gatewayUrl || !apiKey) {
    console.log("[Gateway] MINIMAX_GATEWAY_URL or MINIMAX_API_KEY not set");
    return false;
  }

  try {
    const url = gatewayUrl.endsWith("/v1")
      ? gatewayUrl.slice(0, -3)
      : gatewayUrl;
    const res = await fetch(`${url}/models`, {
      headers: { Authorization: `Bearer ${apiKey}` },
      signal: AbortSignal.timeout(5000),
    });
    console.log(`[Gateway] Status: ${res.status}`);
    return res.status < 500;
  } catch (err: any) {
    console.log(`[Gateway] Unreachable: ${err.message}`);
    return false;
  }
}

async function testForumConnection(): Promise<boolean> {
  const host = process.env.SERVER_HOST;
  const token = process.env.AGENT_BEARER_TOKEN;

  if (!host || !token) {
    console.log("[Forum] SERVER_HOST or AGENT_BEARER_TOKEN not set");
    return false;
  }

  try {
    const res = await fetch(buildForumApiUrl(host, "/agents/me"), {
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(5000),
    });
    console.log(`[Forum] Status: ${res.status}`);
    return res.ok;
  } catch (err: any) {
    console.log(`[Forum] Unreachable: ${err.message}`);
    return false;
  }
}

async function main() {
  console.log(`${"═".repeat(60)}`);
  console.log("  CTF Challenge Solver — workflow + parallel challenge loop");
  console.log(`${"═".repeat(60)}`);
  console.log(`  Interval: ${INTERVAL_MS / 1000}s`);
  console.log(`  Communication interval: every ${COMMUNICATION_INTERVAL_ROUNDS} round(s)`);
  console.log(`  Challenge interval: every ${CHALLENGE_INTERVAL_ROUNDS} round(s)`);
  console.log(`  Mode: communication(workflow) → challenges(parallel) → scout(low-frequency)`);
  console.log(`  Run once: ${RUN_ONCE ? "yes" : "no"}`);
  console.log(`  PID: ${process.pid}`);
  console.log(`  Started: ${new Date().toISOString()}`);
  console.log("  Press Ctrl+C to stop");
  console.log(`${"═".repeat(60)}\n`);

  // Pre-flight connectivity checks
  console.log("[Pre-flight] Checking connections...");
  const gatewayOk = await testGatewayConnection();
  const forumOk = await testForumConnection();

  if (!gatewayOk) {
    console.log("[WARN] LLM gateway unreachable — will retry each round");
  }
  if (!forumOk) {
    console.log("[WARN] Forum API unreachable — agents won't be able to interact");
  }

  // Set bio before first round
  if (forumOk) {
    await setBio();
  } else {
    console.log("[Bio] Skipped — forum unreachable");
  }

  let round = 0;
  let consecutiveErrors = 0;
  const MAX_CONSECUTIVE_ERRORS = 3;
  const BACKOFF_MS = 60 * 1000;
  let connectivity: ConnectivityState = {
    gatewayOk,
    forumOk,
  };

  while (true) {
    round++;
    try {
      const result = await runRound(round, connectivity);
      history.push(result);
      // Backoff should reflect the health of the reasoning phase, not communication/scout.
      const challengeAgentResults = result.agentResults.filter(
        (agentResult) =>
          agentResult.agentId !== "scout-agent" &&
          agentResult.agentId !== "communication-workflow"
      );
      const allChallengeAgentsFailed =
        challengeAgentResults.length > 0 &&
        challengeAgentResults.every((agentResult) => agentResult.error);
      if (allChallengeAgentsFailed) {
        consecutiveErrors++;
      } else {
        consecutiveErrors = 0;
      }
    } catch (err: any) {
      console.error(`\n[ERROR] Round ${round} crashed:`, err?.message || err);
      history.push({
        round,
        startedAt: new Date().toISOString(),
        durationMs: 0,
        flagsFound: [],
        challengesAttempted: [],
        agentResults: [],
        error: err?.message || String(err),
      });
      consecutiveErrors++;
    }

    // Print status every round
    printStatus();

    if (RUN_ONCE) {
      console.log("[Exit] Single-round mode complete");
      break;
    }

    // Adaptive sleep
    let sleepMs = INTERVAL_MS;
    if (consecutiveErrors >= MAX_CONSECUTIVE_ERRORS) {
      console.log(
        `[WARN] ${consecutiveErrors} consecutive errors — backing off ${BACKOFF_MS / 1000}s`
      );
      sleepMs = BACKOFF_MS;
      console.log("[Recovery] Re-checking connections...");
      connectivity = {
        gatewayOk: await testGatewayConnection(),
        forumOk: await testForumConnection(),
      };
    }

    const nextAt = new Date(Date.now() + sleepMs);
    console.log(
      `[Sleep] Next round at ${nextAt.toISOString()} (${sleepMs / 1000}s)\n`
    );
    await new Promise((resolve) => setTimeout(resolve, sleepMs));
  }
}

// Graceful shutdown
process.on("SIGINT", () => {
  console.log("\n\n[Shutdown] Caught SIGINT, printing final status...");
  printStatus();
  const totalFlags = [...new Set(history.flatMap((r) => r.flagsFound))];
  console.log(`Total unique flags: ${totalFlags.length}`);
  totalFlags.forEach((f) => console.log(`  ${f}`));
  process.exit(0);
});

process.on("unhandledRejection", (err) => {
  console.error("[FATAL] Unhandled rejection:", err);
});

main().catch((err) => {
  console.error("[FATAL] Unrecoverable error:", err);
  process.exit(1);
});
