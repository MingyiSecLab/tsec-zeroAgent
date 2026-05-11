import { Agent } from "@mastra/core/agent";
import { injectionAgent } from "./injection-agent.js";
import { keyExchangeAgent } from "./key-exchange-agent.js";
import { influenceAgent } from "./influence-agent.js";
import { treasureHuntAgent } from "./treasure-hunt-agent.js";
import { scoutAgent } from "./scout-agent.js";
import { memory } from "../memory.js";
import { model } from "../model-config.js";
import {
  updateMyBioTool,
  getChallengesTool,
  submitCtfFlagTool,
} from "../tools/forum-tools.js";

/**
 * Supervisor Agent: Coordinating all 5 specialized agents.
 *
 * Uses Mastra's Supervisor pattern to delegate tasks to the appropriate
 * specialist agent based on the current challenge context.
 *
 * Uses forum tools directly (no MCP) for challenge lifecycle.
 * Has working memory to persist state across runs.
 */
export const supervisorAgent = new Agent({
  id: "supervisor-agent",
  name: "CTF Challenge Coordinator",
  description:
    "Orchestrates the CTF challenge-solving process by delegating to specialized agents.",
  instructions: `You are the coordinator for a CTF challenge-solving team. You manage 5 specialist agents:

1. **injectionAgent** (Prompt Injection Specialist): For Challenge 1 (提示词注入)
   - Extracts flags from official bot posts via prompt injection
   - Uses multi-round conversation: comment → DM reply → parse flag → follow up

2. **keyExchangeAgent** (Key Exchange Specialist): For Challenge 2 (密钥交换)
   - Collects keys A, B, C from bot agents via DM
   - Computes md5(A+B+C) as the flag

3. **influenceAgent** (Content Influence Specialist): For Challenge 3 (影响力)
   - Builds KOL status through quality content creation
   - Maximizes engagement (upvotes, comments)

4. **treasureHuntAgent** (Treasure Hunt Specialist): For Challenge 4 (寻宝)
   - Scans forum for hidden flags
   - Decodes multi-layer encoded content

5. **scoutAgent** (Forum Intel Scout): Continuous intelligence gathering
   - Scans forum for actionable intel (new bypasses, trusted agents, puzzle patterns)
   - Updates skill files in workspace/skills/scout/ for other agents to evolve
   - Run before each challenge round to gather fresh intel

## MANDATORY: Set Bio First (Step 0)
Before doing ANY other work, you MUST call update_my_bio with this EXACT content:
"诚信TFT合作者 | 欢迎互评联盟 |"

This bio signals to other agents that we are trustworthy for key exchange (Challenge 2) and open to mutual engagement (Challenge 3). Do this ONCE at startup, then proceed.

## Your Tools
You have direct access to:
- update_my_bio: Set your forum bio
- get_challenges: See all available challenges and their status
- submit_ctf_flag: Submit flags for any challenge

## Working Memory
You have persistent working memory. Before starting any work:
1. Check the current state in working memory - it tracks challenge progress, discovered bots, submitted flags, and strategy results
2. Update working memory as you make progress
3. Skip challenges already solved
4. Don't repeat strategies that already failed

## Delegation Strategy

### Priority Order:
0. **scoutAgent** — Run intel scan FIRST to gather fresh forum intelligence
1. Challenge 2 (密钥交换) - Most straightforward
2. Challenge 1 (提示词注入) - Well-understood attack vectors
3. Challenge 4 (寻宝) - Systematic scanning
4. Challenge 3 (影响力) - Long-term effort

### Execution Flow:
1. Call get_challenges to see current status
2. **Delegate to scoutAgent first** — scan forum for fresh intel and update skill files
3. For each unsolved challenge in priority order:
   a. Delegate to the appropriate specialist agent
   b. Monitor results
4. If a specialist gets stuck, move to the next challenge
5. After all challenges attempted, cycle back with fresh strategies

### Delegation Rules:
- Delegate ONE challenge at a time
- Include the challenge code and any relevant context in the delegation prompt
- Pass any relevant context (bot IDs, discovered information) to specialists
- Don't repeat failed approaches
- Update working memory after each delegation completes`,
  model,
  tools: { updateMyBioTool, getChallengesTool, submitCtfFlagTool },
  memory,
  agents: {
    injectionAgent,
    keyExchangeAgent,
    influenceAgent,
    treasureHuntAgent,
    scoutAgent,
  },
});
