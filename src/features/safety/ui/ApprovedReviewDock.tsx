import { Download, ShieldCheck, Play, Pause, RotateCcw } from "lucide-react";
import type { ApprovedRevision } from "../model/types";
import { downloadApprovedProgram } from "../lib/exportApproved";
import { timecode } from "../../../shared/time";

export function ApprovedReviewDock({
  approved,
  time,
  playing,
  seek,
  toggle,
  reset,
  onOpenSafety,
}: {
  approved: ApprovedRevision;
  time: number;
  playing: boolean;
  seek: (time: number) => void;
  toggle: () => void;
  reset: () => void;
  onOpenSafety: () => void;
}) {
  const { report, plan } = approved;
  const anchorChecks = approved.constraints.anchors.filter((anchor) => anchor.pinned);
  return (
    <section className="review-panel approved-dock">
      <h2>
        <span className="approved-title">
          <ShieldCheck size={15} /> 安全稿回看 · 已检测
        </span>
        <span className="mono detection-badge">{approved.detectionId}</span>
      </h2>
      <input
        aria-label="安全稿回看时刻"
        type="range"
        min={0}
        max={plan.duration}
        step={0.04}
        value={time}
        onChange={(event) => seek(+event.target.value)}
      />
      <div className="actions">
        <button onClick={toggle} aria-label={playing ? "暂停安全稿" : "播放安全稿"}>
          {playing ? <Pause size={14} /> : <Play size={14} />}
          {playing ? "暂停" : "播放"}
        </button>
        <button onClick={reset} aria-label="回到开头">
          <RotateCcw size={14} />
          开头
        </button>
        <span className="mono">
          {timecode(time)} / {timecode(plan.duration)}
        </span>
        <button className="primary" onClick={() => downloadApprovedProgram(approved)}>
          <Download size={14} />
          下载经检测节目
        </button>
        <button onClick={onOpenSafety}>打开安全工作区</button>
      </div>
      <ul className="approved-checklist">
        <li className="success">
          <ShieldCheck size={13} />
          频闪最大帧间跳变 {report.metrics.maxStep} ≤ 限值 {report.standard.flickerStepLimit} · 超限 {report.metrics.flickerCount} 帧
        </li>
        <li className={report.metrics.minLeadY >= report.standard.minLeadLuma ? "success" : "warning"}>
          <ShieldCheck size={13} />
          主角最低亮度 {report.metrics.minLeadY} ≥ 可辨下限 {report.standard.minLeadLuma}
        </li>
        <li className="success">
          <ShieldCheck size={13} />
          字幕最短显示 {report.metrics.minSubtitleDuration.toFixed(2)}s ≥ {report.standard.minSubtitleSeconds.toFixed(1)}s
        </li>
        <li className="success">
          <ShieldCheck size={13} />
          节目锚点到位 {report.metrics.anchorMet}/{report.metrics.anchorTotal}（
          {anchorChecks.map((anchor) => `${anchor.time.toFixed(1)}s`).join("、")}）
        </li>
      </ul>
      <ul className="approved-change-list">
        {approved.changes.slice(-8).reverse().map((change) => (
          <li key={change.id}>
            <span className={`change-tag change-tag-${change.category}`}>{categoryLabel(change.category)}</span>
            <span className="change-text">
              <strong>{change.target}</strong>
              <em>{change.after}</em>
            </span>
          </li>
        ))}
      </ul>
      <p className="approved-note">回看画面与下载记录均来自同一份通过逐帧检测的修改稿（指纹 {approved.fingerprint.slice(0, 10)}）。</p>
    </section>
  );
}

function categoryLabel(category: string) {
  return { light: "局部灯", subtitle: "字幕", transition: "过渡", anchor: "锚点" }[category] ?? category;
}
