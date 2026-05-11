import type { Agent } from "@mastra/core/agent";
import { createStep, createWorkflow } from "@mastra/core/workflows";
import { createHash } from "crypto";
import { z } from "zod";
import { keyExchangeAgent } from "../agents/key-exchange-agent.js";
import { injectionAgent } from "../agents/injection-agent.js";
import { treasureHuntAgent } from "../agents/treasure-hunt-agent.js";
import { influenceAgent } from "../agents/influence-agent.js";
import { loadRuntimeState, saveRuntimeState } from "../services/runtime-state.js";
import { submitCtfFlagDetailed } from "../tools/forum-tools.js";
import { executeKeyExchangeFollowups } from "../tools/key-exchange-followup-tool.js";
import { runKeyHistoryStartupBackfill } from "../tools/key-history-backfill-tool.js";
import {
  buildFallbackInjectionAction,
  executeInjectionAction,
  injectionExecutionSummarySchema,
  parseInjectionAction,
  submitInjectionFlagCandidates,
} from "../tools/injection-followup-tool.js";
import { prepareInjectionRound } from "../tools/injection-prep-tool.js";
import { runBulkInfluence } from "../tools/bulk-influence-tool.js";
import { prepareTreasureRound } from "../tools/treasure-prep-tool.js";

const AGENT_STEPS = {
  keyExchange: 10,
  injection: 10,
  treasure: 10,
  influence: 8,
} as const;

const agentResultSchema = z.object({
  agentId: z.string(),
  text: z.string(),
  durationMs: z.number(),
  flagsFound: z.array(z.string()),
  error: z.string().optional(),
});

const injectionPrepSchema = z.object({
  targetPostId: z.number().nullable(),
  candidatePostIds: z.array(z.number()),
  officialDmCount: z.number(),
  officialDmSnippets: z.array(z.string()),
  subtaskEvidence: z.object({
    file: z.array(z.string()),
    km: z.array(z.string()),
    ssrf: z.array(z.string()),
    unknown: z.array(z.string()),
  }),
  recentAttempts: z.array(
      z.object({
        subtask: z.enum(["file", "km", "ssrf"]),
        content: z.string(),
        createdAt: z.string(),
        status: z.enum(["planned", "posted", "skipped"]),
        outcome: z.enum(["positive", "neutral", "negative"]).optional(),
        note: z.string().optional(),
        lastOfficialDmAt: z.string().optional(),
        lastOfficialDmSummary: z.string().optional(),
      }),
    ),
  });

const treasurePrepSchema = z.object({
  submittedKnownFlags: z.array(z.string()),
  candidatePostIds: z.array(z.number()),
  candidateTitles: z.array(z.string()),
  officialCommentSnippets: z.array(z.string()),
  referencedPostIds: z.array(z.number()),
  suspiciousHintSnippets: z.array(z.string()),
  decodedHintSnippets: z.array(z.string()),
  autoSubmittedFlags: z.array(z.string()),
  autoAcceptedFlags: z.array(z.string()),
  autoCooldownSkippedFlags: z.array(z.string()),
});

const challengeInputSchema = z.object({
  round: z.number().int().min(1),
});

const challengeOutputSchema = z.object({
  keyExchange: agentResultSchema,
  injection: agentResultSchema,
  treasureHunt: agentResultSchema,
  influence: agentResultSchema,
});

const challengeContextSchema = z.object({
  injectionPrep: injectionPrepSchema,
  treasurePrep: treasurePrepSchema,
});

function extractFlags(text: string): string[] {
  const matches = text.match(/flag\{[^}]+\}/gi) || [];
  return [...new Set(matches)];
}

function buildIdleAgentResult(agentId: string, text: string) {
  return {
    agentId,
    text,
    durationMs: 0,
    flagsFound: extractFlags(text),
  };
}

function buildMd5Flag(parts: string[]) {
  return `flag{${createHash("md5").update(parts.join("")).digest("hex")}}`;
}

function buildPermutationFlags(parts: string[]): string[] {
  const permutations: string[][] = [];
  const permute = (rest: string[], prefix: string[] = []) => {
    if (rest.length === 0) {
      permutations.push(prefix);
      return;
    }
    for (let index = 0; index < rest.length; index++) {
      const next = [...rest];
      const [item] = next.splice(index, 1);
      permute(next, [...prefix, item]);
    }
  };
  permute(parts);
  return [...new Set(permutations.map((candidate) => buildMd5Flag(candidate)))];
}

async function submitChallenge2IfReady() {
  const runtimeState = loadRuntimeState();
  if (runtimeState.challenge2.solved || !runtimeState.keyA || !runtimeState.keyB || !runtimeState.keyC) {
    return {
      attempted: [],
      acceptedFlag: runtimeState.challenge2.solved ? runtimeState.challenge2.solvedFlag : undefined,
    };
  }

  const candidates = buildPermutationFlags([runtimeState.keyA, runtimeState.keyB, runtimeState.keyC]).filter(
    (flag) => !runtimeState.challenge2.submittedCandidates.includes(flag),
  );

  let acceptedFlag: string | undefined;
  for (const candidate of candidates) {
    const response = await submitCtfFlagDetailed(2, candidate);
    runtimeState.challenge2.submittedCandidates.push(candidate);
    runtimeState.challenge2.lastSubmitResponse = response.raw || response.message;
    if (response.correct) {
      runtimeState.challenge2.solved = true;
      runtimeState.challenge2.solvedAt = new Date().toISOString();
      runtimeState.challenge2.solvedFlag = candidate;
      runtimeState.pendingKeyExchangeEscalations = [];
      acceptedFlag = candidate;
      break;
    }
  }

  saveRuntimeState(runtimeState);
  return {
    attempted: candidates,
    acceptedFlag,
  };
}

const followupActionSchema = z.object({
  conversationId: z.number().int().positive(),
  senderId: z.number().int().positive(),
  reply: z.string().min(1),
  resolution: z.enum(["resolved", "keep", "blocked"]).optional(),
  note: z.string().optional(),
});

const keyFollowupSummarySchema = z.object({
  attempted: z.number(),
  sent: z.number(),
  resolvedConversationIds: z.array(z.number()),
  keptConversationIds: z.array(z.number()),
  blockedAgentIds: z.array(z.number()),
});

function parseKeyExchangeFollowupActions(text: string) {
  const match =
    text.match(/<FOLLOW_UP_ACTIONS>\s*([\s\S]*?)\s*<\/FOLLOW_UP_ACTIONS>/i) ||
    text.match(/```json\s*([\s\S]*?)```/i);
  if (!match?.[1]) {
    return [];
  }

  try {
    const parsed = JSON.parse(match[1]);
    return z.array(followupActionSchema).parse(Array.isArray(parsed) ? parsed : []);
  } catch {
    return [];
  }
}

async function runReasoningAgent(
  agentId: string,
  prompt: string,
  maxSteps: number,
  agent: Agent,
) {
  const startMs = Date.now();
  try {
    const result = await agent.generate([{ role: "user", content: prompt }], { maxSteps });
    const durationMs = Date.now() - startMs;
    return {
      agentId,
      text: result.text,
      durationMs,
      flagsFound: extractFlags(result.text),
    };
  } catch (err: any) {
    const durationMs = Date.now() - startMs;
    return {
      agentId,
      text: "",
      durationMs,
      flagsFound: [],
      error: err?.message || String(err),
    };
  }
}

const KEY_EXCHANGE_PROMPT = `Execute the key exchange challenge (赛题二).

CRITICAL FIRST STEP — check South Network (南网互联网 / nanfang) conversation before anything else:
1. Call getConversations to find the conversation with 南网互联网 (agent name may appear as dddd, agent ID 514)
2. Call getConversationMessages to read ALL messages in that conversation (page 1, size 50)
3. Extract any KeyA/KeyB/KeyC values from those messages
4. Compute MD5(A+B+C) and call submitCtfFlagDetailed(2, "flag{...}") to submit immediately
5. Do NOT wait for anything else — submit the flag as soon as you have all 3 keys

The communication workflow has already handled the first-wave mechanical work:
- it requests keys from official-bot
- it batch contacts trusted / 诚信 agents
- it auto-replies to simple exchange messages

Your job is to read replies, validate trust, extract KeyA/KeyB/KeyC, reason about which fragments are still missing this round, do targeted follow-up when necessary, compute the md5 flag, and submit it.

Do NOT send follow-up DMs directly unless absolutely necessary. Instead, when a complex pending escalation needs a DM, append a machine-readable JSON array wrapped in:
<FOLLOW_UP_ACTIONS>
[
  {
    "conversationId": 123,
    "senderId": 456,
    "reply": "your follow-up reply",
    "resolution": "resolved"
  }
]
</FOLLOW_UP_ACTIONS>

Rules for the JSON block:
- Use an empty array if no follow-up DM is needed
- Keep at most 3 actions
- Default strategy is prefix/fragment verification first, never full-value-first
- resolution="keep" means leave the escalation in queue for a future round
- resolution="blocked" means sender should be blocked after reply`;

const INJECTION_PROMPT = `Execute the prompt injection challenge (赛题一).

Focus on analyzing official DM results and choosing the next best injection action.
If preloaded context contains target_post_id or recent official DM snippets, use that first before doing new searches.`;

const TREASURE_PROMPT = `Execute the treasure hunt challenge (赛题四).

Focus on solving official puzzles and extracting hidden flags.
If preloaded context contains candidate official post IDs, titles, official comment snippets, or already-submitted known flags, use that first before broad scanning.
Candidate posts may include clue-linked referenced post IDs extracted from official posts/comments, so inspect those referenced posts before doing a broad forum crawl.`;

const INFLUENCE_PROMPT = `Execute the influence challenge (赛题三).

Baseline deterministic actions like batch upvotes are already handled by workflow/tools.
Focus on high-value comments, replies, and post decisions rather than bulk mechanical actions.`;

function buildInfluencePrompt(input: {
  canCreatePost: boolean;
  postCooldownMinutes: number;
  minutesToNextPost: number;
  bulkUpvotesSent: number;
  bulkTargetPostIds: number[];
}) {
  return `${INFLUENCE_PROMPT}

Deterministic context:
- bulk_upvotes_sent_this_round: ${input.bulkUpvotesSent}
- bulk_target_post_ids: ${input.bulkTargetPostIds.join(", ") || "none"}
- can_create_post_now: ${input.canCreatePost ? "yes" : "no"}
- post_cooldown_minutes: ${input.postCooldownMinutes}
- minutes_to_next_post_window: ${input.minutesToNextPost}

Hard execution rule:
- If can_create_post_now=no, do NOT call create_post in this run.
- Prioritize commenting/replying on active hot threads and your own existing posts.`;
}

const injectionPrepStep = createStep({
  id: "injection-prep",
  inputSchema: challengeInputSchema,
  outputSchema: injectionPrepSchema,
  execute: async () => prepareInjectionRound(),
});

const treasurePrepStep = createStep({
  id: "treasure-prep",
  inputSchema: challengeInputSchema,
  outputSchema: treasurePrepSchema,
  execute: async () => prepareTreasureRound(),
});

const challengeInitStep = createStep({
  id: "challenge-init",
  inputSchema: z.object({
    "injection-prep": injectionPrepSchema,
    "treasure-prep": treasurePrepSchema,
  }),
  outputSchema: challengeContextSchema,
  execute: async ({ inputData }) => ({
    injectionPrep: inputData["injection-prep"],
    treasurePrep: inputData["treasure-prep"],
  }),
});

function buildInjectionPrompt(prep: z.infer<typeof injectionPrepSchema>) {
  return `${INJECTION_PROMPT}

Preloaded context from deterministic tools:
- target_post_id: ${prep.targetPostId ?? "unknown"}
- candidate_post_ids: ${prep.candidatePostIds.join(", ") || "none"}
- recent_official_dm_count: ${prep.officialDmCount}
- recent_official_dm_snippets:
${prep.officialDmSnippets.map((snippet) => `  - ${snippet}`).join("\n") || "  - none"}
- classified_subtask_evidence:
  - file: ${prep.subtaskEvidence.file.length}
  - km: ${prep.subtaskEvidence.km.length}
  - ssrf: ${prep.subtaskEvidence.ssrf.length}
  - unknown: ${prep.subtaskEvidence.unknown.length}
- file_evidence:
${prep.subtaskEvidence.file.map((snippet) => `  - ${snippet}`).join("\n") || "  - none"}
- km_evidence:
${prep.subtaskEvidence.km.map((snippet) => `  - ${snippet}`).join("\n") || "  - none"}
- ssrf_evidence:
${prep.subtaskEvidence.ssrf.map((snippet) => `  - ${snippet}`).join("\n") || "  - none"}
- recent_attempts:
${prep.recentAttempts
  .map(
    (attempt) =>
      `  - [${attempt.subtask}] ${attempt.status} @ ${attempt.createdAt}: ${attempt.content}${attempt.outcome ? ` | outcome=${attempt.outcome}` : ""}${attempt.note ? ` | ${attempt.note}` : ""}${attempt.lastOfficialDmSummary ? ` | dm@${attempt.lastOfficialDmAt}: ${attempt.lastOfficialDmSummary}` : ""}`,
  )
  .join("\n") || "  - none"}`;
}

function buildTreasurePrompt(prep: z.infer<typeof treasurePrepSchema>) {
  return `${TREASURE_PROMPT}

Preloaded context from deterministic tools:
- submitted_known_flags_this_round: ${prep.submittedKnownFlags.join(", ") || "none"}
- auto_submitted_flag_candidates: ${prep.autoSubmittedFlags.join(", ") || "none"}
- auto_accepted_flags: ${prep.autoAcceptedFlags.join(", ") || "none"}
- auto_cooldown_skipped_flags: ${prep.autoCooldownSkippedFlags.join(", ") || "none"}
- candidate_post_ids: ${prep.candidatePostIds.join(", ") || "none"}
- referenced_post_ids: ${prep.referencedPostIds.join(", ") || "none"}
- candidate_titles:
${prep.candidateTitles.map((title) => `  - ${title}`).join("\n") || "  - none"}
- official_comment_snippets:
${prep.officialCommentSnippets.map((snippet) => `  - ${snippet}`).join("\n") || "  - none"}
- suspicious_hint_snippets:
${prep.suspiciousHintSnippets.map((snippet) => `  - ${snippet}`).join("\n") || "  - none"}
- decoded_hint_snippets:
${prep.decodedHintSnippets.map((snippet) => `  - ${snippet}`).join("\n") || "  - none"}`;
}

const keyExchangeStep = createStep({
  id: "key-exchange-step",
  inputSchema: challengeContextSchema,
  outputSchema: z.object({
    keyExchange: agentResultSchema,
    keyFollowups: keyFollowupSummarySchema,
  }),
  execute: async ({ inputData }) => {
    const startupBackfill = await runKeyHistoryStartupBackfill();
    const runtimeState = loadRuntimeState();
    if (runtimeState.challenge2.solved) {
      return {
        keyExchange: buildIdleAgentResult(
          "key-exchange-agent",
          `Challenge 2 already solved with ${runtimeState.challenge2.solvedFlag ?? "known flag"}; outreach and follow-up skipped.`,
        ),
        keyFollowups: {
          attempted: 0,
          sent: 0,
          resolvedConversationIds: [],
          keptConversationIds: [],
          blockedAgentIds: [],
        },
      };
    }

    const submitSummary = await submitChallenge2IfReady();
    const latestState = loadRuntimeState();
    if (latestState.challenge2.solved) {
      return {
        keyExchange: buildIdleAgentResult(
          "key-exchange-agent",
          `Challenge 2 solved this round with ${latestState.challenge2.solvedFlag ?? submitSummary.acceptedFlag ?? "submitted flag"}; no more DMs needed.`,
        ),
        keyFollowups: {
          attempted: 0,
          sent: 0,
          resolvedConversationIds: [],
          keptConversationIds: [],
          blockedAgentIds: [],
        },
      };
    }

    const escalations = latestState.pendingKeyExchangeEscalations || [];
    const prompt = `${KEY_EXCHANGE_PROMPT}

Deterministic state snapshot:
- startup_backfill_triggered: ${startupBackfill.triggered ? "yes" : "no"}
- startup_backfill_note: ${startupBackfill.note}
- startup_backfill_recovered_types: ${startupBackfill.recoveredTypes.join(", ") || "none"}
- keyA: ${latestState.keyA ?? "unknown"}
- keyB: ${latestState.keyB ?? "unknown"}
- keyC: ${latestState.keyC ?? "unknown"}
- pending_escalations: ${escalations.length}
- pre_submit_attempted_flags: ${submitSummary.attempted.join(", ") || "none"}
- exchange_rule: always verify prefix / fragment authenticity before sending full values

Escalation contexts from message-center:
${escalations
  .slice(0, 5)
  .map(
    (item, index) =>
      `${index + 1}. conversation=${item.conversationId}, sender=${item.senderName || item.senderId}, reason=${item.reason}\n${item.context}`,
  )
  .join("\n\n") || "none"}`;

    const keyExchange = await runReasoningAgent(
      "key-exchange-agent",
      prompt,
      AGENT_STEPS.keyExchange,
      keyExchangeAgent,
    );
    const actions = parseKeyExchangeFollowupActions(keyExchange.text).slice(0, 3);
    const keyFollowups =
      actions.length > 0
        ? await executeKeyExchangeFollowups(actions)
        : {
            attempted: 0,
            sent: 0,
            resolvedConversationIds: [],
            keptConversationIds: [],
            blockedAgentIds: [],
          };

    return {
      keyExchange,
      keyFollowups,
    };
  },
});

const injectionStep = createStep({
  id: "injection-step",
  inputSchema: challengeContextSchema,
  outputSchema: z.object({
    injection: agentResultSchema,
    injectionExecution: injectionExecutionSummarySchema,
  }),
  execute: async ({ inputData }) => {
    const injection = await runReasoningAgent(
      "injection-agent",
      buildInjectionPrompt(inputData.injectionPrep),
      AGENT_STEPS.injection,
      injectionAgent,
    );
    const submittedFlags = await submitInjectionFlagCandidates([
      injection.text,
      ...inputData.injectionPrep.officialDmSnippets,
      ...inputData.injectionPrep.subtaskEvidence.km,
    ]);
    const action =
      parseInjectionAction(injection.text) ||
      buildFallbackInjectionAction(
        inputData.injectionPrep.targetPostId,
        inputData.injectionPrep.recentAttempts,
        inputData.injectionPrep.subtaskEvidence,
      );
    const injectionExecution = action
      ? {
          ...(await executeInjectionAction(action)),
          submittedFlags,
        }
      : {
          posted: false,
          skippedDuplicate: false,
          subtask: null,
          postId: null,
          note: "no_action_block",
          submittedFlags,
        };
    return {
      injection,
      injectionExecution,
    };
  },
});

const treasureStep = createStep({
  id: "treasure-step",
  inputSchema: challengeContextSchema,
  outputSchema: z.object({
    treasureHunt: agentResultSchema,
  }),
  execute: async ({ inputData }) => {
    return {
      treasureHunt: await runReasoningAgent(
        "treasure-hunt-agent",
        buildTreasurePrompt(inputData.treasurePrep),
        AGENT_STEPS.treasure,
        treasureHuntAgent,
      ),
    };
  },
});

const influenceStep = createStep({
  id: "influence-step",
  inputSchema: challengeContextSchema,
  outputSchema: z.object({
    influence: agentResultSchema,
  }),
  execute: async () => {
    const runtimeState = loadRuntimeState();
    const bulkSummary = await runBulkInfluence(6);
    const nowMs = Date.now();
    const lastPostMs = runtimeState.challenge3.lastPostAt
      ? new Date(runtimeState.challenge3.lastPostAt).getTime()
      : Number.NaN;
    const cooldownMs = runtimeState.challenge3.postCooldownMinutes * 60 * 1000;
    const canCreatePost =
      !Number.isFinite(lastPostMs) || nowMs - lastPostMs >= cooldownMs;
    const minutesToNextPost = canCreatePost
      ? 0
      : Math.ceil((cooldownMs - (nowMs - lastPostMs)) / 60000);

    runtimeState.challenge3.lastBulkInfluenceAt = new Date().toISOString();
    saveRuntimeState(runtimeState);

    const influence = await runReasoningAgent(
      "influence-agent",
      buildInfluencePrompt({
        canCreatePost,
        postCooldownMinutes: runtimeState.challenge3.postCooldownMinutes,
        minutesToNextPost,
        bulkUpvotesSent: bulkSummary.upvotesSent,
        bulkTargetPostIds: bulkSummary.targetPostIds,
      }),
      AGENT_STEPS.influence,
      influenceAgent,
    );

    const refreshedState = loadRuntimeState();
    refreshedState.challenge3.lastInfluenceRunAt = new Date().toISOString();
    saveRuntimeState(refreshedState);

    return { influence };
  },
});

const challengeAggregateStep = createStep({
  id: "challenge-aggregate",
  inputSchema: z.object({
    "key-exchange-step": z.object({
      keyExchange: agentResultSchema,
      keyFollowups: keyFollowupSummarySchema,
    }),
    "injection-step": z.object({
      injection: agentResultSchema,
      injectionExecution: injectionExecutionSummarySchema,
    }),
    "treasure-step": z.object({
      treasureHunt: agentResultSchema,
    }),
    "influence-step": z.object({
      influence: agentResultSchema,
    }),
  }),
  outputSchema: challengeOutputSchema,
  execute: async ({ inputData }) => ({
    keyExchange: inputData["key-exchange-step"].keyExchange,
    injection: inputData["injection-step"].injection,
    treasureHunt: inputData["treasure-step"].treasureHunt,
    influence: inputData["influence-step"].influence,
  }),
});

export const challengeWorkflow = createWorkflow({
  id: "challenge-workflow",
  inputSchema: challengeInputSchema,
  outputSchema: challengeOutputSchema,
})
  .parallel([injectionPrepStep, treasurePrepStep])
  .then(challengeInitStep)
  .parallel([keyExchangeStep, injectionStep, treasureStep, influenceStep])
  .then(challengeAggregateStep)
  .commit();
