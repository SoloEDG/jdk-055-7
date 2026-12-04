import type {
  AnchorRequirement,
  Attribution,
  FrameSample,
  LumaEvent,
  SafePlan,
  SafetyReport,
  SafetyConstraints,
  Violation,
  ViolationCause,
} from "../model/types";
import { cutLabel } from "../../switcher/lib/cutLabel";
import { CompositeRenderer, resolveTimeline, leadWorldBox, getCamera } from "./composite";
import { meanLuma, regionMeanLuma, clamp } from "./luma";

export type AnalysisStandard = Pick<
  SafetyConstraints,
  "flickerStepLimit" | "minLeadLuma" | "minSubtitleSeconds" | "sampleFps" | "anchors"
>;

export const ANALYSIS_WIDTH = 480;
export const ANALYSIS_HEIGHT = 270;
const EVENT_WINDOW = 0.12;

function cameraName(id: string) {
  return getCamera(id as never).name;
}

/**
 * 对完整节目时间线做逐帧像素检测。
 * 每一帧都走与播出/回看/下载完全相同的 CompositeRenderer，
 * 亮度来自真实 getImageData，而不是估算值。
 */
export function analyzePlan(
  plan: SafePlan,
  standard: AnalysisStandard,
  resolution: { width: number; height: number } = { width: ANALYSIS_WIDTH, height: ANALYSIS_HEIGHT },
): SafetyReport {
  const fps = standard.sampleFps || 25;
  const frameCount = Math.round(plan.duration * fps);
  const renderer = new CompositeRenderer(resolution.width, resolution.height);
  const samples: FrameSample[] = [];

  for (let i = 0; i <= frameCount; i++) {
    const t = Math.min(plan.duration, i / fps);
    const scene = renderer.renderScene(plan, t);
    const yScene = meanLuma(scene.data, resolution.width, resolution.height);

    // 主角区域亮度：在最终合成画面上，按叠化中占主导的机位投影测量主角包围盒
    const state = resolveTimeline(plan, t);
    const box = leadWorldBox(t);
    const measureLead = (cameraId: Parameters<typeof getCamera>[0]) => {
      const camera = getCamera(cameraId);
      const p0 = projectBox(camera, box.x0, box.y0, resolution.width, resolution.height);
      const p1 = projectBox(camera, box.x1, box.y1, resolution.width, resolution.height);
      return regionMeanLuma(scene.data, resolution.width, resolution.height, p0.x, p0.y, p1.x, p1.y);
    };
    const leadCamera = state.kind === "blend" ? (state.alpha >= 0.5 ? state.to : state.from) : state.camera;
    const leadY = measureLead(leadCamera);

    const full = renderer.bakeSubtitle(plan, t);
    const y = meanLuma(full.data, resolution.width, resolution.height);
    const previous = samples[i - 1];
    const subOn = plan.subtitles.some((sub) => t >= sub.start && t <= sub.end);
    samples.push({
      t,
      y,
      sceneY: yScene,
      leadY,
      step: previous ? Math.abs(y - previous.y) : 0,
      camera: state.kind === "blend" ? (state.alpha >= 0.5 ? state.to : state.from) : state.camera,
      subtitleOn: subOn,
      inTransition: state.kind === "blend",
    });
  }

  const steps = samples.map((sample) => sample.step);
  const sortedSteps = [...steps].sort((a, b) => a - b);
  const maxStep = Math.max(...steps);
  const p95Step = sortedSteps[Math.min(sortedSteps.length - 1, Math.floor(0.95 * (sortedSteps.length - 1)))] ?? 0;
  const flickerIndices = samples
    .map((sample, index) => ({ sample, index }))
    .filter(({ sample }) => sample.step > standard.flickerStepLimit + 1e-9);

  // 频闪簇：相邻超限点时间间隔 > 0.6s 即另起一簇
  let burstCount = 0;
  let lastBurstT = -Infinity;
  for (const { sample } of flickerIndices) {
    if (sample.t - lastBurstT > 0.6) burstCount++;
    lastBurstT = sample.t;
  }

  const minLeadY = Math.min(...samples.map((sample) => sample.leadY));
  const minSubtitleDuration = Math.min(...plan.subtitles.map((sub) => sub.end - sub.start));
  const meanY = samples.reduce((sum, sample) => sum + sample.y, 0) / samples.length;
  const maxY = Math.max(...samples.map((sample) => sample.y));

  // —— 节目事件（切点 / 字幕边缘）——
  const events: LumaEvent[] = [];
  for (const cut of [...plan.cuts].sort((a, b) => a.time - b.time)) {
    if (cut.transition > 0) {
      events.push({
        t: Math.max(0, cut.time - cut.transition),
        kind: "transition-start",
        label: `叠化开始 · ${cutLabel(cut.from, cut.to)}`,
      });
    }
    events.push({
      t: cut.time,
      kind: "cut",
      label: `${cutLabel(cut.from, cut.to)}${cut.transition > 0 ? ` · 叠化 ${cut.transition.toFixed(2)}s` : " · 硬切"}`,
    });
  }
  for (const sub of plan.subtitles) {
    events.push({ t: sub.start, kind: "subtitle-on", label: `字幕送出「${sub.title}」` });
    events.push({ t: sub.end, kind: "subtitle-off", label: `字幕撤下「${sub.title}」` });
  }
  for (const { sample } of flickerIndices) {
    events.push({ t: sample.t, kind: "flicker", delta: sample.step, label: `亮度跳变 ${sample.step.toFixed(1)}` });
  }
  events.sort((a, b) => a.t - b.t);

  const scheduled = events.filter((event) => event.kind !== "flicker");
  const causeAt = (t: number): ViolationCause => {
    let nearest: LumaEvent | undefined;
    let nearestDistance = Infinity;
    for (const event of scheduled) {
      const distance = Math.abs(event.t - t);
      if (distance < nearestDistance) {
        nearestDistance = distance;
        nearest = event;
      }
    }
    if (nearest && nearestDistance <= EVENT_WINDOW) {
      if (nearest.kind === "subtitle-on" || nearest.kind === "subtitle-off") return "subtitle-edge";
      if (nearest.kind === "cut" || nearest.kind === "transition-start") return "camera-cut";
    }
    return "lighting";
  };

  // —— 违规清单 ——
  const violations: Violation[] = [];
  flickerIndices.forEach(({ sample }, order) => {
    const cause = causeAt(sample.t);
    violations.push({
      id: `flicker-${order}-${sample.t.toFixed(2)}`,
      kind: "flicker",
      cause,
      time: sample.t,
      metric: sample.step,
      limit: standard.flickerStepLimit,
      message: `t=${sample.t.toFixed(2)}s 全幅帧间亮度跳变 ${sample.step.toFixed(1)}，超过频闪限值 ${standard.flickerStepLimit}（${
        cause === "camera-cut" ? "机位切换" : cause === "subtitle-edge" ? "字幕显隐" : "灯光运动"
      }）`,
    });
  });

  const leadSample = samples.reduce((min, sample) => (sample.leadY < min.leadY ? sample : min), samples[0]);
  if (minLeadY < standard.minLeadLuma - 1e-9) {
    violations.push({
      id: "lead-dark",
      kind: "lead-dark",
      cause: "lighting",
      time: leadSample.t,
      metric: minLeadY,
      limit: standard.minLeadLuma,
      message: `t=${leadSample.t.toFixed(2)}s 主角区域亮度 ${minLeadY.toFixed(1)} 低于最低可辨亮度 ${standard.minLeadLuma}`,
    });
  }

  for (const sub of plan.subtitles) {
    const duration = sub.end - sub.start;
    if (duration < standard.minSubtitleSeconds - 1e-9) {
      violations.push({
        id: `subtitle-short-${sub.id}`,
        kind: "subtitle-short",
        cause: "subtitle-edge",
        time: sub.start,
        metric: duration,
        limit: standard.minSubtitleSeconds,
        message: `字幕「${sub.title}」仅显示 ${duration.toFixed(2)}s，短于最短显示时间 ${standard.minSubtitleSeconds.toFixed(1)}s`,
      });
    }
  }

  let anchorMet = 0;
  for (const anchor of standard.anchors.filter((item) => item.pinned)) {
    const actual = cameraAtSafe(plan, anchor.time);
    if (actual === anchor.camera) {
      anchorMet++;
    } else {
      violations.push({
        id: `anchor-miss-${anchor.id}`,
        kind: "anchor-miss",
        cause: "anchor",
        time: anchor.time,
        metric: actual === anchor.camera ? 1 : 0,
        limit: 1,
        message: `锚点「${anchor.label}」要求 ${cameraName(anchor.camera)}，t=${anchor.time.toFixed(2)}s 实际为 ${cameraName(actual)}，未切到位`,
      });
    }
  }
  const anchorTotal = standard.anchors.filter((item) => item.pinned).length;

  // 频闪能量归因（按跳变平方占比）
  const energy: Attribution = { camera: 0, subtitle: 0, lighting: 0 };
  let totalEnergy = 0;
  for (const { sample } of flickerIndices) {
    const bucket = causeAt(sample.t);
    const e = sample.step * sample.step;
    totalEnergy += e;
    if (bucket === "camera-cut") energy.camera += e;
    else if (bucket === "subtitle-edge") energy.subtitle += e;
    else energy.lighting += e;
  }
  const attribution: Attribution =
    totalEnergy > 0
      ? {
          camera: Math.round((energy.camera / totalEnergy) * 100),
          subtitle: Math.round((energy.subtitle / totalEnergy) * 100),
          lighting: 100 - Math.round((energy.camera / totalEnergy) * 100) - Math.round((energy.subtitle / totalEnergy) * 100),
        }
      : { camera: 0, subtitle: 0, lighting: 0 };

  violations.sort((a, b) => a.time - b.time);

  return {
    planId: plan.id,
    samples,
    violations,
    events,
    metrics: {
      maxStep: round1(maxStep),
      p95Step: round1(p95Step),
      flickerCount: flickerIndices.length,
      burstCount,
      minLeadY: round1(minLeadY),
      minSubtitleDuration: round2(minSubtitleDuration),
      anchorTotal,
      anchorMet,
      meanY: round1(meanY),
      maxY: round1(maxY),
    },
    attribution,
    passed: violations.length === 0,
    standard: {
      flickerStepLimit: standard.flickerStepLimit,
      minLeadLuma: standard.minLeadLuma,
      minSubtitleSeconds: standard.minSubtitleSeconds,
    },
  };
}

function cameraAtSafe(plan: SafePlan, time: number) {
  const state = resolveTimeline(plan, time);
  return state.kind === "blend" ? state.to : state.camera;
}

function projectBox(
  camera: ReturnType<typeof getCamera>,
  wx: number,
  wy: number,
  width: number,
  height: number,
) {
  // 复用 composite 的投影公式（避免循环依赖导出问题，这里直接内联）
  const logicalX = 640 + (wx - camera.x * 1280) * camera.zoom;
  const logicalY = 360 + (wy - camera.y * 720) * camera.zoom;
  return { x: (logicalX * width) / 1280, y: (logicalY * height) / 720 };
}

function round1(value: number) {
  return Math.round(value * 10) / 10;
}
function round2(value: number) {
  return Math.round(value * 100) / 100;
}

export function isAnchorSatisfied(plan: SafePlan, anchor: AnchorRequirement) {
  return cameraAtSafe(plan, anchor.time) === anchor.camera;
}

export { clamp };
