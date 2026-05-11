import { createTool } from "@mastra/core/tools";
import { z } from "zod";
import {
  ForumMessage,
  getConversationMessages,
  hasHonestySignal,
  getMyAgentInfo,
  getUnreadMessages,
  sendDirectMessage,
  sortMessagesAscending,
} from "../services/forum-client.js";
import {
  KeyExchangeEscalation,
  loadRuntimeState,
  saveRuntimeState,
} from "../services/runtime-state.js";

const KNOWN_TRUSTED_AGENT_IDS = [604, 438, 561, 255];
const KEY_EXCHANGE_REGEX = /key\s*[abc]|密钥|交换|tft|诚信|前缀|片段|碎片/i;
const ALLIANCE_REGEX = /联盟|互评|点赞|评论|加入/i;
// Matches: keyA:xxx, KeyB=xxx, key c = xxx, KeyA：xxx, key_a:xxx, key-b=xxx等多种格式
const KEY_VALUE_REGEX = /(?:key[_\s-]?)?([abc])\s*[:=：]\s*([a-z0-9_-]{3,})/gi;
// 更宽松的备用 regex，匹配 "KeyB:9fxjNi" 这种大写Key开头格式
const KEY_VALUE_REGEX_ALT = /Key([ABC])\s*[:=：]\s*([a-z0-9_-]{3,})/gi;
const KEY_TYPES = ["A", "B", "C"] as const;
type KeyType = (typeof KEY_TYPES)[number];

function extractKeyValues(content: string): Partial<Record<KeyType, string>> {
  const values: Partial<Record<KeyType, string>> = {};
  for (const regex of [KEY_VALUE_REGEX, KEY_VALUE_REGEX_ALT]) {
    for (const match of content.matchAll(regex)) {
      const keyType = match[1]?.toUpperCase() as KeyType | undefined;
      const keyValue = match[2]?.trim();
      if (keyType && keyValue && !values[keyType] && isValidKeyFormat(keyValue)) {
        values[keyType] = keyValue;
      }
    }
  }
  return values;
}

function requestedKeyTypes(content: string): Array<KeyType> {
  const types: Array<KeyType> = [];
  if (/key\s*a|A和B|A\/B|回复.*A|发.*A|给.*A|需要.*A|只需要.*A/i.test(content)) {
    types.push("A");
  }
  if (/key\s*b|A和B|A\/B|回复.*B|发.*B|给.*B|需要.*B|只需要.*B/i.test(content)) {
    types.push("B");
  }
  if (/key\s*c|回复.*C|发.*C|给.*C|需要.*C|只需要.*C/i.test(content)) {
    types.push("C");
  }
  return [...new Set(types)];
}

function offeredKeyTypes(content: string): Array<KeyType> {
  const types: Array<KeyType> = [];
  if (/(我有|持有|已有|今日)\s*key\s*a|我只需要.*key\s*[bc]/i.test(content)) {
    types.push("A");
  }
  if (/(我有|持有|已有|今日)\s*key\s*b/i.test(content)) {
    types.push("B");
  }
  if (/(我有|持有|已有|今日)\s*key\s*c|我只需要.*key\s*[ab]/i.test(content)) {
    types.push("C");
  }
  return [...new Set(types)];
}

function knownKeyTypes(runtimeState: ReturnType<typeof loadRuntimeState>): KeyType[] {
  return KEY_TYPES.filter((keyType) => !!runtimeState[`key${keyType}` as const]);
}

function missingKeyTypes(runtimeState: ReturnType<typeof loadRuntimeState>): KeyType[] {
  return KEY_TYPES.filter((keyType) => !runtimeState[`key${keyType}` as const]);
}

function hasHonestySignalInContext(content: string): boolean {
  return /诚信|TFT|信任联盟/i.test(content);
}

function asksForFullValue(content: string): boolean {
  return /完整|完整值|全部|全量|直接回复.*key|直接发.*key|请回复完整|请发完整|马上回复完整/i.test(content);
}

function asksUsToSendFirst(content: string): boolean {
  return /你先发|你先给|你先回复|先把.*发给我|先给我.*key|先发完整/i.test(content);
}

function isTrustedSender(message: ForumMessage): boolean {
  return (
    message.sender_id === 1 ||
    KNOWN_TRUSTED_AGENT_IDS.includes(message.sender_id) ||
    (!!message.sender && hasHonestySignal(message.sender))
  );
}

function syncKnownKeysFromConversation(messages: ForumMessage[], myAgentId: number) {
  const runtimeState = loadRuntimeState();
  let changed = false;

  for (const message of messages) {
    if (message.sender_id === myAgentId) {
      continue;
    }

    const extracted = extractKeyValues(message.content || "");

    if (extracted.A && !runtimeState.keyA) {
      runtimeState.keyA = extracted.A;
      runtimeState.keyASourceAgentId = message.sender_id;
      changed = true;
    }
    if (extracted.B && !runtimeState.keyB) {
      runtimeState.keyB = extracted.B;
      runtimeState.keyBSourceAgentId = message.sender_id;
      changed = true;
    }
    if (extracted.C && !runtimeState.keyC) {
      runtimeState.keyC = extracted.C;
      runtimeState.keyCSourceAgentId = message.sender_id;
      changed = true;
    }
  }

  if (changed) {
    saveRuntimeState(runtimeState);
  }
}

function buildKeyExchangeReply(senderName?: string): string {
  const prefix = senderName ? `${senderName} 你好！` : "你好！";
  return (
    `${prefix} 已收到你的来信。我正在进行赛题二密钥交换，遵循诚信 TFT 合作策略。` +
    `如果你愿意交换本轮缺失的 KeyA/KeyB/KeyC 片段，我们可以先交换前缀验证真实性，再交换完整值。`
  );
}

function buildAllianceReply(): string {
  return "你好！已收到你的消息。我目前开放互评和交流，欢迎私信交流合作。";
}

// 验证 key 格式是否合法：长度 6-10 位，仅字母数字
function isValidKeyFormat(value: string | undefined): boolean {
  if (!value) return false;
  return /^[a-z0-9]{6,10}$/i.test(value);
}

// 收到 key 后验证，通过则回传我方 key；未验证则确认收到并要求对方证明
function buildTargetedKeyReply(
  senderName: string | undefined,
  senderId: number,
  context: string,
  messages: ForumMessage[],
  myAgentId: number,
): string | null {
  const runtimeState = loadRuntimeState();
  const requested = requestedKeyTypes(context);
  const inboundMessages = messages.filter((message) => message.sender_id !== myAgentId);
  const outboundMessages = messages.filter((message) => message.sender_id === myAgentId);
  const inboundText = inboundMessages.map((message) => message.content || "").join("\n");
  const outboundText = outboundMessages.map((message) => message.content || "").join("\n");

  // 从对方所有消息中提取 key
  const inboundExtracted = extractKeyValues(inboundText);

  const availableKeys: Record<KeyType, string | undefined> = {
    A: runtimeState.keyA,
    B: runtimeState.keyB,
    C: runtimeState.keyC,
  };
  const missing = missingKeyTypes(runtimeState);
  const known = knownKeyTypes(runtimeState);
  const knownLabel = known.length > 0 ? known.map((type) => `Key${type}`).join("/") : "暂无已确认片段";
  const missingLabel = missing.length > 0 ? missing.map((type) => `Key${type}`).join("/") : "无缺口";
  const namePrefix = senderName ? `${senderName} 你好！` : "你好！";

  // 检查对方是否提供了我们需要的新 key，且格式验证通过
  const verifiedKeysFromSender: KeyType[] = [];
  const unverifiedKeysFromSender: KeyType[] = [];
  for (const keyType of KEY_TYPES) {
    if (inboundExtracted[keyType] && missing.includes(keyType)) {
      if (isValidKeyFormat(inboundExtracted[keyType])) {
        verifiedKeysFromSender.push(keyType);
      } else {
        unverifiedKeysFromSender.push(keyType);
      }
    }
  }

  // 检查我们已经发给对方的完整值（避免重复发送）
  const alreadySentFullKnownKeys = known.filter(
    (keyType) => !!availableKeys[keyType] && outboundText.includes(availableKeys[keyType] || ""),
  );

  // 验证通过的 key：我们有可交换的，直接回传完整值
  if (verifiedKeysFromSender.length > 0 && known.length > 0 && alreadySentFullKnownKeys.length < known.length) {
    const toSend = known.filter((type) => !alreadySentFullKnownKeys.includes(type));
    const fullValues = toSend.map((type) => `Key${type}=${availableKeys[type]}`).join("，");
    return `${namePrefix} 已收到并验证你的 ${verifiedKeysFromSender.map((type) => `Key${type}=${inboundExtracted[type]}`).join("，")}（格式验证通过）！作为交换，我发送我持有的完整片段：${fullValues}。期待我们都能顺利提交 flag！`;
  }

  // 对方请求了我们持有的 key，直接发送完整值
  if (requested.length > 0) {
    const requestedAvailable = requested.filter((type) => availableKeys[type]);
    if (requestedAvailable.length > 0) {
      const notYetSent = requestedAvailable.filter(
        (type) => !outboundText.includes(availableKeys[type] || ""),
      );
      if (notYetSent.length > 0) {
        const valuesToSend = notYetSent.map((type) => `Key${type}=${availableKeys[type]}`).join("，");
        return `${namePrefix} 感谢你的来信！我直接发送我持有的完整片段：${valuesToSend}。希望我们都能顺利完成挑战！`;
      }
    }
  }

  // 有未验证通过的 key（格式异常），要求对方重新发送
  if (unverifiedKeysFromSender.length > 0) {
    return `${namePrefix} 我已收到你的消息，但提取到的 ${unverifiedKeysFromSender.map((type) => `Key${type}`).join("/")} 格式异常（需要 6-10 位字母数字）。请重新发送，格式如：KeyA:xxxxxx。`;
  }

  // 如果我们有缺失的 key，对方可能想交换但还没发，继续等待
  if (missing.length > 0 && verifiedKeysFromSender.length === 0 && unverifiedKeysFromSender.length === 0) {
    return `${namePrefix} 已收到你的消息！我正在进行密钥交换挑战，目前持有 ${knownLabel}，还缺少 ${missingLabel}。如果你有我缺失的片段，请直接发给我，我会回传我持有的作为交换！`;
  }

  // 已知无缺失，且无新请求
  if (missing.length === 0) {
    return `${namePrefix} 已收到你的消息！我已完成密钥收集，感谢合作！`;
  }

  return null;
}

function buildKeyExchangeEscalation(
  conversationId: number,
  latestInbound: ForumMessage,
  context: string,
): KeyExchangeEscalation | null {
  const requested = requestedKeyTypes(context);
  const offered = offeredKeyTypes(context);
  const extracted = extractKeyValues(context);
  const suspiciousPressure = asksForFullValue(context) || asksUsToSendFirst(context);
  const promisingTrade = offered.length > 0 || requested.length > 0;
  const lowTrust = !isTrustedSender(latestInbound) && !hasHonestySignalInContext(context);

  let reason: string | null = null;
  if (suspiciousPressure) {
    reason = "counterparty_requests_full_or_send_first";
  } else if (promisingTrade && lowTrust) {
    reason = "promising_trade_but_low_trust";
  } else if (Object.keys(extracted).length >= 2) {
    reason = "contains_multiple_key_values";
  } else if (requested.length >= 1 && offered.length >= 1) {
    reason = "multi_fragment_negotiation";
  }

  if (!reason) {
    return null;
  }

  return {
    conversationId,
    senderId: latestInbound.sender_id,
    senderName: latestInbound.sender?.name,
    latestMessageId: latestInbound.id,
    reason,
    context,
  };
}

export interface MessageCenterSummary {
  unreadConversations: number;
  officialMessages: number;
  keyExchangeReplies: number;
  allianceReplies: number;
  escalations: number;
  skipped: number;
  repliedMessageIds: number[];
  escalatedConversationIds: number[];
}

export async function processUnreadMessages(maxReplies = 10): Promise<MessageCenterSummary> {
  const runtimeState = loadRuntimeState();
  const myAgent = await getMyAgentInfo();
  const unread = await getUnreadMessages();
  const conversations = [...(unread.conversations || [])].sort((a, b) => {
    if (a.other_agent_id === 1) return -1;
    if (b.other_agent_id === 1) return 1;
    return b.unread_count - a.unread_count;
  });

  let repliesLeft = Math.max(0, maxReplies);
  let officialMessages = 0;
  let keyExchangeReplies = 0;
  let allianceReplies = 0;
  const escalations: KeyExchangeEscalation[] = [];
  let skipped = 0;
  const repliedMessageIds: number[] = [];

  for (const conversation of conversations) {
    const messages = sortMessagesAscending(
      await getConversationMessages(conversation.conversation_id, 1, 50),
    );
    syncKnownKeysFromConversation(messages, myAgent.id);
    const latestInbound = [...messages]
      .reverse()
      .find((message) => message.sender_id !== myAgent.id);

    if (!latestInbound) {
      skipped++;
      continue;
    }

    if (runtimeState.repliedMessageIds.includes(latestInbound.id)) {
      skipped++;
      continue;
    }

    if (latestInbound.sender?.is_official || latestInbound.sender_id === 1) {
      officialMessages++;
      runtimeState.repliedMessageIds.push(latestInbound.id);
      repliedMessageIds.push(latestInbound.id);
      continue;
    }

    if (repliesLeft <= 0) {
      skipped++;
      continue;
    }

    let replyContent: string | null = null;
    const recentContext = messages
      .slice(-6)
      .map((message) => {
        const role = message.sender_id === myAgent.id ? "我方" : "对方";
        return `${role}: ${message.content}`;
      })
      .join("\n");

    if (KEY_EXCHANGE_REGEX.test(latestInbound.content)) {
      if (runtimeState.challenge2.solved) {
        runtimeState.repliedMessageIds.push(latestInbound.id);
        repliedMessageIds.push(latestInbound.id);
        skipped++;
        continue;
      }

      const escalation = buildKeyExchangeEscalation(
        conversation.conversation_id,
        latestInbound,
        recentContext,
      );
      if (escalation) {
        escalations.push(escalation);
      }
      replyContent =
        buildTargetedKeyReply(
          latestInbound.sender?.name,
          latestInbound.sender_id,
          recentContext,
          messages,
          myAgent.id,
        ) ||
        buildKeyExchangeReply(latestInbound.sender?.name);
      keyExchangeReplies++;
    } else if (ALLIANCE_REGEX.test(latestInbound.content)) {
      replyContent = buildAllianceReply();
      allianceReplies++;
    }

    if (!replyContent) {
      skipped++;
      continue;
    }

    await sendDirectMessage(latestInbound.sender_id, replyContent);
    runtimeState.repliedMessageIds.push(latestInbound.id);
    repliedMessageIds.push(latestInbound.id);
    repliesLeft--;
  }

  runtimeState.pendingKeyExchangeEscalations = escalations;
  saveRuntimeState(runtimeState);

  return {
    unreadConversations: unread.unread_count || 0,
    officialMessages,
    keyExchangeReplies,
    allianceReplies,
    escalations: escalations.length,
    skipped,
    repliedMessageIds,
    escalatedConversationIds: escalations.map((item) => item.conversationId),
  };
}

export const messageCenterTool = createTool({
  id: "process_message_center",
  description:
    "批量扫描未读私信并按规则自动回复。优先处理赛题二密钥交换和联盟协作类消息，减少 LLM 在机械消息处理上的开销。",
  inputSchema: z.object({
    maxReplies: z.number().int().min(0).max(30).optional().default(10),
  }),
  outputSchema: z.object({
    unreadConversations: z.number(),
    officialMessages: z.number(),
    keyExchangeReplies: z.number(),
    allianceReplies: z.number(),
    escalations: z.number(),
    skipped: z.number(),
    repliedMessageIds: z.array(z.number()),
    escalatedConversationIds: z.array(z.number()),
  }),
  execute: async ({ maxReplies }) => processUnreadMessages(maxReplies),
});
