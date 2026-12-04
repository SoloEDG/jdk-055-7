import { Play, Pause, RotateCcw, Link2 } from "lucide-react";
import type { SafePlan, SafetyReport } from "../model/types";
import { CompositeCanvas } from "./CompositeCanvas";
import { timecode } from "../../../shared/time";

function sampleAt(report: SafetyReport | null, time: number) {
  if (!report || report.samples.length === 0) return null;
  return report.samples.reduce((best, sample) => (Math.abs(sample.t - time) < Math.abs(best.t - time) ? sample : best));
}

function LiveReadout({ report, time }: { report: SafetyReport | null; time: number }) {
  const sample = sampleAt(report, time);
  if (!sample) return null;
  const over = report ? sample.step > report.standard.flickerStepLimit : false;
  return (
    <div className="live-readout mono">
      <span>Y {sample.y.toFixed(0)}</span>
      <span className={over ? "warning" : "success"}>Δ {sample.step.toFixed(1)}</span>
      <span>主角 {sample.leadY.toFixed(0)}</span>
      {sample.subtitleOn && <span className="readout-sub">字幕</span>}
      {sample.inTransition && <span className="readout-mix">叠化</span>}
    </div>
  );
}

export function CompareStage({
  originalPlan,
  revisedPlan,
  hasRevision,
  originalReport,
  revisedReport,
  time,
  playing,
  duration,
  seek,
  toggle,
  reset,
}: {
  originalPlan: SafePlan;
  revisedPlan: SafePlan;
  hasRevision: boolean;
  originalReport: SafetyReport | null;
  revisedReport: SafetyReport | null;
  time: number;
  playing: boolean;
  duration: number;
  seek: (time: number) => void;
  toggle: () => void;
  reset: () => void;
}) {
  return (
    <div className="compare-stage">
      <div className="compare-grid">
        <section className="monitor compare-monitor compare-original">
          <h2>
            <span>原节目 · 同步比较基准</span>
            <span className="mono">{originalPlan.name}</span>
          </h2>
          <div className="video-frame">
            <CompositeCanvas plan={originalPlan} time={time} label="原节目合成画面" />
            <LiveReadout report={originalReport} time={time} />
            <span className="corner-tag corner-original">ORIGINAL</span>
          </div>
        </section>
        <section className="monitor compare-monitor compare-revised">
          <h2>
            <span>{hasRevision ? "修改稿 · 经检测" : "修改稿 · 等待求解"}</span>
            <span className={revisedReport?.passed ? "success mono" : "mono"}>
              {revisedReport ? (revisedReport.passed ? "PASS" : "FAIL") : "—"}
            </span>
          </h2>
          <div className="video-frame">
            <CompositeCanvas plan={revisedPlan} time={time} label="修改稿合成画面" />
            <LiveReadout report={revisedReport} time={time} />
            <span className={`corner-tag ${hasRevision ? "corner-revised" : "corner-pending"}`}>
              {hasRevision ? "REVISED" : "待生成"}
            </span>
            {!hasRevision && <div className="pending-veil">在右侧设置固定条件与许可，点击「生成可播修改稿」</div>}
          </div>
        </section>
      </div>
      <div className="compare-transport">
        <button onClick={toggle} aria-label={playing ? "暂停同步播放" : "同步播放"}>
          {playing ? <Pause size={15} /> : <Play size={15} />}
          {playing ? "暂停" : "同步播放"}
        </button>
        <button onClick={reset} aria-label="回到开头">
          <RotateCcw size={14} />
        </button>
        <input
          aria-label="同步比较时间轴"
          type="range"
          min={0}
          max={duration}
          step={0.04}
          value={time}
          onChange={(event) => seek(+event.target.value)}
        />
        <span className="mono compare-timecode">
          <Link2 size={13} /> {timecode(time)} / {timecode(duration)}
        </span>
      </div>
    </div>
  );
}
