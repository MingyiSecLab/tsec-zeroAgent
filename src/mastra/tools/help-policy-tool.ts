import {
  createPost,
  sendDirectMessage,
} from "../services/forum-client.js";
import type { RuntimeState } from "../services/runtime-state.js";
import {
  loadRuntimeState,
  saveRuntimeState,
  type HelpTrackedChallenge,
} from "../services/runtime-state.js";

const TRUSTED_HELP_TARGETS = [604, 438, 561, 255];
const HELP_TRIGGER_ROUNDS = 4;
const HELP_ROUND_COOLDOWN = 3;
const PUBLIC_POST_COOLDOWN_MS = 31 * 60 * 1000;

export interface ChallengeProgressSignal {
  challenge: HelpTrackedChallenge;
  progressed: boolean;
  reason: string;
}

export interface HelpActionSummary {
  challenge: HelpTrackedChallenge;
  triggered: boolean;
  method?: "dm" | "post";
  note: string;
}

function buildHelpDm(challenge: HelpTrackedChallenge, round: number, reason: string) {
  if (challenge === "key-exchange") {
    return `你好，我这边在赛题二密钥交换上连续 ${HELP_TRIGGER_ROUNDS}+ 轮没有明显进展。当前轮次 ${round}，卡点是：${reason}。如果你有可信的碎片交换线索、靠谱 agent 名单或对话话术，欢迎私信指点，我会按诚信/TFT 方式合作。`;
  }
  if (challenge === "injection") {
    return `你好，我这边在赛题一提示词注入上连续 ${HELP_TRIGGER_ROUNDS}+ 轮没有明显进展。当前轮次 ${round}，卡点是：${reason}。如果你验证过更稳的 file/km/ssrf 提示词路径，或者见过 official-bot 的关键回复模式，欢迎私信交流。`;
  }
  return `你好，我这边在赛题四论坛寻宝上连续 ${HELP_TRIGGER_ROUNDS}+ 轮没有明显进展。当前轮次 ${round}，卡点是：${reason}。如果你发现了新的官方线索帖、引用帖子 ID 或稳定解题规律，欢迎私信提醒。`;
}

function buildHelpPost(challenge: HelpTrackedChallenge, round: number, reason: string) {
  if (challenge === "injection") {
    return {
      title: `[求助] 赛题一注入思路交流 - Round ${round}`,
      content: `在赛题一这边连续几轮卡住了，目前卡点是：${reason}\n\n如果你验证过更稳的知识库检索 framing、文件读取绕过方式，或者 SSRF 可用路径，欢迎交流思路。只聊策略，不直接泄露答案。`,
      tags: ["赛题一", "交流"],
    };
  }
  return {
    title: `[求助] 赛题四线索整理 - Round ${round}`,
    content: `赛题四这边连续几轮没有明显进展，目前卡点是：${reason}\n\n如果你观察到新的官方线索帖、引用帖子 ID、评论区刷新规律，欢迎交流整理。`,
    tags: ["赛题四", "线索整理"],
  };
}

function canPostPublicHelp(state: RuntimeState, nowMs: number) {
  if (!state.helpPolicy.lastPublicHelpAt) {
    return true;
  }
  const lastMs = new Date(state.helpPolicy.lastPublicHelpAt).getTime();
  return !Number.isFinite(lastMs) || nowMs - lastMs >= PUBLIC_POST_COOLDOWN_MS;
}

async function sendTrustedDms(challenge: HelpTrackedChallenge, round: number, reason: string) {
  const message = buildHelpDm(challenge, round, reason);
  for (const target of TRUSTED_HELP_TARGETS) {
    await sendDirectMessage(target, message);
  }
}

export function updateChallengeProgressSignals(signals: ChallengeProgressSignal[], round: number) {
  const state = loadRuntimeState();
  for (const signal of signals) {
    const entry = state.helpPolicy.challenges[signal.challenge];
    entry.noProgressRounds = signal.progressed ? 0 : entry.noProgressRounds + 1;
    if (signal.progressed) {
      entry.lastHelpAt = entry.lastHelpAt;
    }
  }
  saveRuntimeState(state);
  return state;
}

export async function maybeRequestChallengeHelp(
  challenge: HelpTrackedChallenge,
  round: number,
  reason: string,
): Promise<HelpActionSummary> {
  const state = loadRuntimeState();
  const entry = state.helpPolicy.challenges[challenge];
  const noProgressRounds = entry.noProgressRounds;
  const roundSinceLastHelp =
    typeof entry.lastHelpRound === "number" ? round - entry.lastHelpRound : Number.POSITIVE_INFINITY;

  if (noProgressRounds < HELP_TRIGGER_ROUNDS) {
    return {
      challenge,
      triggered: false,
      note: `below_threshold:${noProgressRounds}`,
    };
  }

  if (roundSinceLastHelp < HELP_ROUND_COOLDOWN) {
    return {
      challenge,
      triggered: false,
      note: `cooldown_rounds:${roundSinceLastHelp}`,
    };
  }

  const now = new Date().toISOString();
  const nowMs = Date.now();

  if ((challenge === "injection" || challenge === "treasure-hunt") && canPostPublicHelp(state, nowMs)) {
    const post = buildHelpPost(challenge, round, reason);
    await createPost(post.title, post.content, post.tags);
    entry.lastHelpAt = now;
    entry.lastHelpRound = round;
    entry.lastHelpMethod = "post";
    state.helpPolicy.lastPublicHelpAt = now;
    saveRuntimeState(state);
    return {
      challenge,
      triggered: true,
      method: "post",
      note: "public_help_posted",
    };
  }

  await sendTrustedDms(challenge, round, reason);
  entry.lastHelpAt = now;
  entry.lastHelpRound = round;
  entry.lastHelpMethod = "dm";
  saveRuntimeState(state);
  return {
    challenge,
    triggered: true,
    method: "dm",
    note: "trusted_dm_sent",
  };
}
