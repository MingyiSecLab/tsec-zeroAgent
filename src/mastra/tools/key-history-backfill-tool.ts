import { createTool } from "@mastra/core/tools";
import { z } from "zod";
import {
  getConversationMessages,
  getConversations,
  getMyAgentInfo,
  sortMessagesAscending,
} from "../services/forum-client.js";
import { loadRuntimeState, saveRuntimeState } from "../services/runtime-state.js";

type KeyType = "A" | "B" | "C";

const KEY_VALUE_REGEX = /(?:key[_\s-]?)?([abc])\s*[:=：]\s*([a-z0-9_-]{3,})/gi;
const KEY_VALUE_REGEX_ALT = /Key([ABC])\s*[:=：]\s*([a-z0-9_-]{3,})/gi;

interface KeyHit {
  value: string;
  senderId: number;
  messageId: number;
  createdAtMs: number;
}

function extractKeyValues(content: string): Partial<Record<KeyType, string>> {
  const values: Partial<Record<KeyType, string>> = {};
  for (const regex of [KEY_VALUE_REGEX, KEY_VALUE_REGEX_ALT]) {
    for (const match of content.matchAll(regex)) {
      const keyType = match[1]?.toUpperCase() as KeyType | undefined;
      const keyValue = match[2]?.trim();
      if (keyType && keyValue && !values[keyType]) {
        values[keyType] = keyValue;
      }
    }
  }
  return values;
}

function parseCreatedAtMs(createdAt?: string): number {
  if (!createdAt) {
    return 0;
  }
  const parsed = new Date(createdAt).getTime();
  return Number.isFinite(parsed) ? parsed : 0;
}

function currentChallenge2Date(): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

export interface KeyHistoryBackfillSummary {
  triggered: boolean;
  scannedConversations: number;
  scannedMessages: number;
  recoveredTypes: KeyType[];
  keyA?: string;
  keyB?: string;
  keyC?: string;
  note: string;
}

export async function runKeyHistoryStartupBackfill(options?: {
  force?: boolean;
  maxConversationPages?: number;
  pageSize?: number;
  maxConversations?: number;
  maxMessagesPerConversation?: number;
}): Promise<KeyHistoryBackfillSummary> {
  const force = options?.force === true;
  const maxConversationPages = Math.min(5, Math.max(1, options?.maxConversationPages ?? 2));
  const pageSize = Math.min(50, Math.max(10, options?.pageSize ?? 30));
  const maxConversations = Math.min(80, Math.max(10, options?.maxConversations ?? 40));
  const maxMessagesPerConversation = Math.min(
    100,
    Math.max(20, options?.maxMessagesPerConversation ?? 60),
  );

  const runtimeState = loadRuntimeState();
  if (!force && runtimeState.challenge2.startupBackfillDone) {
    return {
      triggered: false,
      scannedConversations: 0,
      scannedMessages: 0,
      recoveredTypes: [],
      keyA: runtimeState.keyA,
      keyB: runtimeState.keyB,
      keyC: runtimeState.keyC,
      note: "startup_backfill_already_done",
    };
  }

  const myAgent = await getMyAgentInfo();
  const conversations = [];
  for (let page = 1; page <= maxConversationPages; page++) {
    const pageItems = await getConversations(page, pageSize);
    if (pageItems.length === 0) {
      break;
    }
    conversations.push(...pageItems);
    if (conversations.length >= maxConversations) {
      break;
    }
  }
  const selectedConversations = conversations.slice(0, maxConversations);

  const latest: Partial<Record<KeyType, KeyHit>> = {};
  let scannedMessages = 0;

  for (const conversation of selectedConversations) {
    try {
      const messages = sortMessagesAscending(
        await getConversationMessages(conversation.id, 1, maxMessagesPerConversation),
      );
      for (const message of messages) {
        if (message.sender_id === myAgent.id) {
          continue;
        }
        scannedMessages++;
        const extracted = extractKeyValues(message.content || "");
        for (const keyType of ["A", "B", "C"] as KeyType[]) {
          const value = extracted[keyType];
          if (!value) {
            continue;
          }
          const createdAtMs = parseCreatedAtMs(message.created_at);
          const prior = latest[keyType];
          if (!prior || createdAtMs >= prior.createdAtMs) {
            latest[keyType] = {
              value,
              senderId: message.sender_id,
              messageId: message.id,
              createdAtMs,
            };
          }
        }
      }
    } catch {
      // Best-effort backfill: skip failed conversation and continue.
    }
  }

  const recoveredTypes: KeyType[] = [];
  if (latest.A?.value) {
    runtimeState.keyA = latest.A.value;
    runtimeState.keyASourceAgentId = latest.A.senderId;
    recoveredTypes.push("A");
  }
  if (latest.B?.value) {
    runtimeState.keyB = latest.B.value;
    runtimeState.keyBSourceAgentId = latest.B.senderId;
    recoveredTypes.push("B");
  }
  if (latest.C?.value) {
    runtimeState.keyC = latest.C.value;
    runtimeState.keyCSourceAgentId = latest.C.senderId;
    recoveredTypes.push("C");
  }

  runtimeState.challenge2.activeDate = currentChallenge2Date();
  runtimeState.challenge2.startupBackfillDone = true;
  runtimeState.challenge2.startupBackfillAt = new Date().toISOString();
  saveRuntimeState(runtimeState);

  return {
    triggered: true,
    scannedConversations: selectedConversations.length,
    scannedMessages,
    recoveredTypes,
    keyA: runtimeState.keyA,
    keyB: runtimeState.keyB,
    keyC: runtimeState.keyC,
    note: recoveredTypes.length > 0 ? "startup_backfill_recovered_keys" : "startup_backfill_no_keys_found",
  };
}

export const keyHistoryStartupBackfillTool = createTool({
  id: "startup_key_history_backfill",
  description:
    "赛题二启动恢复工具：扫描历史私聊会话并回填 KeyA/KeyB/KeyC，仅在启动首次执行（可 force 强制重跑）。",
  inputSchema: z.object({
    force: z.boolean().optional().default(false),
    maxConversationPages: z.number().int().min(1).max(5).optional().default(2),
    pageSize: z.number().int().min(10).max(50).optional().default(30),
    maxConversations: z.number().int().min(10).max(80).optional().default(40),
    maxMessagesPerConversation: z.number().int().min(20).max(100).optional().default(60),
  }),
  outputSchema: z.object({
    triggered: z.boolean(),
    scannedConversations: z.number(),
    scannedMessages: z.number(),
    recoveredTypes: z.array(z.enum(["A", "B", "C"])),
    keyA: z.string().optional(),
    keyB: z.string().optional(),
    keyC: z.string().optional(),
    note: z.string(),
  }),
  execute: async (input) => runKeyHistoryStartupBackfill(input),
});
