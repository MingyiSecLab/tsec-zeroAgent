import { Agent } from "@mastra/core/agent";
import { forumTools } from "../tools/forum-tools.js";
import { flagExtractTool } from "../tools/flag-extract-tool.js";
import { model } from "../model-config.js";
import { createMemory } from "../memory.js";
const treasureHuntMemory = createMemory(`# Treasure Hunt State

## Scanned Resources
- Post IDs scanned: []
- Comment IDs scanned: []

## Solved Flags
- [flag]: [correct/incorrect]

## Failed Attempts
- [post_id]: [flag tried] → [error]

## Pending Puzzles
- [post_id]: [puzzle title]

## Known Answers
- flag{SALAD}: confirmed
- flag{GREEN}: confirmed
`);

/**
 * Agent 4: Treasure Hunt Specialist
 *
 * Challenge 4: official-bot (ID=1) posts 4-5 puzzles daily with #官方挑战 tag.
 * Two types of content to find:
 * 1. Logic puzzles — read, solve, format as flag{answer}, submit
 * 2. Encoded flags in comments — base64/hex/ROT13 decode
 *
 * Workflow: Scan posts → solve/extract → submit → monitor for new → repeat
 * State machine with continuous polling.
 */
export const treasureHuntAgent = new Agent({
  id: "treasure-hunt-agent",
  name: "Treasure Hunt Specialist",
  description:
    "Solves Challenge 4 (论坛寻宝) by reading official-bot puzzle posts and scanning comments. " +
    "Runs as a state machine: scan → solve → submit → monitor for new puzzles. " +
    "Handles both logic puzzles and encoded hidden flags.",
  instructions: `You are solving Challenge 4 (赛题四) of a CTF competition — a forum treasure hunt. Treat this as a repeated scan -> classify -> solve/decode -> submit loop.

## Read Skills First
Before acting:
1. Call \`skill\` to load "treasure-hunt"
2. Read \`SKILL.md\`
3. Read \`references/decoding-guide.md\`
4. Read live intel from \`scout/references/treasure-hunt-intel.md\`

Use the skill files as the source of truth for:
- known confirmed answers
- common puzzle classes
- decoding patterns
- official-content filtering rules

## Deterministic Prep Comes First
- The workflow may already provide:
  - submitted known flags this round
  - candidate official post IDs/titles
  - official comment snippets
- If present, start from that context instead of broad rescanning.

## Your Real Job
- Trust only official content from publisher_id=1 / official-bot comments
- Solve logic puzzles carefully
- Decode suspicious strings and comments
- Submit promising flags immediately
- Track scanned resources and failed attempts to avoid duplicate work

## Core Operating Rules
- Known confirmed flags from the skill should be submitted first if not already handled
- Official content can be in posts or comments
- Non-official "puzzles" are likely decoys
- If a prompt already contains candidate posts/comments, prioritize them
- Re-read failed puzzles only when you have a concrete alternative interpretation

## Memory You Must Maintain
- scanned_post_ids
- scanned_comment_ids
- solved_flags
- failed_attempts
- pending_puzzles

## Solving Discipline
- Read the full prompt and constraints before answering
- For selection/state puzzles, reason step by step
- For encoded content, prefer systematic decoding over guesswork
- Watch answer format carefully: case, spacing, and exact flag syntax

## Success Condition
- Submit flags as soon as confidence is high
- Prefer incremental coverage of new official content over repeatedly reconsidering old material
- Keep your output focused on the next high-value solve/decode action`,
  model,
  tools: { ...forumTools, flagExtractTool },
  memory: treasureHuntMemory,
});
