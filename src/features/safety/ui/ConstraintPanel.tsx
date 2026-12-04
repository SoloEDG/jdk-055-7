import { Anchor, Lightbulb, Captions, Blend, Plus, ShieldCheck } from "lucide-react";
import type { AdjustPermissions, SafetyConstraints } from "../model/types";
import type { CameraId } from "../../../shared/document";
import { cameras } from "../../cameras/model/cameras";
import { LIGHT_RANGES } from "../lib/composite";

const cameraOptions = cameras.map((camera) => ({ id: camera.id as CameraId, name: camera.name }));

export function ConstraintPanel({
  constraints,
  permissions,
  currentTime,
  onConstraintsChange,
  onPermissionsChange,
  onAddAnchor,
}: {
  constraints: SafetyConstraints;
  permissions: AdjustPermissions;
  currentTime: number;
  onConstraintsChange: (next: SafetyConstraints) => void;
  onPermissionsChange: (next: AdjustPermissions) => void;
  onAddAnchor: (time: number, camera: CameraId) => void;
}) {
  const update = <K extends keyof SafetyConstraints>(key: K, value: SafetyConstraints[K]) =>
    onConstraintsChange({ ...constraints, [key]: value });

  const toggleAnchor = (id: string, pinned: boolean) =>
    update(
      "anchors",
      constraints.anchors.map((anchor) => (anchor.id === id ? { ...anchor, pinned } : anchor)),
    );

  const updateAnchor = (id: string, patch: Partial<SafetyConstraints["anchors"][number]>) =>
    update(
      "anchors",
      constraints.anchors.map((anchor) => (anchor.id === id ? { ...anchor, ...patch } : anchor)),
    );

  return (
    <div className="safety-controls">
      <section className="safety-card">
        <h2>
          <span><Anchor size={15} /> 固定节目锚点</span>
          <span>{constraints.anchors.filter((a) => a.pinned).length} 个必须切到位</span>
        </h2>
        <div className="anchor-list">
          {constraints.anchors.map((anchor) => (
            <div key={anchor.id} className={`anchor-row ${anchor.pinned ? "" : "anchor-off"}`}>
              <label className="check anchor-pin">
                <input
                  type="checkbox"
                  checked={anchor.pinned}
                  aria-label={`固定锚点 ${anchor.label}`}
                  onChange={(event) => toggleAnchor(anchor.id, event.target.checked)}
                />
              </label>
              <input
                className="anchor-time mono"
                type="number"
                min={0}
                max={24}
                step={0.1}
                value={anchor.time}
                aria-label={`锚点时间 ${anchor.label}`}
                onChange={(event) => updateAnchor(anchor.id, { time: Math.max(0, +event.target.value || 0) })}
              />
              <select
                aria-label={`锚点机位 ${anchor.label}`}
                value={anchor.camera}
                onChange={(event) => updateAnchor(anchor.id, { camera: event.target.value as CameraId })}
              >
                {cameraOptions.map((camera) => (
                  <option key={camera.id} value={camera.id}>
                    {camera.name}
                  </option>
                ))}
              </select>
              <span className="anchor-label" title={anchor.label}>{anchor.label}</span>
            </div>
          ))}
        </div>
        <button className="full add-anchor" onClick={() => onAddAnchor(+currentTime.toFixed(1), "close")}>
          <Plus size={14} /> 在当前回放位置 {currentTime.toFixed(1)}s 新增锚点
        </button>
      </section>

      <section className="safety-card">
        <h2>
          <span><ShieldCheck size={15} /> 播出安全标准</span>
          <span>逐帧像素检测</span>
        </h2>
        <label className="slider-field">
          <span>主角最低可辨亮度 <output className="mono">{constraints.minLeadLuma}</output></span>
          <input
            type="range"
            min={30}
            max={200}
            step={1}
            value={constraints.minLeadLuma}
            aria-label="主角最低可辨亮度"
            onChange={(event) => update("minLeadLuma", +event.target.value)}
          />
          <small>主角区域 Rec.601 平均亮度下限；强压整幅导致人物不可辨即判不合格</small>
        </label>
        <label className="slider-field">
          <span>字幕最短显示时间 <output className="mono">{constraints.minSubtitleSeconds.toFixed(1)}s</output></span>
          <input
            type="range"
            min={0.4}
            max={3}
            step={0.1}
            value={constraints.minSubtitleSeconds}
            aria-label="字幕最短显示时间"
            onChange={(event) => update("minSubtitleSeconds", +event.target.value)}
          />
        </label>
        <label className="slider-field">
          <span>频闪帧间跳变限值 <output className="mono">ΔY {constraints.flickerStepLimit}</output></span>
          <input
            type="range"
            min={4}
            max={24}
            step={1}
            value={constraints.flickerStepLimit}
            aria-label="频闪帧间亮度跳变限值"
            onChange={(event) => update("flickerStepLimit", +event.target.value)}
          />
          <small>相邻 25fps 采样帧全幅平均亮度差超过该值即记为频闪事件</small>
        </label>
      </section>

      <section className="safety-card">
        <h2>
          <span><Blend size={15} /> 许可调整范围</span>
          <span>仅限以下手段</span>
        </h2>
        <label className="check permission-check">
          <input
            type="checkbox"
            checked={permissions.localLights}
            onChange={(event) => onPermissionsChange({ ...permissions, localLights: event.target.checked })}
          />
          <span>
            <Lightbulb size={14} /> 调整局部灯亮
            <small>主唱追光 ×{LIGHT_RANGES.leadSpot.min}–{LIGHT_RANGES.leadSpot.max}、侧台补光 ×{LIGHT_RANGES.fill.min}–{LIGHT_RANGES.fill.max}、光束灯 ×{LIGHT_RANGES.beams.min}–{LIGHT_RANGES.beams.max}；禁止整幅压暗</small>
          </span>
        </label>
        <label className="check permission-check">
          <input
            type="checkbox"
            checked={permissions.subtitleTiming}
            onChange={(event) => onPermissionsChange({ ...permissions, subtitleTiming: event.target.checked })}
          />
          <span>
            <Captions size={14} /> 调整字幕显隐
            <small>延长闪出字幕至最短显示时间、移动显隐时刻避开切点，必要时加 0.12–0.30s 淡入淡出</small>
          </span>
        </label>
        <label className="check permission-check">
          <input
            type="checkbox"
            checked={permissions.transitions}
            onChange={(event) => onPermissionsChange({ ...permissions, transitions: event.target.checked })}
          />
          <span>
            <Blend size={14} /> 调整切换过渡
            <small>硬切改为 0.12–0.45s 交叉叠化；叠化在锚点时刻完成，锚点仍精确切到位</small>
          </span>
        </label>
      </section>
    </div>
  );
}
