import { Button, Tooltip } from "antd";
import { Film, Pause, Play, RotateCcw, Shield } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";

import type { ProjectDetail } from "../../api/adapters/projectDetail";
import type { EcomModel } from "../../api/hooks/useModels";
import {
  resolveFrameUrl,
  shotLabel,
  totalTvcDuration,
  type ProjectTvcState,
  type TvcVersion,
} from "./tvcStore";
import styles from "./tvcWorkbench.module.css";

interface TvcPreviewPlayerProps {
  detail: ProjectDetail;
  state: ProjectTvcState;
  version: TvcVersion;
  models: readonly EcomModel[];
  activeShotId?: string;
  onActiveShotChange?: (shotId: string) => void;
  onToggleSafeZone?: (next: boolean) => void;
}

export function TvcPreviewPlayer({
  detail,
  state,
  version,
  models,
  activeShotId,
  onActiveShotChange,
  onToggleSafeZone,
}: TvcPreviewPlayerProps) {
  const [playing, setPlaying] = useState(false);
  const [videoFailed, setVideoFailed] = useState(false);
  const video = useRef<HTMLVideoElement>(null);
  const [time, setTime] = useState(0);
  const lastShotIdRef = useRef<string | undefined>(activeShotId);

  const timeline = useMemo(() => {
    let cursor = 0;
    return version.shots.map((shot, index) => {
      const start = cursor;
      const end = cursor + shot.durationSec;
      cursor = end;
      return { shot, index, start, end };
    });
  }, [version.shots]);

  const total = totalTvcDuration(version.shots);
  const currentEntry =
    timeline.find((entry) => time < entry.end) ?? timeline[timeline.length - 1];
  const currentShot = currentEntry?.shot;
  const clip = currentShot?.videoUrl;
  useEffect(() => {
    setVideoFailed(false);
  }, [clip]);
  useEffect(() => {
    const element = video.current;
    if (!element) return;
    if (playing) void element.play().catch(() => setPlaying(false));
    else element.pause();
  }, [playing, clip]);

  useEffect(() => {
    const element = video.current;
    if (!element || !currentEntry) return;
    const position = time - currentEntry.start;
    if (Math.abs(element.currentTime - position) > 0.25) element.currentTime = position;
  }, [time, currentEntry, clip]);

  const localProgress = currentEntry
    ? Math.max(0, Math.min(1, (time - currentEntry.start) / Math.max(currentEntry.shot.durationSec, 0.1)))
    : 0;

  useEffect(() => {
    if (!activeShotId || playing) return;
    if (lastShotIdRef.current === activeShotId) return;
    lastShotIdRef.current = activeShotId;
    const match = timeline.find((entry) => entry.shot.id === activeShotId);
    if (match && (time < match.start || time >= match.end)) {
      setTime(match.start);
    }
  }, [activeShotId, playing, timeline, time]);

  useEffect(() => {
    if (time > total) {
      setPlaying(false);
      setTime(0);
    }
  }, [total, time]);

  useEffect(() => {
    if (!playing || total <= 0) return;
    const origin = performance.now() - time * 1000;
    const id = window.setInterval(() => {
      const next = (performance.now() - origin) / 1000;
      if (next >= total) {
        setTime(total);
        setPlaying(false);
      } else {
        setTime(next);
      }
    }, 80);
    return () => window.clearInterval(id);
  }, [playing, total]);

  useEffect(() => {
    if (playing && currentShot && currentShot.id !== activeShotId) {
      lastShotIdRef.current = currentShot.id;
      onActiveShotChange?.(currentShot.id);
    }
  }, [playing, currentShot, activeShotId, onActiveShotChange]);

  const seek = (next: number) => {
    setPlaying(false);
    const clamped = Math.max(0, Math.min(next, total));
    setTime(clamped);
    const entry = timeline.find((item) => clamped < item.end) ?? timeline[timeline.length - 1];
    if (entry) {
      lastShotIdRef.current = entry.shot.id;
      onActiveShotChange?.(entry.shot.id);
    }
  };

  const frameUrl = currentShot
    ? resolveFrameUrl(currentShot.frame, detail, state.characters, models)
    : undefined;
  const scale = 1 + localProgress * 0.08;
  const prefix =
    currentShot?.speaker && currentShot.speaker !== "旁白" && currentShot.speaker !== "无"
      ? `${currentShot.speaker}：`
      : "";

  return (
    <div className={styles.colStack} style={{ gap: 10 }}>
      <div className={styles.playerStage}>
        <div className={styles.playerFrame} data-ratio={version.aspectRatio ?? state.brief.aspectRatio}>
          {currentEntry ? (
            <div className={styles.playerHudTop}>
              <span className={styles.hudTag}>
                {shotLabel(currentEntry.index)} · {currentEntry.start}–{currentEntry.end}s
              </span>
              <span className={styles.hudTag}>{currentEntry.shot.videoModel}</span>
            </div>
          ) : null}

          {clip && !videoFailed ? (
            <video
              key={clip}
              ref={video}
              className={styles.playerImg}
              src={clip}
              poster={frameUrl}
              playsInline
              muted
              preload="auto"
              onError={() => setVideoFailed(true)}
            />
          ) : frameUrl ? (
            <img
              className={styles.playerImg}
              src={frameUrl}
              alt={currentEntry ? shotLabel(currentEntry.index) : "镜头画面"}
              style={{ transform: `scale(${scale.toFixed(3)})` }}
            />
          ) : (
            <div className={styles.colStack} style={{ alignItems: "center", color: "var(--text-3)", fontSize: 12 }}>
              <Film size={22} aria-hidden />
              <span>当前镜头未生成画面</span>
            </div>
          )}

          {version.showSafeZone ? (
            <>
              <div className={styles.safeRight} aria-hidden />
              <div className={styles.safeBottom} aria-hidden />
            </>
          ) : null}

          {currentShot?.subtitleOverlay.trim() ? (
            <div className={styles.playerOverlay}>{currentShot.subtitleOverlay}</div>
          ) : null}

          {currentShot?.dialogue.trim() ? (
            <div className={styles.playerSub}>
              {prefix}
              {currentShot.dialogue}
            </div>
          ) : null}
        </div>
      </div>

      <div className={styles.transport}>
        <Button
          size="small"
          type="text"
          aria-label={playing ? "暂停预览" : "播放预览"}
          disabled={total <= 0}
          icon={playing ? <Pause size={15} /> : <Play size={15} />}
          onClick={() => {
            if (time >= total) setTime(0);
            setPlaying((current) => !current);
          }}
        />
        <input
          type="range"
          className={styles.scrubber}
          aria-label="成片播放进度"
          min={0}
          max={Math.max(total, 1)}
          step={0.1}
          value={time}
          onChange={(event) => seek(Number(event.target.value))}
        />
        <span>
          {time.toFixed(1)} / {total}s
        </span>
        <Tooltip title="回到开头">
          <Button
            size="small"
            type="text"
            aria-label="回到开头"
            icon={<RotateCcw size={14} />}
            onClick={() => seek(0)}
          />
        </Tooltip>
        {onToggleSafeZone ? (
          <Tooltip title={version.showSafeZone ? "隐藏平台安全区" : "显示平台安全区"}>
            <Button
              size="small"
              type={version.showSafeZone ? "primary" : "text"}
              ghost={version.showSafeZone}
              aria-label="切换平台安全区"
              icon={<Shield size={14} />}
              onClick={() => onToggleSafeZone(!version.showSafeZone)}
            />
          </Tooltip>
        ) : null}
      </div>
    </div>
  );
}
