import type { CameraId } from "../../../shared/document";

/** 局部灯光分区（只允许局部微调，不提供整幅压暗） */
export type LightLevels = {
  /** 主唱追光倍率，1 为原演出灯位 */
  leadSpot: number;
  /** 侧台补光倍率 */
  fill: number;
  /** 光束灯倍率 */
  beams: number;
};

/** 字幕显隐区间（时间单位秒，25fps 节目时钟） */
export type SubtitleInterval = {
  id: string;
  start: number;
  end: number;
  title: string;
  detail: string;
  /** 淡入淡出时长（秒），0 为原始硬显硬隐 */
  fade?: number;
};

/** 一次切换：time 是新机位完全到位的时刻；transition>0 表示在 [time-transition, time] 叠化 */
export type Cut = {
  id: string;
  time: number;
  from: CameraId;
  to: CameraId;
  transition: number;
  /** 若该切位承担某个固定锚点，记录锚点 id */
  anchorId?: string;
};

/** 必须切到位的节目锚点（固定条件） */
export type AnchorRequirement = {
  id: string;
  time: number;
  camera: CameraId;
  label: string;
  pinned: boolean;
};

/** 一份完整节目时间线：原案或修改稿共用同一结构，保证检测与回放同一份画面 */
export type SafePlan = {
  id: string;
  name: string;
  duration: number;
  fps: number;
  baseCamera: CameraId;
  lights: LightLevels;
  cuts: Cut[];
  subtitles: SubtitleInterval[];
};

/** 播出安全固定条件 */
export type SafetyConstraints = {
  anchors: AnchorRequirement[];
  /** 主角区域最低可辨亮度（0–255 Rec.601 均值） */
  minLeadLuma: number;
  /** 字幕最短显示时间（秒） */
  minSubtitleSeconds: number;
  /** 相邻帧平均亮度跳变限值（0–255），超过即记为频闪 */
  flickerStepLimit: number;
  /** 逐帧检测采样率 */
  sampleFps: number;
};

/** 许可调整范围 */
export type AdjustPermissions = {
  localLights: boolean;
  subtitleTiming: boolean;
  transitions: boolean;
};

export type FrameSample = {
  t: number;
  /** 合成画面全幅平均亮度 */
  y: number;
  /** 不含字幕的场景平均亮度（人+灯） */
  sceneY: number;
  /** 主角所在区域平均亮度 */
  leadY: number;
  /** 与上一采样帧的亮度差 */
  step: number;
  /** 该时刻主导机位 */
  camera: CameraId;
  subtitleOn: boolean;
  inTransition: boolean;
};

export type ViolationKind = "flicker" | "lead-dark" | "subtitle-short" | "anchor-miss";
export type ViolationCause = "camera-cut" | "subtitle-edge" | "lighting" | "anchor";

export type Violation = {
  id: string;
  kind: ViolationKind;
  cause: ViolationCause;
  time: number;
  message: string;
  metric: number;
  limit: number;
};

export type LumaEvent = {
  t: number;
  kind: "cut" | "transition-start" | "subtitle-on" | "subtitle-off" | "flicker";
  label: string;
  delta?: number;
};

export type SafetyMetrics = {
  maxStep: number;
  p95Step: number;
  flickerCount: number;
  burstCount: number;
  minLeadY: number;
  minSubtitleDuration: number;
  anchorTotal: number;
  anchorMet: number;
  meanY: number;
  maxY: number;
};

export type Attribution = {
  camera: number;
  subtitle: number;
  lighting: number;
};

export type SafetyReport = {
  planId: string;
  samples: FrameSample[];
  violations: Violation[];
  events: LumaEvent[];
  metrics: SafetyMetrics;
  attribution: Attribution;
  passed: boolean;
  standard: {
    flickerStepLimit: number;
    minLeadLuma: number;
    minSubtitleSeconds: number;
  };
};

export type ChangeCategory = "light" | "subtitle" | "transition" | "anchor";
export type ChangeRecord = {
  id: string;
  category: ChangeCategory;
  target: string;
  before: string;
  after: string;
  reason: string;
};

export type ConflictConditionRole = "anchor" | "luma-floor" | "subtitle-min" | "flicker-standard" | "permission";
export type ConflictCondition = {
  role: ConflictConditionRole;
  label: string;
  value: string;
};

export type ConflictGroup = {
  id: string;
  title: string;
  conditions: ConflictCondition[];
  explanation: string;
  relaxations: string[];
};

export type Revision = {
  plan: SafePlan;
  changes: ChangeRecord[];
  report: SafetyReport;
  originalReport: SafetyReport;
  constraints: SafetyConstraints;
  permissions: AdjustPermissions;
  fingerprint: string;
};

export type ApprovedRevision = Revision & {
  detectionId: string;
  approvedAt: number;
};

export type SolveResult =
  | { status: "feasible"; revision: Revision }
  | { status: "infeasible"; conflicts: ConflictGroup[]; report: SafetyReport };

export type CasePreset = {
  id: string;
  name: string;
  scenario: string;
  plan: SafePlan;
  constraints: SafetyConstraints;
  permissions: AdjustPermissions;
  /** 载入后自动求解并演示相争 */
  autoSolve?: boolean;
};
