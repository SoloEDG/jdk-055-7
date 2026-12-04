import { useCallback, useEffect, useRef, useState } from "react";
import { clamp } from "../lib/luma";

/** 安全稿/同步比较共用的节目时钟（25fps 节目时间，40ms 刷新） */
export function usePlanTransport(duration: number) {
  const [time, setTime] = useState(0);
  const [playing, setPlaying] = useState(false);
  const timeRef = useRef(0);

  useEffect(() => {
    if (!playing) return;
    const timer = setInterval(() => {
      const next = Math.min(duration, timeRef.current + 0.04);
      timeRef.current = next;
      setTime(next);
      if (next >= duration) setPlaying(false);
    }, 40);
    return () => clearInterval(timer);
  }, [playing, duration]);

  const seek = useCallback(
    (value: number) => {
      const next = clamp(value, 0, duration);
      timeRef.current = next;
      setTime(next);
    },
    [duration],
  );

  const toggle = useCallback(() => {
    setPlaying((playingNow) => {
      if (!playingNow && timeRef.current >= duration - 0.001) {
        timeRef.current = 0;
        setTime(0);
      }
      return !playingNow;
    });
  }, [duration]);

  const reset = useCallback(() => {
    timeRef.current = 0;
    setTime(0);
    setPlaying(false);
  }, []);

  return { time, playing, seek, toggle, reset };
}
