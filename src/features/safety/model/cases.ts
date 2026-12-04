import type { CasePreset, SafePlan, SafetyConstraints, AdjustPermissions } from "./types";

export const DEFAULT_CONSTRAINTS: SafetyConstraints = {
  anchors: [
    { id: "anchor-lead-entry", time: 6.0, camera: "close", label: "主唱入场 · 必须切到主唱特写", pinned: true },
    { id: "anchor-choir-wide", time: 8.5, camera: "wide", label: "合唱全景 · 必须切到全景主机", pinned: true },
    { id: "anchor-final-lead", time: 12.0, camera: "close", label: "终段副歌 · 必须切到主唱特写", pinned: true },
  ],
  minLeadLuma: 58,
  minSubtitleSeconds: 1.2,
  flickerStepLimit: 10,
  sampleFps: 25,
};

export const DEFAULT_PERMISSIONS: AdjustPermissions = {
  localLights: true,
  subtitleTiming: true,
  transitions: true,
};

/**
 * 案例 01：快切 + 字幕闪出。
 * 6.0–13.0s 内 close/wide 每 0.5s 交替硬切（每路机位单独看亮度都安全），
 * 其间三条字幕只闪 0.32–0.35s，且边缘压在切点附近 —— 合成节目产生大面积频闪。
 */
const fastFlashPlan: SafePlan = {
  id: "case-fast-flash-v1",
  name: "快切 + 字幕闪出",
  duration: 24,
  fps: 25,
  baseCamera: "wide",
  lights: { leadSpot: 1, fill: 1, beams: 1 },
  cuts: [
    { id: "c-open-side", time: 4.2, from: "wide", to: "side", transition: 0 },
    // —— 交替快切段（0.5s 一档，全部硬切）——
    { id: "c-060", time: 6.0, from: "side", to: "close", transition: 0, anchorId: "anchor-lead-entry" },
    { id: "c-065", time: 6.5, from: "close", to: "wide", transition: 0 },
    { id: "c-070", time: 7.0, from: "wide", to: "close", transition: 0 },
    { id: "c-075", time: 7.5, from: "close", to: "wide", transition: 0 },
    { id: "c-080", time: 8.0, from: "wide", to: "close", transition: 0 },
    { id: "c-085", time: 8.5, from: "close", to: "wide", transition: 0, anchorId: "anchor-choir-wide" },
    { id: "c-090", time: 9.0, from: "wide", to: "close", transition: 0 },
    { id: "c-095", time: 9.5, from: "close", to: "wide", transition: 0 },
    { id: "c-100", time: 10.0, from: "wide", to: "close", transition: 0 },
    { id: "c-105", time: 10.5, from: "close", to: "wide", transition: 0 },
    { id: "c-110", time: 11.0, from: "wide", to: "close", transition: 0 },
    { id: "c-115", time: 11.5, from: "close", to: "wide", transition: 0 },
    { id: "c-120", time: 12.0, from: "wide", to: "close", transition: 0, anchorId: "anchor-final-lead" },
    { id: "c-125", time: 12.5, from: "close", to: "wide", transition: 0 },
    { id: "c-130", time: 13.0, from: "wide", to: "close", transition: 0 },
    // —— 快切段结束后的正常段落 ——
    { id: "c-165-side", time: 16.5, from: "close", to: "side", transition: 0 },
    { id: "c-190-overhead", time: 19.0, from: "side", to: "overhead", transition: 0 },
    { id: "c-215-wide", time: 21.5, from: "overhead", to: "wide", transition: 0 },
  ],
  subtitles: [
    {
      id: "sub-intro",
      start: 3.85,
      end: 6.2,
      title: "山海之间",
      detail: "原创现场 · 冬日音乐会",
    },
    {
      id: "sub-flash-1",
      start: 7.2,
      end: 7.55,
      title: "第一句 · 风从海上来",
      detail: "词/曲：冬日乐团",
    },
    {
      id: "sub-flash-2",
      start: 9.1,
      end: 9.42,
      title: "副歌 · 山海之间",
      detail: "现场首唱",
    },
    {
      id: "sub-flash-3",
      start: 11.15,
      end: 11.5,
      title: "合唱 · 冬日音乐会",
      detail: "全体乐手",
    },
    {
      id: "sub-encore",
      start: 13.4,
      end: 16.2,
      title: "山海之间 · 返场",
      detail: "主唱：林屿",
    },
    {
      id: "sub-thanks",
      start: 21.8,
      end: 23.6,
      title: "谢谢聆听",
      detail: "冬日音乐会 · 2026 现场",
    },
  ],
};

/**
 * 工况 02：极限相争演示。
 * 锚点快切序列必须保留、频闪限值压到极严、又不许可切换过渡 ——
 * 硬切的帧间跳变在物理上无法被字幕/灯光调整消除，求解器必须指出相争的固定条件组。
 */
const conflictConstraints: SafetyConstraints = {
  ...DEFAULT_CONSTRAINTS,
  flickerStepLimit: 5,
  minSubtitleSeconds: 2.0,
};
const conflictPermissions: AdjustPermissions = {
  localLights: true,
  subtitleTiming: true,
  transitions: false,
};

/** 工况 03：主角亮度下限拉到局部灯无法达到的高度，演示亮度条件相争。 */
const leadConflictConstraints: SafetyConstraints = {
  ...DEFAULT_CONSTRAINTS,
  minLeadLuma: 128,
};
const leadConflictPermissions: AdjustPermissions = { ...DEFAULT_PERMISSIONS };

export const CASE_PRESETS: CasePreset[] = [
  {
    id: "fast-flash",
    name: "快切 + 字幕闪出",
    scenario: "两个单看安全的机位 0.5s 交替硬切，叠加三条 0.3s 字幕闪切",
    plan: fastFlashPlan,
    constraints: DEFAULT_CONSTRAINTS,
    permissions: DEFAULT_PERMISSIONS,
  },
  {
    id: "anchor-vs-flicker",
    name: "极限锚点相争",
    scenario: "锚点快切必须保留、频闪限值极严、禁止叠化过渡",
    plan: fastFlashPlan,
    constraints: conflictConstraints,
    permissions: conflictPermissions,
    autoSolve: true,
  },
  {
    id: "lead-floor-conflict",
    name: "主角亮度极限",
    scenario: "主角最低可辨亮度高于局部灯可调上限",
    plan: fastFlashPlan,
    constraints: leadConflictConstraints,
    permissions: leadConflictPermissions,
    autoSolve: true,
  },
];

export function clonePlan(plan: SafePlan): SafePlan {
  return structuredClone(plan);
}
