import { useCallback, useRef } from "react";
import type { SafetyReport } from "../model/types";

const W = 1000;
const H = 170;
const SH = 92;
const PAD_L = 34;
const PAD_R = 10;
const PAD_T = 12;
const PAD_B = 24;
const LUMA_MAX = 255;
const STEP_MAX = 24;

function xAt(t: number, duration: number, width = W) {
  return PAD_L + (t / duration) * (width - PAD_L - PAD_R);
}
function yAtY(y: number) {
  return PAD_T + (1 - Math.min(LUMA_MAX, Math.max(0, y)) / LUMA_MAX) * (H - PAD_T - PAD_B);
}
function yAtStep(step: number) {
  return 8 + (1 - Math.min(STEP_MAX, Math.max(0, step)) / STEP_MAX) * (SH - 16);
}
function linePath(report: SafetyReport, duration: number) {
  return report.samples
    .map((sample, index) => `${index === 0 ? "M" : "L"}${xAt(sample.t, duration).toFixed(1)},${yAtY(sample.y).toFixed(1)}`)
    .join(" ");
}

function useSeek(duration: number, onSeek?: (time: number) => void) {
  const draggingRef = useRef(false);
  const seekFromEvent = useCallback(
    (event: React.PointerEvent<SVGSVGElement>) => {
      const svg = event.currentTarget;
      const rect = svg.getBoundingClientRect();
      const ratio = (event.clientX - rect.left) / rect.width;
      const t = Math.max(0, Math.min(duration, ((ratio * W - PAD_L) / (W - PAD_L - PAD_R)) * duration));
      onSeek?.(t);
    },
    [duration, onSeek],
  );
  return { draggingRef, seekFromEvent };
}

export function LumaChart({
  original,
  revised,
  time,
  duration,
  onSeek,
}: {
  original: SafetyReport;
  revised?: SafetyReport | null;
  time: number;
  duration: number;
  onSeek?: (time: number) => void;
}) {
  const waveform = useSeek(duration, onSeek);
  const steps = useSeek(duration, onSeek);
  const playheadX = xAt(Math.min(time, duration), duration);
  const gridValues = [0, 64, 128, 192, 255];
  const flickerMarks = original.violations.filter((v) => v.kind === "flicker");
  const limit = original.standard.flickerStepLimit;
  const stepLimitY = yAtStep(limit);
  const barWidth = Math.max(1.5, (W - PAD_L - PAD_R) / Math.max(1, original.samples.length) * 0.7);

  const pointerHandlers = (hook: ReturnType<typeof useSeek>) => ({
    onPointerDown: (event: React.PointerEvent<SVGSVGElement>) => {
      hook.draggingRef.current = true;
      event.currentTarget.setPointerCapture?.(event.pointerId);
      hook.seekFromEvent(event);
    },
    onPointerMove: (event: React.PointerEvent<SVGSVGElement>) => {
      if (hook.draggingRef.current) hook.seekFromEvent(event);
    },
    onPointerUp: () => {
      hook.draggingRef.current = false;
    },
    onPointerLeave: () => {
      hook.draggingRef.current = false;
    },
  });

  return (
    <div className="luma-chart">
      <div className="luma-chart-legend">
        <span><i className="legend-line legend-original" />原节目全幅亮度</span>
        {revised && <span><i className="legend-line legend-revised" />修改稿全幅亮度</span>}
        <span><i className="legend-mark" />原案频闪跳变点</span>
        {revised && revised.violations.filter((v) => v.kind === "flicker").length === 0 && (
          <span className="success">修改稿 0 超限</span>
        )}
      </div>
      <svg
        viewBox={`0 0 ${W} ${H}`}
        preserveAspectRatio="none"
        className="luma-svg luma-wave"
        role="img"
        aria-label="亮度时间轴对比图，点击可定位"
        {...pointerHandlers(waveform)}
      >
        {gridValues.map((value) => (
          <g key={value}>
            <line x1={PAD_L} x2={W - PAD_R} y1={yAtY(value)} y2={yAtY(value)} className="luma-grid" />
            <text x={PAD_L - 6} y={yAtY(value) + 3} textAnchor="end" className="luma-axis-text">
              {value}
            </text>
          </g>
        ))}
        {[0, 0.25, 0.5, 0.75, 1].map((ratio) => {
          const t = ratio * duration;
          return (
            <text key={ratio} x={xAt(t, duration)} y={H - 7} textAnchor="middle" className="luma-axis-text">
              {t.toFixed(0)}s
            </text>
          );
        })}
        <path d={linePath(original, duration)} className="luma-path luma-path-original" vectorEffect="non-scaling-stroke" />
        {revised && <path d={linePath(revised, duration)} className="luma-path luma-path-revised" vectorEffect="non-scaling-stroke" />}
        {flickerMarks.map((violation) => (
          <line
            key={violation.id}
            x1={xAt(violation.time, duration)}
            x2={xAt(violation.time, duration)}
            y1={PAD_T + 2}
            y2={H - PAD_B}
            className="luma-flicker-mark"
            vectorEffect="non-scaling-stroke"
          />
        ))}
        <line x1={playheadX} x2={playheadX} y1={PAD_T} y2={H - PAD_B} className="luma-playhead" vectorEffect="non-scaling-stroke" />
      </svg>

      <div className="step-chart-title">
        <span>帧间亮度跳变 ΔY（柱）</span>
        <span className="mono">限值 {limit}</span>
      </div>
      <svg
        viewBox={`0 0 ${W} ${SH}`}
        preserveAspectRatio="none"
        className="luma-svg step-svg"
        role="img"
        aria-label="帧间亮度跳变柱状图，点击可定位"
        {...pointerHandlers(steps)}
      >
        <line x1={PAD_L} x2={W - PAD_R} y1={yAtStep(limit)} y2={yAtStep(limit)} className="step-limit-line" vectorEffect="non-scaling-stroke" />
        <text x={W - PAD_R} y={yAtStep(limit) - 3} textAnchor="end" className="step-limit-text">
          限值 {limit}
        </text>
        {original.samples.map((sample, index) =>
          index === 0 ? null : (
            <rect
              key={`o-${index}`}
              x={xAt(sample.t, duration) - barWidth / 2}
              y={yAtStep(sample.step)}
              width={barWidth}
              height={SH - 8 - yAtStep(sample.step)}
              className={sample.step > limit ? "step-bar step-bar-bad" : "step-bar step-bar-original"}
            />
          ),
        )}
        {revised &&
          revised.samples.map((sample, index) =>
            index === 0 ? null : (
              <rect
                key={`r-${index}`}
                x={xAt(sample.t, duration) - barWidth / 2}
                y={yAtStep(sample.step)}
                width={barWidth}
                height={SH - 8 - yAtStep(sample.step)}
                className={sample.step > revised.standard.flickerStepLimit ? "step-bar step-bar-bad-rev" : "step-bar step-bar-revised"}
                opacity={0.85}
              />
            ),
          )}
        <line x1={playheadX} x2={playheadX} y1={4} y2={SH - 6} className="luma-playhead" vectorEffect="non-scaling-stroke" />
      </svg>
    </div>
  );
}
