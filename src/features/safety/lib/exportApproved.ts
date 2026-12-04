import type { ApprovedRevision, Revision } from "../model/types";
import { fingerprint } from "./luma";

export const APPROVED_STORAGE_KEY = "jdk-055-broadcast-safe-approved-v1";

export function toApproved(revision: Revision): ApprovedRevision {
  const detectionId = `BS-${revision.fingerprint.slice(0, 8).toUpperCase()}`;
  return { ...revision, detectionId, approvedAt: Date.now() };
}

/** 下载记录里只保留检测所需的逐帧序列（压缩为数值数组式对象已足够小） */
export function buildApprovedRecord(approved: ApprovedRevision) {
  return {
    schema: "broadcast-safe-approved-program/v1",
    kind: "approved-detected-program",
    detectionId: approved.detectionId,
    fingerprint: approved.fingerprint,
    approvedAt: new Date(approved.approvedAt).toISOString(),
    show: "冬日音乐会 · 多机位现场",
    fps: approved.plan.fps,
    duration: approved.plan.duration,
    constraints: approved.constraints,
    permissions: approved.permissions,
    program: approved.plan,
    changes: approved.changes,
    detection: {
      passed: approved.report.passed,
      standard: approved.report.standard,
      metrics: approved.report.metrics,
      attribution: approved.report.attribution,
      violations: approved.report.violations,
      events: approved.report.events,
      frameSamples: approved.report.samples,
    },
    originalDetection: {
      planId: approved.originalReport.planId,
      metrics: approved.originalReport.metrics,
      violations: approved.originalReport.violations,
      attribution: approved.originalReport.attribution,
      frameSamples: approved.originalReport.samples,
    },
  };
}

/** 回看、下载、导出全部调用这一个函数序列化同一份已检测画面 */
export function downloadApprovedProgram(approved: ApprovedRevision) {
  const record = buildApprovedRecord(approved);
  const blob = new Blob([JSON.stringify(record, null, 2)], { type: "application/json" });
  const href = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = href;
  link.download = `broadcast-safe-${approved.detectionId}.json`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(href), 1500);
}

export function loadApprovedFromStorage(): ApprovedRevision | null {
  try {
    const raw = localStorage.getItem(APPROVED_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as ApprovedRevision;
    if (!parsed?.plan || !parsed?.report?.passed) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function saveApprovedToStorage(approved: ApprovedRevision) {
  try {
    localStorage.setItem(APPROVED_STORAGE_KEY, JSON.stringify(approved));
  } catch {
    // 存储不可用时不影响本次会话的确认与下载
  }
}

export function clearApprovedStorage() {
  try {
    localStorage.removeItem(APPROVED_STORAGE_KEY);
  } catch {
    // ignore
  }
}

export function recordFingerprint(approved: ApprovedRevision) {
  return fingerprint(JSON.stringify(buildApprovedRecord(approved).program));
}
