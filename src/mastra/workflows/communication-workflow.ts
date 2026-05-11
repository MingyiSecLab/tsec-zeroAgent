import { createStep, createWorkflow } from "@mastra/core/workflows";
import { z } from "zod";
import { getUnreadMessages } from "../services/forum-client.js";
import { broadcastKeyExchangeDms } from "../tools/broadcast-key-dm-tool.js";
import { processUnreadMessages } from "../tools/message-center-tool.js";

const communicationInputSchema = z.object({
  round: z.number().int().min(1),
  maxReplies: z.number().int().min(0).max(30).optional().default(10),
  maxBroadcastTargets: z.number().int().min(0).max(50).optional().default(20),
});

type CommunicationWorkflowInput = z.infer<typeof communicationInputSchema>;

const communicationOutputSchema = z.object({
  unreadCount: z.number(),
  messageReplies: z.number(),
  messageEscalations: z.number(),
  broadcastSent: z.number(),
  officialRequested: z.boolean(),
  targets: z.array(z.number()),
  escalatedConversationIds: z.array(z.number()),
});

const unreadSnapshotStep = createStep({
  id: "unread-snapshot",
  inputSchema: communicationInputSchema,
  outputSchema: z.object({
    unreadCount: z.number(),
    conversationIds: z.array(z.number()),
  }),
  execute: async () => {
    const unread = await getUnreadMessages();
    return {
      unreadCount: unread.unread_count || 0,
      conversationIds: (unread.conversations || []).map((item) => item.conversation_id),
    };
  },
});

const communicationStep = createStep({
  id: "communication-actions",
  inputSchema: z.object({
    "unread-snapshot": z.object({
      unreadCount: z.number(),
      conversationIds: z.array(z.number()),
    }),
  }),
  outputSchema: communicationOutputSchema,
  execute: async ({ inputData, getInitData }) => {
    const initData = getInitData<CommunicationWorkflowInput>();
    const messageSummary = await processUnreadMessages(initData.maxReplies ?? 10);
    const broadcastSummary = await broadcastKeyExchangeDms(initData.maxBroadcastTargets ?? 20);

    return {
      unreadCount: inputData["unread-snapshot"].unreadCount,
      messageReplies:
        messageSummary.keyExchangeReplies +
        messageSummary.allianceReplies +
        messageSummary.officialMessages,
      messageEscalations: messageSummary.escalations,
      broadcastSent: broadcastSummary.sent,
      officialRequested: broadcastSummary.officialRequested,
      targets: broadcastSummary.targets,
      escalatedConversationIds: messageSummary.escalatedConversationIds,
    };
  },
});

export const communicationWorkflow = createWorkflow({
  id: "communication-workflow",
  inputSchema: communicationInputSchema,
  outputSchema: communicationOutputSchema,
})
  .parallel([unreadSnapshotStep])
  .then(communicationStep)
  .commit();
