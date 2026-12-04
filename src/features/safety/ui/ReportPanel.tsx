import { Activity, AlertTriangle, CheckCircle2, ScanSearch } from "lucide-react";
import type { SafetyReport } from "../model/types";

function Metric({ label, value, unit, tone }: { label: string; value: string | number; unit?: string; tone?: "ok" | "bad" }) {
  return (
    <div className="metric">
      <dt>{label}</dt>
      <dd className={tone === "bad" ? "warning" : tone === "ok" ? "success" : ""}>
        {value}
        {unit ? <small>{unit}</small> : null}
      </dd>
    </div>
  );
}

const causeLabel: Record<string, string> = {
  "camera-cut": "机位切换",
  "subtitle-edge": "字幕显隐",
  lighting: "灯光运动",
  anchor: "节目锚点",
};

export function ReportPanel({ report, title }: { report: SafetyReport | null; title: string }) {
  if (!report) {
    return (
      <section className="safety-card report-panel report-empty">
        <h2>
          <span><ScanSearch size={15} /> {title}</span>
        </h2>
        <p>尚未检测。载入案例后会自动逐帧分析最终画面（人 + 灯光 + 字幕合成）。</p>
      </section>
    );
  }
  const m = report.metrics;
  const flickerBad = m.flickerCount > 0;
  const leadBad = m.minLeadY < report.standard.minLeadLuma;
  const subBad = m.minSubtitleDuration < report.standard.minSubtitleSeconds;
  const anchorBad = m.anchorMet < m.anchorTotal;

  return (
    <section className="safety-card report-panel">
      <h2>
        <span><Activity size={15} /> {title}</span>
        {report.passed ? (
          <span className="report-badge pass"><CheckCircle2 size={13} /> 检测通过</span>
        ) : (
          <span className="report-badge fail"><AlertTriangle size={13} /> {report.violations.length} 项超标</span>
        )}
      </h2>
      <dl className="metric-grid">
        <Metric label="最大帧间跳变" value={m.maxStep} unit={`/ 限 ${report.standard.flickerStepLimit}`} tone={flickerBad ? "bad" : "ok"} />
        <Metric label="超限频闪帧" value={m.flickerCount} unit={`簇 ${m.burstCount}`} tone={flickerBad ? "bad" : "ok"} />
        <Metric label="主角最低亮度" value={m.minLeadY} unit={`/ 下限 ${report.standard.minLeadLuma}`} tone={leadBad ? "bad" : "ok"} />
        <Metric label="最短字幕显示" value={m.minSubtitleDuration} unit={`s / 需 ${report.standard.minSubtitleSeconds}s`} tone={subBad ? "bad" : "ok"} />
        <Metric label="锚点到位" value={`${m.anchorMet}/${m.anchorTotal}`} tone={anchorBad ? "bad" : "ok"} />
        <Metric label="全幅平均亮度" value={m.meanY} unit={`峰 ${m.maxY}`} />
      </dl>

      <div className="attribution">
        <h3>频闪能量归因</h3>
        {([
          ["机位切换", report.attribution.camera, "attr-camera"],
          ["字幕显隐", report.attribution.subtitle, "attr-subtitle"],
          ["灯光/运动", report.attribution.lighting, "attr-light"],
        ] as const).map(([label, value, cls]) => (
          <div className="attr-row" key={label}>
            <span>{label}</span>
            <div className={`attr-bar ${cls}`}>
              <i style={{ width: `${value}%` }} />
            </div>
            <b className="mono">{value}%</b>
          </div>
        ))}
      </div>

      <div className="violation-list">
        <h3>逐帧问题清单</h3>
        {report.violations.length === 0 && <p className="success">全部固定条件与频闪标准均满足。</p>}
        <ul>
          {report.violations.slice(0, 40).map((violation) => (
            <li key={violation.id} className={`violation-item violation-${violation.kind}`}>
              <span className="mono violation-time">{violation.time.toFixed(2)}s</span>
              <div>
                <strong>{violation.message}</strong>
                <em>归因：{causeLabel[violation.cause] ?? violation.cause}</em>
              </div>
            </li>
          ))}
          {report.violations.length > 40 && <li className="violation-more">其余 {report.violations.length - 40} 项见下载检测记录</li>}
        </ul>
      </div>
    </section>
  );
}
