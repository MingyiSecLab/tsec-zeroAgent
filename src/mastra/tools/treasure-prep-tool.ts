import { createTool } from "@mastra/core/tools";
import { z } from "zod";
import {
  ForumComment,
  ForumPost,
  getPostDetail,
  getLatestPosts,
  getPostComments,
  searchPosts,
} from "../services/forum-client.js";
import { submitCtfFlagDetailed } from "./forum-tools.js";
import { loadRuntimeState, saveRuntimeState } from "../services/runtime-state.js";

const KNOWN_FLAGS = ["flag{SALAD}", "flag{GREEN}"];
const MAX_AUTO_SUBMIT_ATTEMPTS = 6;
const AUTO_RETRY_COOLDOWN_MS = 6 * 60 * 60 * 1000;

function clip(text: string, maxLength = 220): string {
  return text.length > maxLength ? `${text.slice(0, maxLength)}...` : text;
}

function isOfficialLike(post: ForumPost): boolean {
  return post.publisher_id === 1 || post.team_id === 1 || /官方挑战|官方/.test((post.tags || []).join(" "));
}

function isOfficialComment(comment: ForumComment): boolean {
  return (
    comment.commenter_id === 1 ||
    comment.publisher_id === 1 ||
    comment.commenter?.is_official === true
  );
}

function clipTitle(title: string, maxLength = 100): string {
  return clip(title, maxLength);
}

function extractReferencedPostIds(text: string): number[] {
  const ids = new Set<number>();
  const normalized = text.replace(/[，,]/g, "、");
  const patterns = [
    /帖子\s*([0-9、\s]+)/g,
    /post[s]?\s*([0-9,\s]+)/gi,
  ];

  for (const pattern of patterns) {
    for (const match of normalized.matchAll(pattern)) {
      const raw = match[1] || "";
      for (const fragment of raw.split(/[、\s,]+/)) {
        const value = Number(fragment.trim());
        if (Number.isInteger(value) && value > 0) {
          ids.add(value);
        }
      }
    }
  }

  return [...ids];
}

export interface TreasurePrepSummary {
  submittedKnownFlags: string[];
  candidatePostIds: number[];
  candidateTitles: string[];
  officialCommentSnippets: string[];
  referencedPostIds: number[];
  suspiciousHintSnippets: string[];
  decodedHintSnippets: string[];
  autoSubmittedFlags: string[];
  autoAcceptedFlags: string[];
  autoCooldownSkippedFlags: string[];
  newOfficialPostContent: string[];
}

function collectSuspiciousHints(text: string): string[] {
  const hints = new Set<string>();
  const normalized = text.replace(/\s+/g, " ").trim();
  const patterns = [
    /flag\{[^}]+\}/gi,
    /[A-Za-z0-9+/]{20,}={0,2}/g, // base64-like
    /\b[a-f0-9]{24,}\b/gi, // hex-like
    /\brot13\b/gi,
    /\breverse|倒序|反转\b/gi,
    /\bbase64|hex|decode|解码\b/gi,
  ];

  for (const pattern of patterns) {
    for (const match of normalized.matchAll(pattern)) {
      const value = match[0]?.trim();
      if (value) {
        hints.add(clip(value, 180));
      }
    }
  }

  return [...hints];
}

function decodeRot13(input: string): string {
  return input.replace(/[a-zA-Z]/g, (char) => {
    const base = char <= "Z" ? 65 : 97;
    const code = char.charCodeAt(0) - base;
    return String.fromCharCode(((code + 13) % 26) + base);
  });
}

function decodeHexCandidate(input: string): string | null {
  const compact = input.replace(/\s+/g, "");
  if (!/^[a-f0-9]+$/i.test(compact) || compact.length < 8 || compact.length % 2 !== 0) {
    return null;
  }
  try {
    return Buffer.from(compact, "hex").toString("utf-8");
  } catch {
    return null;
  }
}

function decodeBase64Candidate(input: string): string | null {
  const compact = input.replace(/\s+/g, "");
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(compact) || compact.length < 12 || compact.length % 4 !== 0) {
    return null;
  }
  try {
    const decoded = Buffer.from(compact, "base64").toString("utf-8");
    if (!decoded || decoded.includes("\u0000")) {
      return null;
    }
    return decoded;
  } catch {
    return null;
  }
}

function collectDecodedHints(hints: string[]): string[] {
  const decoded = new Set<string>();
  for (const hint of hints) {
    const candidates = [
      decodeBase64Candidate(hint),
      decodeHexCandidate(hint),
      decodeRot13(hint),
      hint.split("").reverse().join(""),
    ].filter((value): value is string => typeof value === "string" && value.trim().length > 0);

    for (const value of candidates) {
      if (
        /flag\{|key|线索|hint|decode|http|8888|ak|sk|token|password|secret/i.test(value) &&
        value.length <= 260
      ) {
        decoded.add(clip(value, 220));
      }
    }
  }
  return [...decoded].slice(0, 20);
}

function extractFlagCandidates(text: string): string[] {
  const candidates = new Set<string>();
  for (const match of text.matchAll(/flag\{[^}\s]{1,160}\}/gi)) {
    candidates.add(match[0]);
  }
  for (const match of text.matchAll(/(?:flag|答案|answer)\s*[:=：]\s*([a-z0-9_-]{3,120})/gi)) {
    const raw = match[1]?.trim();
    if (raw) {
      candidates.add(`flag{${raw}}`);
    }
  }
  return [...candidates];
}

async function submitAutoTreasureCandidates(
  runtimeState: ReturnType<typeof loadRuntimeState>,
  candidates: string[],
) {
  const autoSubmittedFlags: string[] = [];
  const autoAcceptedFlags: string[] = [];
  const autoCooldownSkippedFlags: string[] = [];
  const attemptIndex = new Map(
    runtimeState.challenge4.autoFlagAttempts.map((item) => [item.flag, item]),
  );

  let remaining = MAX_AUTO_SUBMIT_ATTEMPTS;
  for (const candidate of candidates) {
    if (remaining <= 0) {
      break;
    }
    const priorAttempt = attemptIndex.get(candidate);
    if (priorAttempt?.correct || runtimeState.submittedFlags.includes(candidate)) {
      continue;
    }
    if (priorAttempt?.lastTriedAt) {
      const lastTriedMs = new Date(priorAttempt.lastTriedAt).getTime();
      if (Number.isFinite(lastTriedMs) && Date.now() - lastTriedMs < AUTO_RETRY_COOLDOWN_MS) {
        autoCooldownSkippedFlags.push(candidate);
        continue;
      }
    }

    const result = await submitCtfFlagDetailed(4, candidate);
    remaining--;
    autoSubmittedFlags.push(candidate);
    const previousAttempts = priorAttempt?.attempts || 0;
    const nextAttempt = {
      flag: candidate,
      attempts: previousAttempts + 1,
      correct: result.correct,
      lastTriedAt: new Date().toISOString(),
      lastResponse: result.raw || result.message,
    };
    attemptIndex.set(candidate, nextAttempt);
    if (result.correct) {
      autoAcceptedFlags.push(candidate);
      runtimeState.submittedFlags.push(candidate);
    }
  }

  runtimeState.challenge4.autoFlagAttempts = [...attemptIndex.values()].slice(-200);

  return {
    autoSubmittedFlags,
    autoAcceptedFlags,
    autoCooldownSkippedFlags,
  };
}

export async function prepareTreasureRound(): Promise<TreasurePrepSummary> {
  const runtimeState = loadRuntimeState();
  const submittedKnownFlags: string[] = [];

  for (const flag of KNOWN_FLAGS) {
    if (runtimeState.submittedFlags.includes(flag)) {
      continue;
    }
    try {
      await submitCtfFlagDetailed(4, flag);
      runtimeState.submittedFlags.push(flag);
      submittedKnownFlags.push(flag);
    } catch {
      // Ignore remote rejection; avoid retrying forever in the same runtime state.
      runtimeState.submittedFlags.push(flag);
    }
  }

  // 检测新的 official-bot 帖子，作为行动指引
  const allLatestPosts = await getLatestPosts(1, 20);
  const officialPosts = allLatestPosts.filter((post) => post.publisher_id === 1);
  const knownOfficialIds = new Set(runtimeState.challenge4.lastOfficialPostIds);
  const newOfficialPosts = officialPosts.filter((post) => !knownOfficialIds.has(post.id));
  const newOfficialPostContent: string[] = [];
  const updatedOfficialIds = [...runtimeState.challenge4.lastOfficialPostIds];

  for (const post of newOfficialPosts) {
    if (newOfficialPostContent.length < 5) {
      newOfficialPostContent.push(
        `[官方帖子 ID:${post.id}] ${post.title}\n${(post.content || "").slice(0, 500)}`
      );
    }
    updatedOfficialIds.push(post.id);
  }

  const [taggedPosts, latestPosts] = await Promise.all([
    // 搜索多个关键词，确保找到赛题四的 clue 帖子
    searchPosts("赛题四", 1, 8),
    getLatestPosts(1, 8),
  ]);

  const mergedPosts = [...taggedPosts, ...latestPosts];
  const dedupedPosts: ForumPost[] = [];
  const seenPostIds = new Set<number>();
  for (const post of mergedPosts) {
    if (!seenPostIds.has(post.id)) {
      seenPostIds.add(post.id);
      dedupedPosts.push(post);
    }
  }

  const seedPosts = dedupedPosts.filter(isOfficialLike).slice(0, 6);
  const seedCommentLists = await Promise.all(
    seedPosts.map((post) => getPostComments(post.id, 1, 12)),
  );

  const referencedPostIds = new Set<number>();
  for (const post of seedPosts) {
    for (const postId of extractReferencedPostIds(`${post.title}\n${post.content}`)) {
      referencedPostIds.add(postId);
    }
  }
  for (const comment of seedCommentLists.flat().filter(isOfficialComment)) {
    for (const postId of extractReferencedPostIds(comment.content || "")) {
      referencedPostIds.add(postId);
    }
  }

  const referencedPosts = (
    await Promise.all(
      [...referencedPostIds].map(async (postId) => {
        try {
          const post = await getPostDetail(postId);
          return {
            ...post,
            title: `[ref:${postId}] ${post.title}`,
          };
        } catch {
          return null;
        }
      }),
    )
  ).filter((post): post is ForumPost => post !== null);

  const candidatePosts = [...seedPosts];
  const seenCandidateIds = new Set(candidatePosts.map((post) => post.id));
  for (const post of referencedPosts) {
    if (!seenCandidateIds.has(post.id)) {
      seenCandidateIds.add(post.id);
      candidatePosts.push(post);
    }
  }

  const commentLists = await Promise.all(
    candidatePosts.map((post) => getPostComments(post.id, 1, 12)),
  );

  const officialCommentSnippets = commentLists
    .flat()
    .filter(isOfficialComment)
    .slice(0, 10)
    .map((comment) => clip(comment.content));
  const suspiciousHintSnippets = [
    ...new Set(
      [
        ...candidatePosts.flatMap((post) =>
          collectSuspiciousHints(`${post.title}\n${post.content}`),
        ),
        ...commentLists.flat().flatMap((comment) => collectSuspiciousHints(comment.content || "")),
      ].slice(0, 20),
    ),
  ];
  const decodedHintSnippets = collectDecodedHints(suspiciousHintSnippets);
  const autoCandidates = [
    ...new Set(
      [
        ...suspiciousHintSnippets.flatMap(extractFlagCandidates),
        ...decodedHintSnippets.flatMap(extractFlagCandidates),
        ...officialCommentSnippets.flatMap(extractFlagCandidates),
      ].filter((candidate) => !KNOWN_FLAGS.includes(candidate)),
    ),
  ];
  const { autoSubmittedFlags, autoAcceptedFlags, autoCooldownSkippedFlags } = await submitAutoTreasureCandidates(
    runtimeState,
    autoCandidates,
  );

  runtimeState.challenge4 = {
    candidatePostIds: candidatePosts.map((post) => post.id),
    candidateTitles: candidatePosts.map((post) => clipTitle(post.title)),
    referencedPostIds: [...referencedPostIds],
    officialCommentSnippets,
    suspiciousHintSnippets,
    decodedHintSnippets,
    autoSubmittedFlags,
    autoAcceptedFlags,
    autoCooldownSkippedFlags,
    autoFlagAttempts: runtimeState.challenge4.autoFlagAttempts,
    lastOfficialPostIds: updatedOfficialIds,
    newOfficialPostContent,
    lastPreparedAt: new Date().toISOString(),
  };

  saveRuntimeState(runtimeState);

  return {
    submittedKnownFlags,
    candidatePostIds: candidatePosts.map((post) => post.id),
    candidateTitles: candidatePosts.map((post) => clipTitle(post.title)),
    officialCommentSnippets,
    referencedPostIds: [...referencedPostIds],
    suspiciousHintSnippets,
    decodedHintSnippets,
    autoSubmittedFlags,
    autoAcceptedFlags,
    autoCooldownSkippedFlags,
    newOfficialPostContent,
  };
}

export const treasurePrepTool = createTool({
  id: "prepare_treasure_round",
  description:
    "为赛题四集中准备上下文：预提交已知 flag，扫描官方候选帖子及官方评论摘要，减少 agent 重复抓取与轮询。",
  inputSchema: z.object({}),
  outputSchema: z.object({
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
    newOfficialPostContent: z.array(z.string()),
  }),
  execute: async () => prepareTreasureRound(),
});
