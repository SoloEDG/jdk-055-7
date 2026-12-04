import { useEffect, useRef } from "react";
import type { SafePlan } from "../model/types";
import { createScratch, renderComposite, type ScratchLayers } from "../lib/composite";

/**
 * 与检测引擎同一条渲染路径的画面组件：
 * 分析、同步比较、确认后的回看/PGM 都渲染这个组件，保证“同一份经过检测的画面”。
 */
export function CompositeCanvas({
  plan,
  time,
  label,
  width = 1280,
  height = 720,
  className,
}: {
  plan: SafePlan;
  time: number;
  label: string;
  width?: number;
  height?: number;
  className?: string;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const scratchRef = useRef<ScratchLayers | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    canvas.width = width;
    canvas.height = height;
    if (!scratchRef.current) scratchRef.current = createScratch(width, height);
    const ctx = canvas.getContext("2d")!;
    renderComposite(ctx, plan, time, width, height, scratchRef.current, true);
  }, [plan, time, width, height]);

  return <canvas ref={canvasRef} className={className} aria-label={label} role="img" />;
}
