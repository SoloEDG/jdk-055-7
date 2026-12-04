import { useEffect, useRef, useState } from "react";
import {
  ArrowLeft,
  ShieldCheck,
  ScanSearch,
  Wand2,
  CheckCheck,
  Download,
  Loader2,
  FileCheck2,
  AlertOctagon,
  ChevronRight,
  Sparkles,
} from "lucide-react";
import type {
  AdjustPermissions,
  ApprovedRevision,
  ConflictGroup,
  Revision,
  SafetyConstraints,
  SafetyReport,
} from "../model/types";
import { CASE_PRESETS } from "../model/cases";
import { analyzePlan } from "../lib/analyzer";
import { solveRevision, toStandard } from "../lib/planner";
import { toApproved, downloadApprovedProgram, saveApprovedToStorage } from "../lib/exportApproved";
import { usePlanTransport } from "./usePlanTransport";
import { ConstraintPanel } from "./ConstraintPanel";
import { ReportPanel } from "./ReportPanel";
import { ConflictPanel } from "./ConflictPanel";
import { CompareStage } from "./CompareStage";
import { LumaChart } from "./LumaChart";

type BusyKind = "detect" | "solve" | null;

const paintFrame = () => new Promise<void>((resolve) => setTimeout(resolve, 50));

export function SafetyWorkspace({
  approved,
  onApprove,
  onBack,
}: {
  approved: ApprovedRevision | null;
  onApprove: (approved: ApprovedRevision) => void;
  onBack: () => void;
}) {
  const [presetId, setPresetId] = useState(CASE_PRESETS[0].id);
  const preset = CASE_PRESETS.find((item) => item.id === presetId) ?? CASE_PRESETS[0];

  const [constraints, setConstraints] = useState<SafetyConstraints>(() => structuredClone(preset.constraints));
  const [permissions, setPermissions] = useState<AdjustPermissions>(() => ({ ...preset.permissions }));
  const [originalReport, setOriginalReport] = useState<SafetyReport | null>(null);
  const [revision, setRevision] = useState<Revision | null>(null);
  const [conflicts, setConflicts] = useState<ConflictGroup[]>([]);
  const [solveState, setSolveState] = useState<"idle" | "running" | "feasible" | "infeasible">("idle");
  const [busy, setBusy] = useState<BusyKind>(null);
  const [stale, setStale] = useState(false);
  const runToken = useRef(0);

  const transport = usePlanTransport(preset.plan.duration);

  const switchPreset = (id: string) => {
    if (id !== presetId) setPresetId(id);
  };

  const runDetection = async (plan = preset.plan, standard = constraints) => {
    const token = ++runToken.current;
    setBusy("detect");
    await paintFrame();
    const report = analyzePlan(plan, toStandard(standard));
    if (token !== runToken.current) return null;
    setOriginalReport(report);
    setBusy(null);
    return report;
  };

  const runSolveWith = async (standard: SafetyConstraints, perms: AdjustPermissions) => {
    const token = ++runToken.current;
    setBusy("solve");
    setSolveState("running");
    await paintFrame();
    const base = analyzePlan(preset.plan, toStandard(standard));
    if (token !== runToken.current) return;
    setOriginalReport(base);
    const result = solveRevision(preset.plan, standard, perms, base);
    if (token !== runToken.current) return;
    if (result.status === "feasible") {
      setRevision(result.revision);
      setConflicts([]);
      setSolveState("feasible");
    } else {
      setRevision(null);
      setConflicts(result.conflicts);
      setSolveState("infeasible");
    }
    setBusy(null);
  };

  // 载入案例：重置会话并自动检测；相争工况自动求解以展示冲突诊断
  useEffect(() => {
    const current = preset;
    setConstraints(structuredClone(current.constraints));
    setPermissions({ ...current.permissions });
    setOriginalReport(null);
    setRevision(null);
    setConflicts([]);
    setSolveState("idle");
    setStale(false);
    transport.reset();
    let cancelled = false;
    (async () => {
      const token = ++runToken.current;
      setBusy("detect");
      await paintFrame();
      const report = analyzePlan(current.plan, toStandard(current.constraints));
      if (cancelled || token !== runToken.current) return;
      setOriginalReport(report);
      setBusy(null);
      if (current.autoSolve) {
        await runSolveWith(current.constraints, current.permissions);
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [presetId]);

  const handleConstraintsChange = (next: SafetyConstraints) => {
    setConstraints(next);
    setStale(true);
    setRevision(null);
    setConflicts([]);
    setSolveState("idle");
  };

  const handlePermissionsChange = (next: AdjustPermissions) => {
    setPermissions(next);
    setStale(true);
    setRevision(null);
    setConflicts([]);
    setSolveState("idle");
  };

  const handleAddAnchor = (time: number, camera: SafetyConstraints["anchors"][number]["camera"]) => {
    const id = `custom-anchor-${Date.now()}`;
    handleConstraintsChange({
      ...constraints,
      anchors: [
        ...constraints.anchors,
        { id, time, camera, label: `自定义锚点 @${time.toFixed(1)}s`, pinned: true },
      ],
    });
  };

  const handleApprove = () => {
    if (!revision || solveState !== "feasible" || stale) return;
    const approvedRevision = toApproved(revision);
    saveApprovedToStorage(approvedRevision);
    onApprove(approvedRevision);
  };

  const handleRelaxConflict = () => {
    const nextPerms: AdjustPermissions = {
      localLights: true,
      subtitleTiming: true,
      transitions: true,
    };
    let nextConstraints = constraints;
    if (conflicts.some((group) => group.id === "conflict-lead-floor-unreachable")) {
      nextConstraints = { ...constraints, minLeadLuma: Math.max(30, constraints.minLeadLuma - 45) };
      setConstraints(nextConstraints);
      setStale(false);
    }
    setPermissions(nextPerms);
    setStale(false);
    void runSolveWith(nextConstraints, nextPerms);
  };

  const isCurrentRevisionApproved = Boolean(revision && approved && approved.fingerprint === revision.fingerprint);

  return (
    <div className="safety-app">
      <header className="safety-header">
        <div className="safety-header-left">
          <button className="back-button" onClick={onBack}>
            <ArrowLeft size={16} /> 返回导播台
          </button>
          <div>
            <span className="eyebrow">BROADCAST SAFETY WORKSPACE</span>
            <h1>
              播出安全工作区 <span>频闪 · 锚点 · 主角可辨 · 字幕时长</span>
            </h1>
          </div>
        </div>
        <div className="safety-header-right">
          {approved && (
            <button className="approved-chip" onClick={onBack}>
              <FileCheck2 size={15} />
              已采用 {approved.detectionId}
              <ChevronRight size={14} />
            </button>
          )}
          <span className={`safety-status status-${busy ? "busy" : solveState}`}>
            {busy === "detect" && <><Loader2 size={14} className="spin" /> 逐帧检测中…</>}
            {busy === "solve" && <><Loader2 size={14} className="spin" /> 求解可播修改稿…</>}
            {!busy && solveState === "feasible" && <><ShieldCheck size={14} /> 修改稿检测通过</>}
            {!busy && solveState === "infeasible" && <><AlertOctagon size={14} /> 存在固定条件冲突</>}
            {!busy && (solveState === "idle" || solveState === "running") && (
              <><ScanSearch size={14} /> {originalReport ? "原节目检测完成" : "准备检测"}</>
            )}
          </span>
        </div>
      </header>

      <div className="case-tabs" role="tablist" aria-label="安全案例">
        {CASE_PRESETS.map((item) => (
          <button
            key={item.id}
            role="tab"
            aria-selected={presetId === item.id}
            className={presetId === item.id ? "case-tab active" : "case-tab"}
            onClick={() => switchPreset(item.id)}
          >
            <strong>{item.name}</strong>
            <small>{item.scenario}</small>
          </button>
        ))}
      </div>

      <div className="safety-layout">
        <div className="safety-main">
          <CompareStage
            originalPlan={preset.plan}
            revisedPlan={revision?.plan ?? preset.plan}
            hasRevision={Boolean(revision)}
            originalReport={originalReport}
            revisedReport={revision?.report ?? null}
            time={transport.time}
            playing={transport.playing}
            duration={preset.plan.duration}
            seek={transport.seek}
            toggle={transport.toggle}
            reset={transport.reset}
          />

          <section className="safety-card chart-card">
            <h2>
              <span><Sparkles size={15} /> 亮度变化同步比较</span>
              <span>25fps 逐帧全幅均值 · 点击/拖动曲线定位</span>
            </h2>
            <LumaChart
              original={originalReport ?? EMPTY_REPORT}
              revised={revision?.report ?? null}
              time={transport.time}
              duration={preset.plan.duration}
              onSeek={transport.seek}
            />
          </section>

          {revision && (
            <section className="safety-card revision-card">
              <h2>
                <span><Wand2 size={15} /> 可播修改稿 · 调整明细</span>
                <span className="success">同一份画面已通过全部检测</span>
              </h2>
              <RevisionChecklist revision={revision} />
              <ul className="change-list">
                {revision.changes.map((change) => (
                  <li key={change.id}>
                    <span className={`change-tag change-tag-${change.category}`}>
                      {categoryLabel(change.category)}
                    </span>
                    <div className="change-body">
                      <strong>{change.target}</strong>
                      <p className="change-before">{change.before}</p>
                      <p className="change-after">→ {change.after}</p>
                      <em>{change.reason}</em>
                    </div>
                  </li>
                ))}
              </ul>
              <div className="approve-bar">
                {isCurrentRevisionApproved ? (
                  <>
                    <span className="success approve-done">
                      <CheckCheck size={18} /> 已确认采用 {approved?.detectionId}：导播台回看与下载均使用这份检测画面
                    </span>
                    <button className="primary" onClick={() => downloadApprovedProgram(approved!)}>
                      <Download size={15} /> 下载检测稿
                    </button>
                    <button onClick={onBack}>前往导播台回看</button>
                  </>
                ) : (
                  <>
                    <p>确认后，导播台的 PGM/回看与「下载节目记录」将全部切换为这份通过检测的修改稿。</p>
                    <button className="primary approve-button" onClick={handleApprove} disabled={stale}>
                      <CheckCheck size={16} /> 确认采用修改稿
                    </button>
                  </>
                )}
              </div>
              {stale && <p className="warning stale-hint">固定条件或许可刚被修改，请重新生成修改稿后再确认。</p>}
            </section>
          )}

          {solveState === "infeasible" && (
            <ConflictPanel conflicts={conflicts} onRelax={handleRelaxConflict} />
          )}

          {approved && !revision && (
            <section className="safety-card adopted-card">
              <h2>
                <span><FileCheck2 size={15} /> 导播台已采用检测稿</span>
                <span className="mono">{approved.detectionId}</span>
              </h2>
              <p>
                当前导播台的节目监看、节目回看与下载记录都采用 {approved.detectionId} 这份经过逐帧检测的画面
                （指纹 {approved.fingerprint.slice(0, 10)}）。切换案例或重新求解不会自动覆盖已确认稿。
              </p>
              <div className="actions">
                <button className="primary" onClick={onBack}>返回导播台核对完整节目</button>
                <button onClick={() => downloadApprovedProgram(approved)}>
                  <Download size={14} /> 下载同一份检测稿
                </button>
              </div>
            </section>
          )}
        </div>

        <div className="safety-side">
          <ConstraintPanel
            constraints={constraints}
            permissions={permissions}
            currentTime={transport.time}
            onConstraintsChange={handleConstraintsChange}
            onPermissionsChange={handlePermissionsChange}
            onAddAnchor={handleAddAnchor}
          />

          <section className="safety-card action-card">
            <button className="full" onClick={() => void runDetection()} disabled={busy !== null}>
              {busy === "detect" ? <Loader2 size={15} className="spin" /> : <ScanSearch size={15} />}
              ① 检测原节目最终画面
            </button>
            <button
              className="full primary solve-button"
              onClick={() => void runSolveWith(constraints, permissions)}
              disabled={busy !== null}
            >
              {busy === "solve" ? <Loader2 size={15} className="spin" /> : <Wand2 size={15} />}
              ② 在许可范围内生成可播修改稿
            </button>
            {revision && (
              <button
                className="full approve-action"
                onClick={handleApprove}
                disabled={stale || isCurrentRevisionApproved}
              >
                <CheckCheck size={15} />
                {isCurrentRevisionApproved ? "③ 已确认采用" : "③ 确认采用修改稿"}
              </button>
            )}
            <p className="action-hint">
              求解只使用局部灯亮、字幕显隐、切换过渡三类许可手段；不会强压整幅亮度。若固定条件相争，会列出冲突条件组。
            </p>
          </section>

          <ReportPanel report={revision?.report ?? originalReport} title={revision ? "修改稿检测报告" : "原节目检测报告"} />
        </div>
      </div>
    </div>
  );
}

const EMPTY_REPORT: SafetyReport = {
  planId: "empty",
  samples: [],
  violations: [],
  events: [],
  metrics: {
    maxStep: 0,
    p95Step: 0,
    flickerCount: 0,
    burstCount: 0,
    minLeadY: 0,
    minSubtitleDuration: 0,
    anchorTotal: 0,
    anchorMet: 0,
    meanY: 0,
    maxY: 0,
  },
  attribution: { camera: 0, subtitle: 0, lighting: 0 },
  passed: false,
  standard: { flickerStepLimit: 12, minLeadLuma: 58, minSubtitleSeconds: 1.2 },
};

function RevisionChecklist({ revision }: { revision: Revision }) {
  const { report } = revision;
  const checks = [
    {
      ok: report.metrics.flickerCount === 0 && report.metrics.maxStep <= report.standard.flickerStepLimit,
      text: `频闪：最大帧间跳变 ${report.metrics.maxStep} ≤ ${report.standard.flickerStepLimit}，超限帧 0`,
    },
    {
      ok: report.metrics.minLeadY >= report.standard.minLeadLuma,
      text: `主角可辨：最低区域亮度 ${report.metrics.minLeadY} ≥ ${report.standard.minLeadLuma}`,
    },
    {
      ok: report.metrics.minSubtitleDuration >= report.standard.minSubtitleSeconds,
      text: `字幕时长：最短 ${report.metrics.minSubtitleDuration.toFixed(2)}s ≥ ${report.standard.minSubtitleSeconds.toFixed(1)}s`,
    },
    {
      ok: report.metrics.anchorMet === report.metrics.anchorTotal,
      text: `节目锚点：${report.metrics.anchorMet}/${report.metrics.anchorTotal} 全部在规定时刻切到位`,
    },
  ];
  return (
    <ul className="revision-checklist">
      {checks.map((check) => (
        <li key={check.text} className={check.ok ? "check-ok" : "check-bad"}>
          {check.ok ? <CheckCheck size={15} /> : <AlertOctagon size={15} />}
          {check.text}
        </li>
      ))}
    </ul>
  );
}

function categoryLabel(category: string) {
  return { light: "局部灯", subtitle: "字幕显隐", transition: "切换过渡", anchor: "节目锚点" }[category] ?? category;
}
