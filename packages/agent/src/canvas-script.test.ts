import { describe, expect, it } from "vitest";
import {
  applySingleShotPatch,
  parseLegacyCanvasScript,
  rebalanceUnlockedShotDurations,
  validateCanvasScript,
} from "./canvas-script.js";

describe("P4 structured canvas script validation and harness", () => {
  it("locates field-level errors for invalid duration (3+5+6), missing motion, and prohibited claims (T05)", () => {
    const result = validateCanvasScript(
      {
        summary: "地铁通勤耳机广告",
        shots: [
          { shotId: "s1", visual: "地铁车厢", motion: "缓慢推镜", dialogue: "早高峰太吵", seconds: 3 },
          { shotId: "s2", visual: "白色耳机特写", motion: "   ", dialogue: "", seconds: 5 },
          { shotId: "s3", visual: "听播客", motion: "缓慢拉远", dialogue: "全网第一好耳机", seconds: 6 },
        ],
      },
      { targetDurationSec: 15, prohibitedClaims: ["全网第一"] },
    );

    expect(result.valid).toBe(false);
    expect(result.issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: "SHOT_DURATION_OUT_OF_RANGE", shotId: "s1", field: "seconds", expected: "4..15", actual: "3" }),
        expect.objectContaining({ code: "MISSING_MOTION", shotId: "s2", field: "motion" }),
        expect.objectContaining({ code: "TOTAL_DURATION_MISMATCH", field: "duration", expected: "15", actual: "14" }),
        expect.objectContaining({ code: "PROHIBITED_CLAIM", shotId: "s3", field: "dialogue", hardBlock: true }),
      ]),
    );
    // Empty dialogue on s2 is valid (台词可为空)
    expect(result.issues.some((i) => i.shotId === "s2" && i.field === "dialogue")).toBe(false);
  });

  it("rebalances unlocked shot durations within 4..15s and reports impossible targets for manual adjustment", () => {
    const fixed = rebalanceUnlockedShotDurations(
      [
        { shotId: "s1", seconds: 3, locked: false },
        { shotId: "s2", seconds: 5, locked: true },
        { shotId: "s3", seconds: 6, locked: false },
      ],
      15,
    );
    expect(fixed.ok).toBe(true);
    if (fixed.ok) {
      expect(fixed.shots.find((s) => s.shotId === "s2")?.seconds).toBe(5); // locked untouched
      expect(fixed.shots.every((s) => s.seconds >= 4 && s.seconds <= 15)).toBe(true);
      expect(fixed.shots.reduce((sum, s) => sum + s.seconds, 0)).toBe(15);
    }

    const impossible = rebalanceUnlockedShotDurations(
      [
        { shotId: "s1", seconds: 10, locked: true },
        { shotId: "s2", seconds: 10, locked: true },
      ],
      15,
    );
    expect(impossible.ok).toBe(false);
  });

  it("validates single-shot patch target & revision and supports reading legacy 1-15 shot scripts", () => {
    const baseShots = [
      { shotId: "s1", revision: 1, visual: "开场", motion: "推镜", dialogue: "", seconds: 4 },
      { shotId: "s2", revision: 2, visual: "产品", motion: "", dialogue: "触控播放", seconds: 5 },
      { shotId: "s3", revision: 1, visual: "收尾", motion: "拉远", dialogue: "", seconds: 6 },
    ];
    const mismatch = applySingleShotPatch(baseShots, {
      shotId: "s2",
      expectedRevision: 1,
      patch: { motion: "特写缓慢推进" },
    });
    expect(mismatch.ok).toBe(false);

    const applied = applySingleShotPatch(baseShots, {
      shotId: "s2",
      expectedRevision: 2,
      patch: { motion: "特写缓慢推进" },
    });
    expect(applied.ok).toBe(true);
    if (applied.ok) {
      expect(applied.shots[1]?.motion).toBe("特写缓慢推进");
      expect(applied.shots[0]).toEqual(baseShots[0]);
      expect(applied.shots[2]).toEqual(baseShots[2]);
    }

    const legacy = parseLegacyCanvasScript({
      summary: "历史旧剧本",
      shots: Array.from({ length: 10 }, (_, idx) => ({
        visual: `画面 ${idx + 1}`,
        motion: "平稳推进",
        dialogue: "",
        seconds: 2,
      })),
    });
    expect(legacy.shots).toHaveLength(10);
  });
});
