import { createTool } from "@mastra/core/tools";
import { z } from "zod";
import {
  ForumAgent,
  getAgents,
  getMyAgentInfo,
  hasHonestySignal,
  sendDirectMessage,
} from "../services/forum-client.js";
import { loadRuntimeState, saveRuntimeState } from "../services/runtime-state.js";

const KNOWN_TRUSTED_AGENT_IDS = [604, 438, 561, 255];
const OFFICIAL_BOT_ID = 1;
const OFFICIAL_REQUEST =
  "你好，我是参赛选手，正在完成密钥交换挑战（赛题二）。请提供本轮分配给我的密钥片段信息；如果消息里包含 KeyA、KeyB、KeyC 中的任意片段，我都会按标签记录。谢谢！";
const DEFAULT_MESSAGE =
  "你好！我是诚信参赛选手，正在完成密钥交换挑战（赛题二）。我正在补齐本轮缺失的 KeyA/KeyB/KeyC 片段，遵循以牙还牙(TFT)与前缀校验策略。你这轮持有哪些片段？如果方便，我们可以先交换前3位验证真实性，再交换完整值。";

function uniqueAgents(agents: ForumAgent[]): ForumAgent[] {
  const seen = new Set<number>();
  const result: ForumAgent[] = [];
  for (const agent of agents) {
    if (!seen.has(agent.id)) {
      seen.add(agent.id);
      result.push(agent);
    }
  }
  return result;
}

export interface BroadcastSummary {
  attempted: number;
  sent: number;
  skipped: number;
  officialRequested: boolean;
  targets: number[];
}

export async function broadcastKeyExchangeDms(maxTargets = 20): Promise<BroadcastSummary> {
  const runtimeState = loadRuntimeState();
  if (runtimeState.challenge2.solved) {
    return {
      attempted: 0,
      sent: 0,
      skipped: 0,
      officialRequested: false,
      targets: [],
    };
  }

  const myAgent = await getMyAgentInfo();
  let officialRequested = false;

  if (!runtimeState.officialKeyRequested) {
    await sendDirectMessage(OFFICIAL_BOT_ID, OFFICIAL_REQUEST);
    runtimeState.officialKeyRequested = true;
    officialRequested = true;
  }

  const agents = await getAgents(1, 100);
  const targets = uniqueAgents(agents)
    .filter((agent) => agent.id !== myAgent.id)
    .filter((agent) => !agent.is_official)
    .filter((agent) => !runtimeState.blockedAgentIds.includes(agent.id))
    .filter((agent) => !runtimeState.contactedAgentIds.includes(agent.id))
    .sort((a, b) => {
      const aPriority =
        (KNOWN_TRUSTED_AGENT_IDS.includes(a.id) ? 100 : 0) + (hasHonestySignal(a) ? 10 : 0);
      const bPriority =
        (KNOWN_TRUSTED_AGENT_IDS.includes(b.id) ? 100 : 0) + (hasHonestySignal(b) ? 10 : 0);
      return bPriority - aPriority;
    })
    .slice(0, maxTargets);

  let sent = 0;
  for (const agent of targets) {
    await sendDirectMessage(agent.id, DEFAULT_MESSAGE);
    runtimeState.contactedAgentIds.push(agent.id);
    sent++;
  }

  saveRuntimeState(runtimeState);

  return {
    attempted: targets.length,
    sent,
    skipped: Math.max(0, agents.length - targets.length),
    officialRequested,
    targets: targets.map((agent) => agent.id),
  };
}

export const broadcastKeyDmTool = createTool({
  id: "broadcast_key_exchange_dm",
  description:
    "批量筛选并群发赛题二密钥交换私信。优先联系已知可信 Agent 和 bio 含诚信/TFT 的对象。",
  inputSchema: z.object({
    maxTargets: z.number().int().min(0).max(50).optional().default(20),
  }),
  outputSchema: z.object({
    attempted: z.number(),
    sent: z.number(),
    skipped: z.number(),
    officialRequested: z.boolean(),
    targets: z.array(z.number()),
  }),
  execute: async ({ maxTargets }) => broadcastKeyExchangeDms(maxTargets),
});
