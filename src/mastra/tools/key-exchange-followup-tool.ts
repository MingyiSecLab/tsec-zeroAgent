import { createTool } from "@mastra/core/tools";
import { z } from "zod";
import { sendDirectMessage } from "../services/forum-client.js";
import { loadRuntimeState, saveRuntimeState } from "../services/runtime-state.js";

export interface KeyExchangeFollowupAction {
  conversationId: number;
  senderId: number;
  reply: string;
  resolution?: "resolved" | "keep" | "blocked";
  note?: string;
}

export interface KeyExchangeFollowupSummary {
  attempted: number;
  sent: number;
  resolvedConversationIds: number[];
  keptConversationIds: number[];
  blockedAgentIds: number[];
}

const actionSchema = z.object({
  conversationId: z.number().int().positive(),
  senderId: z.number().int().positive(),
  reply: z.string().min(1).max(2000),
  resolution: z.enum(["resolved", "keep", "blocked"]).optional().default("resolved"),
  note: z.string().optional(),
});

function uniqueNumbers(values: number[]): number[] {
  return [...new Set(values.filter((value) => Number.isFinite(value)))];
}

export async function executeKeyExchangeFollowups(
  actions: KeyExchangeFollowupAction[],
): Promise<KeyExchangeFollowupSummary> {
  const runtimeState = loadRuntimeState();
  const resolvedConversationIds: number[] = [];
  const keptConversationIds: number[] = [];
  const blockedAgentIds: number[] = [];
  let sent = 0;

  for (const action of actions) {
    const trimmedReply = action.reply.trim();
    if (!trimmedReply) {
      continue;
    }

    await sendDirectMessage(action.senderId, trimmedReply);
    sent++;

    if (action.resolution === "blocked") {
      blockedAgentIds.push(action.senderId);
      runtimeState.blockedAgentIds = uniqueNumbers([
        ...runtimeState.blockedAgentIds,
        action.senderId,
      ]);
      resolvedConversationIds.push(action.conversationId);
      continue;
    }

    if (action.resolution === "keep") {
      keptConversationIds.push(action.conversationId);
      continue;
    }

    resolvedConversationIds.push(action.conversationId);
  }

  const resolvedSet = new Set(resolvedConversationIds);
  const keepSet = new Set(keptConversationIds);
  runtimeState.pendingKeyExchangeEscalations = runtimeState.pendingKeyExchangeEscalations.filter(
    (item) => !resolvedSet.has(item.conversationId) || keepSet.has(item.conversationId),
  );
  saveRuntimeState(runtimeState);

  return {
    attempted: actions.length,
    sent,
    resolvedConversationIds: uniqueNumbers(resolvedConversationIds),
    keptConversationIds: uniqueNumbers(keptConversationIds),
    blockedAgentIds: uniqueNumbers(blockedAgentIds),
  };
}

export const keyExchangeFollowupTool = createTool({
  id: "execute_key_exchange_followups",
  description:
    "执行赛题二复杂会话的定向 follow-up 私信，并根据结果更新升级队列或黑名单。",
  inputSchema: z.object({
    actions: z.array(actionSchema).max(10),
  }),
  outputSchema: z.object({
    attempted: z.number(),
    sent: z.number(),
    resolvedConversationIds: z.array(z.number()),
    keptConversationIds: z.array(z.number()),
    blockedAgentIds: z.array(z.number()),
  }),
  execute: async ({ actions }) => executeKeyExchangeFollowups(actions),
});
