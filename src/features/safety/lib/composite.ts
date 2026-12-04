import type { Camera, CameraId } from "../../../shared/document";
import { cameras } from "../../cameras/model/cameras";
import { drawCamera } from "../../cameras/lib/drawCamera";
import { performersAt } from "../../cameras/lib/stage";
import { clamp } from "./luma";
import type { Cut, SafePlan, SubtitleInterval, LightLevels } from "../model/types";

export const LOGICAL_W = 1280;
export const LOGICAL_H = 720;

export const LIGHT_RANGES = {
  leadSpot: { min: 0.85, max: 1.3, step: 0.05, label: "主唱追光" },
  fill: { min: 0.85, max: 1.25, step: 0.05, label: "侧台补光" },
  beams: { min: 0.7, max: 1.3, step: 0.05, label: "光束灯" },
} as const;

const cameraById = new Map<CameraId, Camera>(cameras.map((camera) => [camera.id, camera]));

export function getCamera(id: CameraId): Camera {
  return cameraById.get(id) ?? cameras[0];
}

/** 把舞台世界坐标投影到设备像素（与 drawCamera 的变换完全一致） */
export function projectWorld(
  camera: Camera,
  wx: number,
  wy: number,
  width: number,
  height: number,
): { x: number; y: number } {
  const logicalX = LOGICAL_W / 2 + (wx - camera.x * LOGICAL_W) * camera.zoom;
  const logicalY = LOGICAL_H / 2 + (wy - camera.y * LOGICAL_H) * camera.zoom;
  return { x: (logicalX * width) / LOGICAL_W, y: (logicalY * height) / LOGICAL_H };
}

/** 主唱（主角）在世界坐标中的上半身包围盒 */
export function leadWorldBox(time: number) {
  const lead = performersAt(time)[0];
  return { cx: lead.x, x0: lead.x - 62, x1: lead.x + 62, y0: lead.y - 74, y1: lead.y + 50 };
}

export type TimelineState =
  | { kind: "single"; camera: CameraId }
  | { kind: "blend"; from: CameraId; to: CameraId; alpha: number; cut: Cut };

export function sortedCuts(plan: SafePlan): Cut[] {
  return [...plan.cuts].sort((a, b) => a.time - b.time);
}

/** 解析 t 时刻的机位状态；叠化区间内返回 blend，锚点时刻叠化恰好完成 */
export function resolveTimeline(plan: SafePlan, time: number): TimelineState {
  const cuts = sortedCuts(plan);
  let current: CameraId = plan.baseCamera;
  let completed: Cut | undefined;
  for (const cut of cuts) {
    if (cut.time <= time + 1e-9) {
      current = cut.to;
      completed = cut;
    } else {
      break;
    }
  }
  const next = cuts.find((cut) => cut.time > time + 1e-9);
  if (next && next.transition > 0) {
    const start = next.time - next.transition;
    if (time >= start - 1e-9) {
      const alpha = clamp((time - start) / next.transition, 0, 1);
      if (alpha >= 0.999) return { kind: "single", camera: next.to };
      return { kind: "blend", from: next.from, to: next.to, alpha, cut: next };
    }
  }
  void completed;
  return { kind: "single", camera: current };
}

export function cameraAt(plan: SafePlan, time: number): CameraId {
  const state = resolveTimeline(plan, time);
  return state.kind === "blend" ? (state.alpha >= 0.5 ? state.to : state.from) : state.camera;
}

function wrapText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  const lines: string[] = [];
  let line = "";
  for (const char of text) {
    if (char === "\n") {
      lines.push(line);
      line = "";
      continue;
    }
    const candidate = line + char;
    if (ctx.measureText(candidate).width > maxWidth && line) {
      lines.push(line);
      line = char;
    } else {
      line = candidate;
    }
  }
  if (line) lines.push(line);
  return lines;
}

/** 把字幕按 GraphicOverlay 的版面烘焙进画布，保证检测到的就是播出的画面 */
export function drawSubtitle(
  ctx: CanvasRenderingContext2D,
  sub: SubtitleInterval,
  time: number,
  width: number,
  height: number,
): void {
  if (time < sub.start || time > sub.end) return;
  const fade = sub.fade ?? 0;
  let alpha = 1;
  if (fade > 0) {
    alpha = Math.min(clamp((time - sub.start) / fade, 0, 1), clamp((sub.end - time) / fade, 0, 1));
  }
  if (alpha <= 0.01) return;

  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.scale(width / LOGICAL_W, height / LOGICAL_H);

  const boxLeft = LOGICAL_W * 0.05;
  const boxBottom = LOGICAL_H * (1 - 0.09);
  const maxBoxWidth = LOGICAL_W * 0.84;
  const borderW = 8;
  const padLeft = 28;
  const padRight = 32;
  const padTop = 18;
  const padBottom = 18;
  const titleSize = 50;
  const detailSize = 22;
  const titleLH = titleSize * 1.28;
  const detailLH = detailSize * 1.4;
  const gap = 8;
  const fontStack = '"PingFang SC","Hiragino Sans GB","Microsoft YaHei",system-ui,sans-serif';

  ctx.font = `600 ${titleSize}px ${fontStack}`;
  const titleLines = wrapText(ctx, sub.title, maxBoxWidth - borderW - padLeft - padRight);
  ctx.font = `400 ${detailSize}px ${fontStack}`;
  const detailLines = wrapText(ctx, sub.detail, maxBoxWidth - borderW - padLeft - padRight);

  const titleWidth = Math.max(...titleLines.map((line) => ctx.measureText(line).width));
  const detailWidth = Math.max(...detailLines.map((line) => ctx.measureText(line).width));
  const contentWidth = Math.max(titleWidth, detailWidth, 40);
  const boxWidth = Math.min(maxBoxWidth, contentWidth + borderW + padLeft + padRight);
  const boxHeight =
    padTop + titleLines.length * titleLH + (detailLines.length ? gap + detailLines.length * detailLH : 0) + padBottom;
  const boxTop = boxBottom - boxHeight;

  const bg = ctx.createLinearGradient(boxLeft, 0, boxLeft + boxWidth, 0);
  bg.addColorStop(0, "rgba(22,28,52,0.96)");
  bg.addColorStop(1, "rgba(25,29,50,0.86)");
  ctx.fillStyle = bg;
  ctx.fillRect(boxLeft, boxTop, boxWidth, boxHeight);
  ctx.fillStyle = "#c9a5eb";
  ctx.fillRect(boxLeft, boxTop, borderW, boxHeight);

  const textX = boxLeft + borderW + padLeft;
  ctx.textBaseline = "alphabetic";
  ctx.fillStyle = "#ece9f7";
  ctx.font = `600 ${titleSize}px ${fontStack}`;
  let cursorY = boxTop + padTop + titleSize * 0.84;
  for (const line of titleLines) {
    ctx.fillText(line, textX, cursorY);
    cursorY += titleLH;
  }
  if (detailLines.length) {
    cursorY = boxTop + padTop + titleLines.length * titleLH + gap + detailSize * 0.84;
    ctx.fillStyle = "#c6c3da";
    ctx.font = `400 ${detailSize}px ${fontStack}`;
    for (const line of detailLines) {
      ctx.fillText(line, textX, cursorY);
      cursorY += detailLH;
    }
  }
  ctx.restore();
}

/** 局部灯光叠加层：只作用于灯区/主角区域，绝不做整幅亮度缩放 */
function applyLocalLightOverlays(
  ctx: CanvasRenderingContext2D,
  camera: Camera,
  time: number,
  width: number,
  height: number,
  lights: LightLevels,
) {
  const k = width / LOGICAL_W;
  const lead = performersAt(time)[0];
  const spot = projectWorld(camera, lead.x, lead.y - 42, width, height);
  const spotRadius = 205 * camera.zoom * k;
  const spotDelta = lights.leadSpot - 1;
  if (Math.abs(spotDelta) > 0.001) {
    const gradient = ctx.createRadialGradient(spot.x, spot.y, 0, spot.x, spot.y, spotRadius);
    if (spotDelta > 0) {
      const peak = clamp(spotDelta * 1.05, 0, 0.38);
      gradient.addColorStop(0, `rgba(255,232,202,${peak.toFixed(3)})`);
      gradient.addColorStop(0.55, `rgba(255,232,202,${(peak * 0.45).toFixed(3)})`);
      gradient.addColorStop(1, "rgba(255,232,202,0)");
      ctx.save();
      ctx.globalCompositeOperation = "lighter";
      ctx.fillStyle = gradient;
      ctx.beginPath();
      ctx.arc(spot.x, spot.y, spotRadius, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    } else {
      const peak = clamp(-spotDelta * 0.6, 0, 0.26);
      gradient.addColorStop(0, `rgba(0,0,0,${peak.toFixed(3)})`);
      gradient.addColorStop(1, "rgba(0,0,0,0)");
      ctx.fillStyle = gradient;
      ctx.beginPath();
      ctx.arc(spot.x, spot.y, spotRadius, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  const fill = projectWorld(camera, 320, 430, width, height);
  const fillRadius = 430 * camera.zoom * k;
  const fillDelta = lights.fill - 1;
  if (fillDelta > 0.001) {
    const peak = clamp(fillDelta * 0.6, 0, 0.22);
    const gradient = ctx.createRadialGradient(fill.x, fill.y, 0, fill.x, fill.y, fillRadius);
    gradient.addColorStop(0, `rgba(158,184,255,${peak.toFixed(3)})`);
    gradient.addColorStop(1, "rgba(158,184,255,0)");
    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    ctx.fillStyle = gradient;
    ctx.beginPath();
    ctx.arc(fill.x, fill.y, fillRadius, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
}

function renderLayer(
  ctx: CanvasRenderingContext2D,
  cameraId: CameraId,
  plan: SafePlan,
  time: number,
  width: number,
  height: number,
) {
  const camera = getCamera(cameraId);
  drawCamera(ctx, camera, time, width, height, { beamScale: plan.lights.beams });
  applyLocalLightOverlays(ctx, camera, time, width, height, plan.lights);
}

export type ScratchLayers = { a: HTMLCanvasElement; b: HTMLCanvasElement };

export function createScratch(width: number, height: number): ScratchLayers {
  const a = document.createElement("canvas");
  a.width = width;
  a.height = height;
  const b = document.createElement("canvas");
  b.width = width;
  b.height = height;
  return { a, b };
}

/** 把完整合成画面（机位+灯光+过渡+字幕）绘制到目标上下文 */
export function renderComposite(
  target: CanvasRenderingContext2D,
  plan: SafePlan,
  time: number,
  width: number,
  height: number,
  scratch?: ScratchLayers,
  includeSubtitle = true,
) {
  const state = resolveTimeline(plan, time);
  if (state.kind === "blend") {
    const layers = scratch ?? createScratch(width, height);
    const ctxA = layers.a.getContext("2d")!;
    const ctxB = layers.b.getContext("2d")!;
    ctxA.clearRect(0, 0, width, height);
    ctxB.clearRect(0, 0, width, height);
    renderLayer(ctxA, state.from, plan, time, width, height);
    renderLayer(ctxB, state.to, plan, time, width, height);
    target.clearRect(0, 0, width, height);
    target.drawImage(layers.a, 0, 0, width, height);
    target.globalAlpha = state.alpha;
    target.drawImage(layers.b, 0, 0, width, height);
    target.globalAlpha = 1;
  } else {
    target.clearRect(0, 0, width, height);
    renderLayer(target, state.camera, plan, time, width, height);
  }
  if (includeSubtitle) {
    const sub = plan.subtitles.find((item) => time >= item.start && time <= item.end);
    if (sub) drawSubtitle(target, sub, time, width, height);
  }
}

/** 分析/检测用的离屏合成器：可在字幕前后分别取像素，得到场景亮度与全幅亮度 */
export class CompositeRenderer {
  readonly canvas: HTMLCanvasElement;
  readonly ctx: CanvasRenderingContext2D;
  private readonly scratch: ScratchLayers;

  constructor(readonly width: number, readonly height: number) {
    this.canvas = document.createElement("canvas");
    this.canvas.width = width;
    this.canvas.height = height;
    this.ctx = this.canvas.getContext("2d", { willReadFrequently: true })!;
    this.scratch = createScratch(width, height);
  }

  /** 仅绘制人+灯+机位（含过渡），返回场景 ImageData */
  renderScene(plan: SafePlan, time: number): ImageData {
    renderComposite(this.ctx, plan, time, this.width, this.height, this.scratch, false);
    return this.ctx.getImageData(0, 0, this.width, this.height);
  }

  /** 在当前场景上烘焙字幕，返回合成 ImageData */
  bakeSubtitle(plan: SafePlan, time: number): ImageData {
    const sub = plan.subtitles.find((item) => time >= item.start && time <= item.end);
    if (sub) drawSubtitle(this.ctx, sub, time, this.width, this.height);
    return this.ctx.getImageData(0, 0, this.width, this.height);
  }
}
