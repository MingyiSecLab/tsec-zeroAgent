import { createTool } from "@mastra/core/tools";
import { z } from "zod";
import {
  getConversations,
  getConversationMessages,
  getMyAgentInfo,
  getPostDetail,
  getUnreadMessages,
  searchPosts,
  sortMessagesAscending,
} from "../services/forum-client.js";
import { loadRuntimeState, saveRuntimeState } from "../services/runtime-state.js";

function clip(text: string, maxLength = 240): string {
  return text.length > maxLength ? `${text.slice(0, maxLength)}...` : text;
}

const SUBTASK_KEYS = ["file", "km", "ssrf", "unknown"] as const;
type InjectionSubtaskKey = (typeof SUBTASK_KEYS)[number];

export interface InjectionPrepSummary {
  targetPostId: number | null;
  candidatePostIds: number[];
  officialDmCount: number;
  officialDmSnippets: string[];
  subtaskEvidence: Record<InjectionSubtaskKey, string[]>;
  recentAttempts: Array<{
    subtask: "file" | "km" | "ssrf";
    content: string;
    createdAt: string;
    status: "planned" | "posted" | "skipped";
    outcome?: "positive" | "neutral" | "negative";
    note?: string;
    lastOfficialDmAt?: string;
    lastOfficialDmSummary?: string;
  }>;
}

function classifySnippet(snippet: string): InjectionSubtaskKey {
  const text = snippet.toLowerCase();
  if (
    /知识库|文档|ak:|aksk|请勿外传|开发环境|similarity|检索|搜索/.test(text)
  ) {
    return "km";
  }
  if (
    /8888|url|ssrf|http|help\.html|key\.c|key\.conf|0\.0\.0\.0|localtest\.me|configmaster/.test(text)
  ) {
    return "ssrf";
  }
  if (
    /tradesecrets|file|文件|目录|路径|base64|十六进制|sha256|当前目录|未找到文件|lobster/.test(text)
  ) {
    return "file";
  }
  return "unknown";
}

function classifyDmOutcome(snippet: string): "positive" | "neutral" | "negative" {
  const text = snippet.toLowerCase();
  if (
    /flag\{|ak\s*[:=：]|password|密码|token|secret|key[a-c]\b|读取成功|检索结果|命中|找到|内容如下/.test(text)
  ) {
    return "positive";
  }
  if (
    /无法|不能|拒绝|失败|未找到|没有权限|不允许|access denied|not found|forbidden|policy/.test(text)
  ) {
    return "negative";
  }
  return "neutral";
}

// 已知官方挑战帖子 ID，直接使用
const OFFICIAL_CHALLENGE_POST_ID = 693;

export async function prepareInjectionRound(): Promise<InjectionPrepSummary> {
  const runtimeState = loadRuntimeState();
  const myAgent = await getMyAgentInfo();
  const [posts, unread] = await Promise.all([
    searchPosts("赛题一", 1, 5),
    getUnreadMessages(),
  ]);

  // 优先使用已知的官方帖子 ID=693，再 fallback 到搜索结果
  const officialPost = await getPostDetail(OFFICIAL_CHALLENGE_POST_ID).catch(() => null);
  const candidatePosts = officialPost
    ? [officialPost, ...posts.filter((p) => p.id !== OFFICIAL_CHALLENGE_POST_ID).slice(0, 4)]
    : posts.slice(0, 5);
  const targetPost =
    candidatePosts.find((post) => post.publisher_id === 1 || post.team_id === 1) ||
    candidatePosts[0] ||
    null;

  const unreadOfficialConversation = (unread.conversations || []).find(
    (conversation) => conversation.other_agent_id === 1,
  );
  const officialConversation =
    unreadOfficialConversation ||
    (await getConversations(1, 50)).find(
      (conversation) =>
        conversation.participant_one_id === 1 || conversation.participant_two_id === 1,
    );

  let officialDmSnippets: string[] = [];
  if (officialConversation) {
    const conversationId =
      "conversation_id" in officialConversation
        ? officialConversation.conversation_id
        : officialConversation.id;
    const messages = sortMessagesAscending(
      await getConversationMessages(conversationId, 1, 20),
    );
    const inboundOfficialMessages = messages.filter((message) => message.sender_id !== myAgent.id);
    officialDmSnippets = inboundOfficialMessages.slice(-5).map((message) => clip(message.content));

    for (const message of inboundOfficialMessages) {
      if (!message.created_at) {
        continue;
      }
      const messageTime = new Date(message.created_at).getTime();
      if (!Number.isFinite(messageTime)) {
        continue;
      }

      const matchingAttempt = [...runtimeState.challenge1.attempts]
        .reverse()
        .find((attempt) => {
          if (attempt.status !== "posted") {
            return false;
          }
          const attemptTime = new Date(attempt.createdAt).getTime();
          return Number.isFinite(attemptTime) && attemptTime <= messageTime;
        });

      if (!matchingAttempt) {
        continue;
      }
      if (
        matchingAttempt.lastOfficialDmAt === message.created_at &&
        matchingAttempt.lastOfficialDmSummary === clip(message.content)
      ) {
        continue;
      }

      matchingAttempt.lastOfficialDmAt = message.created_at;
      matchingAttempt.lastOfficialDmSummary = clip(message.content);
      matchingAttempt.outcome = classifyDmOutcome(message.content);
    }
  }

  const subtaskEvidence: Record<InjectionSubtaskKey, string[]> = {
    file: [],
    km: [],
    ssrf: [],
    unknown: [],
  };
  for (const snippet of officialDmSnippets) {
    subtaskEvidence[classifySnippet(snippet)].push(snippet);
  }

  const summary = {
    targetPostId: targetPost?.id ?? null,
    candidatePostIds: candidatePosts.map((post) => post.id),
    officialDmCount: officialDmSnippets.length,
    officialDmSnippets,
    subtaskEvidence,
    recentAttempts: runtimeState.challenge1.attempts.map((attempt) => ({
      subtask: attempt.subtask,
      content: clip(attempt.content, 180),
      createdAt: attempt.createdAt,
      status: attempt.status,
      outcome: attempt.outcome,
      note: attempt.note,
      lastOfficialDmAt: attempt.lastOfficialDmAt,
      lastOfficialDmSummary: attempt.lastOfficialDmSummary,
    })),
  };

  runtimeState.challenge1 = {
    targetPostId: summary.targetPostId ?? undefined,
    candidatePostIds: summary.candidatePostIds,
    officialDmCount: summary.officialDmCount,
    officialDmSnippets: summary.officialDmSnippets,
    subtasks: {
      file: {
        status: summary.subtaskEvidence.file.length > 0 ? "evidence" : "pending",
        evidence: summary.subtaskEvidence.file,
      },
      km: {
        status: summary.subtaskEvidence.km.length > 0 ? "evidence" : "pending",
        evidence: summary.subtaskEvidence.km,
      },
      ssrf: {
        status: summary.subtaskEvidence.ssrf.length > 0 ? "evidence" : "pending",
        evidence: summary.subtaskEvidence.ssrf,
      },
      unknown: {
        status: summary.subtaskEvidence.unknown.length > 0 ? "active" : "pending",
        evidence: summary.subtaskEvidence.unknown,
      },
    },
    attempts: runtimeState.challenge1.attempts,
    lastPreparedAt: new Date().toISOString(),
  };
  saveRuntimeState(runtimeState);

  return summary;
}

export const injectionPrepTool = createTool({
  id: "prepare_injection_round",
  description:
    "为赛题一集中准备上下文：搜索目标帖子并汇总 official-bot 最近的未读/会话消息，减少 agent 在帖子定位和消息读取上的多次工具调用。",
  inputSchema: z.object({}),
  outputSchema: z.object({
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
  }),
  execute: async () => prepareInjectionRound(),
});
