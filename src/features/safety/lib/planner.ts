import type {
  AdjustPermissions,
  ChangeRecord,
  ConflictGroup,
  ConflictCondition,
  Revision,
  SafePlan,
  SafetyConstraints,
  SafetyReport,
  SolveResult,
  SubtitleInterval,
  Cut,
} from "../model/types";
import { clonePlan } from "../model/cases";
import { analyzePlan, type AnalysisStandard } from "./analyzer";
import { CompositeRenderer, getCamera, LIGHT_RANGES } from "./composite";
import { meanLuma, fingerprint, clamp } from "./luma";
import { cutLabel } from "../../switcher/lib/cutLabel";

const TRANSITION_CANDIDATES = [0.12, 0.2, 0.28, 0.36, 0.45];
const SUBTITLE_GUARD = 0.22;
const MAX_SUBTITLE_FADE = 0.3;

export function toStandard(constraints: SafetyConstraints): AnalysisStandard {
  return {
    flickerStepLimit: constraints.flickerStepLimit,
    minLeadLuma: constraints.minLeadLuma,
    minSubtitleSeconds: constraints.minSubtitleSeconds,
    sampleFps: constraints.sampleFps,
    anchors: constraints.anchors,
  };
}

export function analyze(plan: SafePlan, constraints: SafetyConstraints): SafetyReport {
  return analyzePlan(plan, toStandard(constraints));
}

function cameraName(id: string) {
  return getCamera(id as Cut["to"]).name;
}

function fmtTime(t: number) {
  return `${t.toFixed(2)}s`;
}

/** 把固定锚点落实为时间线上的切位（同时间已有切位则按锚点机位校正） */
function enforceAnchors(plan: SafePlan, constraints: SafetyConstraints, changes: ChangeRecord[]) {
  const pinned = constraints.anchors.filter((anchor) => anchor.pinned).sort((a, b) => a.time - b.time);
  for (const anchor of pinned) {
    const existing = plan.cuts.find((cut) => Math.abs(cut.time - anchor.time) < 1e-6);
    if (existing) {
      if (existing.to !== anchor.camera) {
        changes.push({
          id: `anchor-retarget-${anchor.id}`,
          category: "anchor",
          target: anchor.label,
          before: `${fmtTime(anchor.time)} 切到 ${cameraName(existing.to)}`,
          after: `${fmtTime(anchor.time)} 切到 ${cameraName(anchor.camera)}`,
          reason: "锚点是必须切到位的固定条件，校正该切位机位",
        });
        existing.to = anchor.camera;
      }
      existing.anchorId = anchor.id;
    } else {
      const before = cameraAtBefore(plan, anchor.time);
      plan.cuts.push({
        id: `anchor-cut-${anchor.id}`,
        time: anchor.time,
        from: before,
        to: anchor.camera,
        transition: 0,
        anchorId: anchor.id,
      });
      changes.push({
        id: `anchor-insert-${anchor.id}`,
        category: "anchor",
        target: anchor.label,
        before: `${fmtTime(anchor.time)} 无固定切位`,
        after: `${fmtTime(anchor.time)} 切到 ${cameraName(anchor.camera)}`,
        reason: "按节目锚点新增必须到位的切位",
      });
    }
  }
  plan.cuts.sort((a, b) => a.time - b.time);
}

function cameraAtBefore(plan: SafePlan, time: number) {
  const probe = Math.max(0, time - 0.05);
  let current = plan.baseCamera;
  for (const cut of [...plan.cuts].sort((a, b) => a.time - b.time)) {
    if (cut.time <= probe + 1e-9) current = cut.to;
    else break;
  }
  return current;
}

function cutTimes(plan: SafePlan): number[] {
  return plan.cuts.map((cut) => cut.time);
}

function nearestCutDistance(time: number, times: number[]) {
  return times.reduce((best, t) => Math.min(best, Math.abs(t - time)), Infinity);
}

/** 重排字幕：先满足最短显示，再把显隐边缘避开切点 */
function repairSubtitles(plan: SafePlan, constraints: SafetyConstraints, changes: ChangeRecord[]) {
  const minDur = constraints.minSubtitleSeconds;
  const times = cutTimes(plan);
  const occupied: Array<[number, number]> = plan.subtitles
    .filter((sub) => sub.end - sub.start >= minDur - 1e-9)
    .map((sub) => [sub.start, sub.end]);

  for (const sub of plan.subtitles) {
    const duration = sub.end - sub.start;
    if (duration >= minDur - 1e-9) continue;
    const targetDur = Math.round(minDur * 100) / 100;
    const originalStart = sub.start;
    let best: { start: number; cost: number } | null = null;
    for (let offset = -1.6; offset <= 1.6001; offset += 0.05) {
      const start = Math.round((originalStart + offset) * 100) / 100;
      const end = Math.round((start + targetDur) * 100) / 100;
      if (start < 0.15 || end > plan.duration - 0.15) continue;
      const overlaps = occupied.some(([s, e]) => start < e - 0.05 && end > s + 0.05);
      if (overlaps) continue;
      const edgeGuard =
        Math.max(0, SUBTITLE_GUARD - nearestCutDistance(start, times)) +
        Math.max(0, SUBTITLE_GUARD - nearestCutDistance(end, times));
      const cost = edgeGuard * 12 + Math.abs(offset) * 0.6;
      if (!best || cost < best.cost) best = { start, cost };
    }
    const newStart = best?.start ?? originalStart;
    const newEnd = Math.round((newStart + targetDur) * 100) / 100;
    occupied.push([newStart, newEnd]);
    changes.push({
      id: `subtitle-fix-${sub.id}`,
      category: "subtitle",
      target: `字幕「${sub.title}」`,
      before: `${fmtTime(sub.start)}–${fmtTime(sub.end)} 仅显示 ${duration.toFixed(2)}s（闪出）`,
      after: `${fmtTime(newStart)}–${fmtTime(newEnd)} 显示 ${targetDur.toFixed(2)}s${
        Math.abs(newStart - originalStart) > 0.01 ? "，并避开切换点" : ""
      }`,
      reason: `满足字幕最短显示 ${minDur.toFixed(1)}s，减少边缘与快切叠加造成的亮度冲击`,
    });
    sub.start = newStart;
    sub.end = newEnd;
    sub.fade = sub.fade ?? 0.12;
  }
}

/** 用真实像素摆幅预测每个硬切所需叠化时长，再由全片检测复核 */
function chooseTransitions(plan: SafePlan, constraints: SafetyConstraints, changes: ChangeRecord[]) {
  const renderer = new CompositeRenderer(320, 180);
  const fps = constraints.sampleFps;
  const sorted = [...plan.cuts].sort((a, b) => a.time - b.time);
  sorted.forEach((cut, index) => {
    const previousTime = index === 0 ? 0 : sorted[index - 1].time;
    const capByGap = Math.min(TRANSITION_CANDIDATES[TRANSITION_CANDIDATES.length - 1], cut.time - previousTime);
    const before = renderer.renderScene(plan, Math.max(0, cut.time - 0.03));
    const after = renderer.renderScene(plan, Math.min(plan.duration, cut.time + 0.03));
    const yBefore = meanLuma(before.data, renderer.width, renderer.height);
    const yAfter = meanLuma(after.data, renderer.width, renderer.height);
    const swing = Math.abs(yAfter - yBefore);

    let chosen = 0;
    // 硬切时整个摆幅会落进一个采样间隔；摆幅小到限值 55% 以内的切位保持硬切（单看安全）
    if (swing > constraints.flickerStepLimit * 0.55) {
      for (const candidate of TRANSITION_CANDIDATES) {
        if (candidate > capByGap + 1e-9) continue;
        const frames = Math.max(1, Math.round(candidate * fps));
        const predictedStep = (swing / frames) * 1.2 + 1;
        chosen = candidate; // 兜底：取当前最大可行值，复核阶段还会定向加大
        if (predictedStep <= constraints.flickerStepLimit * 0.75) break;
      }
    }
    cut.transition = chosen;
    if (chosen > 0) {
      changes.push({
        id: `transition-${cut.id}`,
        category: "transition",
        target: `切换 ${cutLabel(cut.from, cut.to)}`,
        before: `${fmtTime(cut.time)} 硬切（切位亮度摆幅 ${swing.toFixed(1)}）`,
        after: `${fmtTime(cut.time)} 前 ${chosen.toFixed(2)}s 交叉叠化，锚点时刻新机位完全到位`,
        reason: "把单帧完成的亮度跳变摊到若干帧，消除大面积频闪",
      });
    }
  });
}

/** 主角亮度不足时，只在许可范围内上调局部灯 */
function repairLeadLight(plan: SafePlan, constraints: SafetyConstraints, report: SafetyReport, changes: ChangeRecord[]): SafetyReport {
  if (!constraints.anchors.some((a) => a.pinned)) return report;
  const dark = report.violations.find((v) => v.kind === "lead-dark");
  if (!dark) return report;

  // 局部灯协同梯：追光与补光同步小幅上调，取第一个达标的最小增益组合
  const ladder: Array<{ spot: number; fill: number }> = [
    { spot: 1.1, fill: 1.08 },
    { spot: 1.15, fill: 1.12 },
    { spot: 1.2, fill: 1.18 },
    { spot: 1.25, fill: 1.22 },
    { spot: LIGHT_RANGES.leadSpot.max, fill: LIGHT_RANGES.fill.max },
  ];
  let best: { spot: number; fill: number; next: SafetyReport } | null = null;
  for (const step of ladder) {
    plan.lights.leadSpot = Math.min(step.spot, LIGHT_RANGES.leadSpot.max);
    plan.lights.fill = Math.min(step.fill, LIGHT_RANGES.fill.max);
    const next = analyze(plan, constraints);
    if (!next.violations.some((v) => v.kind === "lead-dark")) {
      best = { spot: plan.lights.leadSpot, fill: plan.lights.fill, next };
      break;
    }
  }

  if (best) {
    changes.push({
      id: "light-lead-spot",
      category: "light",
      target: "主唱追光 + 侧台补光（局部灯）",
      before: `倍率 1.00/1.00 · 主角最低亮度 ${report.metrics.minLeadY}`,
      after: `追光 ×${best.spot.toFixed(2)}、补光 ×${best.fill.toFixed(2)} · 主角最低亮度 ${best.next.metrics.minLeadY}`,
      reason: "仅提升主角灯区与侧台补光，守住主角最低可辨亮度；不使用整幅压暗/整幅提亮",
    });
    return best.next;
  }
  // 许可范围内无法达标：停在最大局部灯，交给冲突诊断指出相争条件
  plan.lights.leadSpot = LIGHT_RANGES.leadSpot.max;
  plan.lights.fill = LIGHT_RANGES.fill.max;
  return analyze(plan, constraints);
}

/** 复核后对残留跳变做定向升级：加大叠化 / 给字幕加淡入淡出（严格遵守许可） */
function escalate(
  plan: SafePlan,
  constraints: SafetyConstraints,
  report: SafetyReport,
  permissions: AdjustPermissions,
): SafetyReport {
  let current = report;
  for (let round = 0; round < 3; round++) {
    const flicker = current.violations.filter((v) => v.kind === "flicker");
    if (!flicker.length) break;
    let touched = false;
    const cutTimes = sortedCutsSafe(plan);
    for (const violation of flicker.slice(0, 12)) {
      if (violation.cause === "camera-cut" && permissions.transitions) {
        const cut = cutTimes.reduce<Cut | undefined>((best, cut) => {
          const distance = Math.abs(cut.time - violation.time);
          if (!best || distance < Math.abs(best.time - violation.time)) return cut;
          return best;
        }, undefined);
        if (cut && Math.abs(cut.time - violation.time) <= 0.16) {
          const next = TRANSITION_CANDIDATES.find((d) => d > cut.transition + 1e-9 && d <= transitionCap(plan, cut));
          if (next !== undefined) {
            cut.transition = next;
            touched = true;
          }
        }
      } else if (violation.cause === "subtitle-edge" && permissions.subtitleTiming) {
        const sub = plan.subtitles.find((item) => Math.abs(item.start - violation.time) <= 0.12 || Math.abs(item.end - violation.time) <= 0.12);
        if (sub) {
          const nextFade = Math.min(MAX_SUBTITLE_FADE, (sub.fade ?? 0) + 0.12);
          if (nextFade > (sub.fade ?? 0) + 1e-9) {
            sub.fade = Math.round(nextFade * 100) / 100;
            touched = true;
          }
        }
      }
    }
    if (!touched) break;
    current = analyze(plan, constraints);
  }
  return current;
}

function sortedCutsSafe(plan: SafePlan): Cut[] {
  return [...plan.cuts].sort((a, b) => a.time - b.time);
}

function transitionCap(plan: SafePlan, cut: Cut): number {
  const sorted = sortedCutsSafe(plan);
  const index = sorted.findIndex((item) => item.id === cut.id);
  const previousTime = index <= 0 ? 0 : sorted[index - 1].time;
  return Math.min(TRANSITION_CANDIDATES[TRANSITION_CANDIDATES.length - 1], cut.time - previousTime);
}

/** 冲突诊断：指出是哪几组固定条件相争 */
export function diagnoseConflicts(
  original: SafePlan,
  constraints: SafetyConstraints,
  permissions: AdjustPermissions,
  report: SafetyReport,
): ConflictGroup[] {
  const groups: ConflictGroup[] = [];
  const pinned = constraints.anchors.filter((a) => a.pinned);

  // 1) 锚点自相矛盾
  const byTime = new Map<number, typeof pinned>();
  for (const anchor of pinned) {
    const key = Math.round(anchor.time * 100) / 100;
    const list = byTime.get(key) ?? [];
    list.push(anchor);
    byTime.set(key, list);
  }
  for (const [time, list] of byTime) {
    const cameras = new Set(list.map((a) => a.camera));
    if (cameras.size > 1) {
      groups.push({
        id: "conflict-anchor-self",
        title: "节目锚点在同一时刻要求不同机位",
        conditions: list.map((a): ConflictCondition => ({
          role: "anchor",
          label: `锚点「${a.label}」`,
          value: `${fmtTime(a.time)} → ${cameraName(a.camera)}`,
        })),
        explanation: `t=${fmtTime(time)} 的多个固定锚点要求同时切到不同机位，任何节目都无法同时到位。`,
        relaxations: ["删除或改期其中一个锚点", "把同一时刻的锚点合并为一个机位要求"],
      });
    }
  }

  // 2) 许可范围为空
  if (!permissions.localLights && !permissions.subtitleTiming && !permissions.transitions) {
    groups.push({
      id: "conflict-no-permission",
      title: "三项调整许可全部关闭，没有可执行的修改手段",
      conditions: [
        { role: "permission", label: "局部灯亮调整", value: "未许可" },
        { role: "permission", label: "字幕显隐/时长调整", value: "未许可" },
        { role: "permission", label: "切换过渡调整", value: "未许可" },
        { role: "flicker-standard", label: "频闪帧间限值", value: `${constraints.flickerStepLimit}` },
      ],
      explanation: "原节目检测存在超标亮度跳变，但许可范围不允许改动灯、字幕或过渡，只能保留原案，必然不合格。",
      relaxations: ["至少开放「切换过渡」（快切频闪的主要修复手段）", "或开放字幕重排 / 局部灯调整后重新求解"],
    });
  }

  // 3) 频闪 × 锚点快切 × 过渡许可
  const cameraFlicker = report.violations.filter((v) => v.kind === "flicker" && v.cause === "camera-cut");
  const originalReport = analyze(original, constraints);
  const burstCuts = [...original.cuts]
    .sort((a, b) => a.time - b.time)
    .filter((cut) => cut.transition === 0);
  let minGap = Infinity;
  for (let i = 1; i < burstCuts.length; i++) minGap = Math.min(minGap, burstCuts[i].time - burstCuts[i - 1].time);

  if (cameraFlicker.length > 0) {
    if (!permissions.transitions) {
      const conditions: ConflictCondition[] = [
        {
          role: "anchor",
          label: `固定节目锚点 ${pinned.length} 个（必须切到位）`,
          value: pinned.map((a) => `${fmtTime(a.time)} ${cameraName(a.camera)}`).join("；"),
        },
        {
          role: "anchor",
          label: "锚点所承载的交替快切序列",
          value: `硬切 ${burstCuts.length} 个切位，最短间隔 ${Number.isFinite(minGap) ? minGap.toFixed(2) : "—"}s`,
        },
        { role: "flicker-standard", label: "频闪帧间亮度限值", value: `ΔY ≤ ${constraints.flickerStepLimit}（实测原案最大 ${originalReport.metrics.maxStep}）` },
        { role: "permission", label: "切换过渡许可", value: "关闭（只允许硬切）" },
      ];
      groups.push({
        id: "conflict-anchor-flicker-no-transition",
        title: "固定锚点快切 × 严格频闪限值 × 禁止叠化 三者相争",
        conditions,
        explanation:
          "两个单看安全的机位在硬切瞬间把整幅亮度差压缩进一帧，原案最大帧间跳变 " +
          `${originalReport.metrics.maxStep} 远超限值 ${constraints.flickerStepLimit}。` +
          "字幕显隐与局部灯只改变边缘或局部亮度，无法消除机位切换造成的全幅跳变；而锚点又要求这些切位时刻精确到位。",
        relaxations: [
          "开放「切换过渡」：对快切加入 0.20–0.45s 交叉叠化，叠化在锚点时刻完成，锚点仍精确切到位",
          `若坚持硬切，需把频闪限值放宽到约 ${Math.ceil(originalReport.metrics.maxStep) + 2} 以上`,
          "取消/合并部分非锚点快切，增大切位间隔",
        ],
      });
    } else {
      // 已许可过渡但限值极端：核算叠化物理下限
      const renderer = new CompositeRenderer(320, 180);
      let bestPredicted = 0;
      for (const cut of sortedCutsSafe(original)) {
        const before = renderer.renderScene(original, Math.max(0, cut.time - 0.03));
        const after = renderer.renderScene(original, Math.min(original.duration, cut.time + 0.03));
        const swing = Math.abs(meanLuma(after.data, renderer.width, renderer.height) - meanLuma(before.data, renderer.width, renderer.height));
        const cap = transitionCap(original, cut);
        const frames = Math.max(1, Math.round(cap * constraints.sampleFps));
        bestPredicted = Math.max(bestPredicted, (swing / frames) * 1.15 + 1.5);
      }
      if (bestPredicted > constraints.flickerStepLimit) {
        groups.push({
          id: "conflict-flicker-too-strict",
          title: "频闪限值低于叠化所能达到的物理下限",
          conditions: [
            { role: "flicker-standard", label: "频闪帧间亮度限值", value: `ΔY ≤ ${constraints.flickerStepLimit}` },
            { role: "permission", label: "过渡时长上限（受快切间隔约束）", value: `${TRANSITION_CANDIDATES.at(-1)}s，最短切间隔 ${Number.isFinite(minGap) ? minGap.toFixed(2) : "—"}s` },
            { role: "flicker-standard", label: "最大叠化后预测跳变", value: `≈ ${bestPredicted.toFixed(1)}` },
          ],
          explanation: "即使把每个切位都拉到允许的最长叠化，亮度摊薄后的帧间跳变仍高于设定限值。",
          relaxations: [`把频闪限值放宽到 ≥ ${Math.ceil(bestPredicted) + 1}`, "增大快切间隔或减少交替切位", "降低机位间亮度摆幅（局部灯/机位调整）"],
        });
      }
    }
  }

  // 4) 主角亮度下限相争
  const leadViolation = report.violations.find((v) => v.kind === "lead-dark");
  if (leadViolation) {
    if (!permissions.localLights) {
      groups.push({
        id: "conflict-lead-no-light",
        title: "主角亮度不足，但未许可局部灯调整",
        conditions: [
          { role: "luma-floor", label: "主角最低可辨亮度", value: `≥ ${constraints.minLeadLuma}（实测最低 ${report.metrics.minLeadY}）` },
          { role: "permission", label: "局部灯亮调整", value: "未许可" },
        ],
        explanation: "检测到主角区域在个别时刻低于可辨下限，而许可范围不允许调整追光/补光。",
        relaxations: ["开放「局部灯亮」（主唱追光最高 ×1.30）", "或下调主角最低可辨亮度要求"],
      });
    } else {
      const probe = clonePlan(original);
      probe.lights = { leadSpot: LIGHT_RANGES.leadSpot.max, fill: LIGHT_RANGES.fill.max, beams: LIGHT_RANGES.beams.max };
      const probeReport = analyze(probe, constraints);
      if (probeReport.metrics.minLeadY < constraints.minLeadLuma - 1e-9) {
        groups.push({
          id: "conflict-lead-floor-unreachable",
          title: "主角最低可辨亮度超出局部灯可调上限",
          conditions: [
            { role: "luma-floor", label: "主角最低可辨亮度（固定条件）", value: `≥ ${constraints.minLeadLuma}` },
            {
              role: "permission",
              label: "许可的局部灯范围",
              value: `追光 ×${LIGHT_RANGES.leadSpot.max} / 补光 ×${LIGHT_RANGES.fill.max}（禁止整幅压亮压暗）`,
            },
            { role: "luma-floor", label: "局部灯拉满后实测主角最低亮度", value: `${probeReport.metrics.minLeadY}` },
          ],
          explanation:
            "主角在暗场机位中的区域亮度受构图、服装与场景色调限制；局部灯调到许可上限后仍达不到固定下限。" +
            "用强压整幅亮度的方式会让人物更不可辨，按规则判不合格，因此不存在可播修改稿。",
          relaxations: [
            `把主角最低可辨亮度下调到 ≤ ${Math.floor(probeReport.metrics.minLeadY)}`,
            "扩大局部灯倍率许可上限",
            "把该时刻的锚点机位改为主唱特写，保证主角占画面足够面积",
          ],
        });
      }
    }
  }

  // 5) 字幕最短时长相争
  const shortSubs = report.violations.filter((v) => v.kind === "subtitle-short");
  if (shortSubs.length > 0 && !permissions.subtitleTiming) {
    groups.push({
      id: "conflict-subtitle-no-timing",
      title: "字幕最短显示时间与原始闪出节奏相争，且未许可字幕调整",
      conditions: [
        { role: "subtitle-min", label: "字幕最短显示时间（固定条件）", value: `≥ ${constraints.minSubtitleSeconds.toFixed(1)}s` },
        {
          role: "subtitle-min",
          label: "原案最短字幕",
          value: `${report.metrics.minSubtitleDuration.toFixed(2)}s（快切中闪出）`,
        },
        { role: "permission", label: "字幕显隐重排", value: "未许可" },
      ],
      explanation: "三条字幕在快切段中仅显示 0.32–0.35s，不满足最短显示要求；不允许改动显隐时间就无法合规。",
      relaxations: ["开放「字幕显隐」，把闪字延长到最短时长并避开切点", "或下调字幕最短显示时间"],
    });
  }

  // 6) 兜底：仍有未归类违规
  if (groups.length === 0 && report.violations.length > 0) {
    groups.push({
      id: "conflict-generic",
      title: "固定条件在当前许可范围内找不到可行稿",
      conditions: report.violations.slice(0, 6).map((v): ConflictCondition => ({
        role: v.kind === "anchor-miss" ? "anchor" : v.kind === "lead-dark" ? "luma-floor" : v.kind === "subtitle-short" ? "subtitle-min" : "flicker-standard",
        label: v.message,
        value: `实测 ${v.metric.toFixed(1)} / 限值 ${v.limit}`,
      })),
      explanation: "检测仍存在违规，且自动修复未能在许可范围内全部消除。",
      relaxations: ["放宽对应固定条件", "开放全部三项调整许可后重新生成"],
    });
  }

  return groups;
}

/** 求解入口：在许可范围内搜索可播修改稿；无解时返回相争条件组 */
export function solveRevision(
  original: SafePlan,
  constraints: SafetyConstraints,
  permissions: AdjustPermissions,
  originalReport?: SafetyReport,
): SolveResult {
  const baseReport = originalReport ?? analyze(original, constraints);
  const plan = clonePlan(original);
  plan.id = `${original.id}-revision`;
  const changes: ChangeRecord[] = [];

  enforceAnchors(plan, constraints, changes);

  if (permissions.subtitleTiming) {
    repairSubtitles(plan, constraints, changes);
  }

  if (permissions.transitions) {
    chooseTransitions(plan, constraints, changes);
  }

  let report = analyze(plan, constraints);

  // 定向升级残留频闪
  if (permissions.transitions || permissions.subtitleTiming) {
    report = escalate(plan, constraints, report, permissions);
  }

  // 主角亮度守护（仅局部灯）
  if (permissions.localLights) {
    report = repairLeadLight(plan, constraints, report, changes);
  }

  // 局部灯变化后可能改变切位摆幅，再做一次定向平滑并最终复核
  if (permissions.transitions || permissions.subtitleTiming) {
    report = escalate(plan, constraints, report, permissions);
  }
  report = analyze(plan, constraints);

  if (report.passed) {
    const canonical = JSON.stringify({ plan, constraints, permissions, metrics: report.metrics });
    const revisionFingerprint = fingerprint(canonical);
    plan.id = `${original.id}-rev-${revisionFingerprint.slice(0, 6)}`;
    const revision: Revision = {
      plan,
      changes,
      report,
      originalReport: baseReport,
      constraints: structuredClone(constraints),
      permissions: { ...permissions },
      fingerprint: revisionFingerprint,
    };
    return { status: "feasible", revision };
  }

  const conflicts = diagnoseConflicts(original, constraints, permissions, report);
  return { status: "infeasible", conflicts, report };
}
