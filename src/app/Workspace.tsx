import { useState } from "react";
import { LayoutDashboard, ShieldCheck } from "lucide-react";
import { cameras, CameraBank, CameraCanvas } from "../features/cameras";
import { GraphicsPanel, GraphicOverlay } from "../features/graphics";
import { AudioPanel, useAudioMonitor } from "../features/audio";
import { SwitcherPanel } from "../features/switcher";
import { ReviewPanel } from "../features/review";
import {
  SafetyWorkspace,
  CompositeCanvas,
  ApprovedReviewDock,
  loadApprovedFromStorage,
  cameraAt,
} from "../features/safety";
import type { ApprovedRevision } from "../features/safety";
import { usePlanTransport } from "../features/safety/ui/usePlanTransport";
import { timecode } from "../shared/time";
import { useStudio } from "./useStudio";

export function Workspace() {
  const studio = useStudio();
  const [monitor, setMonitor] = useState(false);
  const [safetyOpen, setSafetyOpen] = useState(false);
  const [approved, setApproved] = useState<ApprovedRevision | null>(() => loadApprovedFromStorage());
  const approvedTransport = usePlanTransport(approved?.plan.duration ?? 24);
  useAudioMonitor(studio.output.mixer, studio.outputTime, monitor && studio.running);
  const previewCamera = cameras.find((camera) => camera.id === studio.preview)!;
  const programCamera = cameras.find((camera) => camera.id === studio.output.camera)!;

  function handleApprove(next: ApprovedRevision) {
    setApproved(next);
    approvedTransport.reset();
  }

  return (
    <div className="studio-app">
      <header>
        <div>
          <span className="eyebrow">ON AIR / STUDIO</span>
          <h1>
            现场导播 <span>冬日音乐会</span>
          </h1>
        </div>
        <div className="header-actions">
          <span className="time-display mono">{timecode(studio.time)}</span>
          <div className="view-nav" role="tablist" aria-label="工作区切换">
            <button
              role="tab"
              aria-selected={!safetyOpen}
              className={!safetyOpen ? "nav-tab active" : "nav-tab"}
              onClick={() => setSafetyOpen(false)}
            >
              <LayoutDashboard size={14} />
              导播工作台
            </button>
            <button
              role="tab"
              aria-selected={safetyOpen}
              className={safetyOpen ? "nav-tab nav-safety active" : "nav-tab nav-safety"}
              onClick={() => setSafetyOpen(true)}
            >
              <ShieldCheck size={15} />
              播出安全工作区
              {approved && <i className="nav-approved-dot" title={`已采用 ${approved.detectionId}`} />}
            </button>
          </div>
        </div>
      </header>

      {safetyOpen ? (
        <SafetyWorkspace approved={approved} onApprove={handleApprove} onBack={() => setSafetyOpen(false)} />
      ) : (
        <main>
          <div className="monitor-grid">
            <section className="monitor preview-monitor">
              <h2>
                <span>PVW · 预监</span>
                {previewCamera.name}
              </h2>
              <div className="video-frame">
                <CameraCanvas camera={previewCamera} time={studio.time} label="预监画面" />
                <GraphicOverlay graphic={studio.graphic} />
              </div>
            </section>
            {approved ? (
              <section className="monitor program-monitor approved-program-monitor">
                <h2>
                  <span>PGM · 安全检测稿 {approved.detectionId}</span>
                  {approved.plan.name}
                </h2>
                <div className="video-frame">
                  <CompositeCanvas
                    plan={approved.plan}
                    time={approvedTransport.time}
                    label="经逐帧检测的已确认节目画面"
                  />
                  <span className="corner-tag corner-revised">SAFE · {approved.detectionId}</span>
                </div>
              </section>
            ) : (
              <section className="monitor program-monitor">
                <h2>
                  <span>{studio.review ? "REVIEW · 回看" : "PGM · 直播"}</span>
                  {programCamera.name}
                </h2>
                <div className="video-frame">
                  <CameraCanvas camera={programCamera} time={studio.outputTime} label="节目画面" />
                  <GraphicOverlay graphic={studio.output.graphic} />
                </div>
              </section>
            )}
          </div>
          <div className="studio-lower">
            <div>
              <CameraBank
                time={studio.time}
                preview={studio.preview}
                program={approved ? cameraAt(approved.plan, approvedTransport.time) : studio.program.camera}
                select={studio.setPreview}
              />
              <SwitcherPanel
                time={studio.time}
                running={studio.running}
                toggle={studio.toggle}
                take={studio.take}
                canTake={!studio.review}
              />
              {approved ? (
                <ApprovedReviewDock
                  approved={approved}
                  time={approvedTransport.time}
                  playing={approvedTransport.playing}
                  seek={approvedTransport.seek}
                  toggle={approvedTransport.toggle}
                  reset={approvedTransport.reset}
                  onOpenSafety={() => setSafetyOpen(true)}
                />
              ) : (
                <ReviewPanel
                  cues={studio.cues}
                  duration={studio.time}
                  time={studio.outputTime}
                  review={studio.review}
                  seek={studio.seek}
                  live={studio.live}
                />
              )}
            </div>
            <aside>
              <GraphicsPanel
                graphic={studio.graphic}
                update={studio.setGraphic}
                onAir={studio.program.graphic.enabled}
                toggle={studio.toggleGraphic}
              />
              <AudioPanel
                mixer={studio.program.mixer}
                update={studio.setMixer}
                time={studio.time}
                monitor={monitor}
                setMonitor={setMonitor}
              />
            </aside>
          </div>
        </main>
      )}
    </div>
  );
}
