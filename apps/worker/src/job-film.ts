import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { mkdir, mkdtemp, rename, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { promisify } from "node:util";
import type { FilmInput } from "@ecomgen/contracts";
import { recordFilm, videoPath, type JobRecord } from "@ecomgen/core";
import { JobCancelled, projectIdFor, type WorkerContext } from "./context.js";

const run = promisify(execFile);
const sizes = { "9:16": "1080:1920", "16:9": "1920:1080", "1:1": "1080:1080" };

async function ffmpeg(args: string[], cwd: string, signal: AbortSignal) {
  try {
    const result = await run(process.env.FFMPEG_PATH || "ffmpeg", ["-hide_banner", "-nostdin", ...args],
      { cwd, signal, timeout: 600_000, windowsHide: true, maxBuffer: 2_000_000 });
    return result.stderr;
  } catch (error) {
    if (signal.aborted) throw new JobCancelled();
    if ((error as NodeJS.ErrnoException).code === "ENOENT") throw new Error("Worker 找不到 FFmpeg，请设置 FFMPEG_PATH");
    const detail = (error as { stderr?: string }).stderr?.trim().split("\n").slice(-3).join(" ");
    console.error("FFmpeg 合成失败", detail);
    throw new Error("FFmpeg 合成失败，请检查视频编码、字幕支持与磁盘空间。");
  }
}

function inputArgs(path: string) {
  return ["-protocol_whitelist", "file", "-format_whitelist", "mov,matroska,webm,avi,mpegts", "-threads", "2", "-i", path];
}

function timestamp(ms: number) {
  return new Date(ms).toISOString().slice(11, 23).replace(".", ",");
}

/** 统一每段的帧数和音频样本数。变体允许替换画面并沿用母版声音，缺音轨时填充等长静音。 */
export async function executeFilm(ctx: WorkerContext, job: JobRecord, signal: AbortSignal) {
  const project = projectIdFor(job);
  const input = job.input as FilmInput;
  const target = ctx.storage.absolute(ctx.storage.canvasPath(project, job.id, "video"));
  await mkdir(dirname(target), { recursive: true });
  const temp = await mkdtemp(join(dirname(target), "film-"));
  const file = join(temp, "final.mp4");
  try {
    const args: string[] = [];
    const filters: string[] = [];
    const captions: string[] = [];
    const keys: string[] = [];
    const hasAudio = new Map<string, boolean>();
    let inputs = 0;
    let frames = 0;
    const size = sizes[input.ratio];
    function pathOf(ref: FilmInput["shots"][number]["video"]) {
      const path = videoPath(ctx.repository, ctx.storage, project, ref);
      if (!path) throw new Error("镜头引用已失效");
      return ctx.storage.absolute(path);
    }
    for (const [i, shot] of input.shots.entries()) {
      ctx.throwIfCancelled(job);
      const video = pathOf(shot.video);
      const audio = shot.audio ? pathOf(shot.audio) : video;
      if (!hasAudio.has(audio)) {
        const info = await ffmpeg([...inputArgs(audio), "-t", "0", "-map", "0:v:0", "-f", "null", "-"], temp, signal);
        hasAudio.set(audio, /Stream #0:\d+.*Audio:/.test(info));
      }
      if (shot.requireAudio && !hasAudio.get(audio)) throw Error("所选视频没有音轨，无法替换口播");
      const v = inputs++;
      args.push(...inputArgs(video));
      const length = Math.round(shot.seconds * 30);
      const samples = length * 1600;
      filters.push(`[${v}:v:0]setpts=PTS-STARTPTS,fps=30,scale=${size}:force_original_aspect_ratio=decrease:force_divisible_by=2,pad=${size}:(ow-iw)/2:(oh-ih)/2,setsar=1,format=yuv420p,tpad=stop_mode=clone:stop_duration=${shot.seconds},trim=end_frame=${length},setpts=N/(30*TB)[v${i}]`);
      let audioSource = "anullsrc=r=48000:cl=stereo,";
      if (hasAudio.get(audio)) {
        let a = v;
        if (audio !== video) {
          a = inputs++;
          args.push(...inputArgs(audio));
        }
        audioSource = `[${a}:a:0]aresample=48000,aformat=channel_layouts=stereo,apad,`;
      }
      filters.push(`${audioSource}atrim=end_sample=${samples},asetpts=N/SR/TB[a${i}]`);
      const start = timestamp(Math.round(frames * 1000 / 30));
      keys.push(String(frames / 30));
      frames += length;
      const text = shot.subtitle.replace(/[{}<>\\\r\n]/g, " ").trim();
      if (text) captions.push(`${captions.length + 1}\n${start} --> ${timestamp(Math.round(frames * 1000 / 30))}\n${text}`);
    }
    const streams = input.shots.map((_, i) => `[v${i}][a${i}]`).join("");
    filters.push(`${streams}concat=n=${input.shots.length}:v=1:a=1[video][audio]`);
    if (captions.length) {
      await writeFile(join(temp, "titles.srt"), captions.join("\n\n") + "\n");
      const font = process.platform === "win32" ? "Microsoft YaHei" : "Noto Sans CJK SC";
      filters.push(`[video]subtitles=titles.srt:force_style='Fontname=${font},Fontsize=12,MarginV=28,Outline=1'[captioned]`);
    }
    await ctx.updateJob(job, { progress: 30 });
    await ffmpeg(["-loglevel", "error", ...args, "-filter_complex_threads", "2", "-filter_complex", filters.join(";"),
      "-map", captions.length ? "[captioned]" : "[video]", "-map", "[audio]", "-c:v", "libx264", "-preset", "veryfast",
      "-threads", "4", "-qp", "20", "-bf", "0", "-g", "30", "-sc_threshold", "0", "-force_key_frames", keys.join(","),
      "-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart", file], temp, signal);
    const hash = createHash("sha256");
    for await (const chunk of createReadStream(file)) hash.update(chunk);
    ctx.throwIfCancelled(job);
    // 临时目录与最终成片同卷，只有完整文件可进入可下载状态。
    await rename(file, target);
    recordFilm(ctx.database, job.id, hash.digest("hex"));
  } finally {
    await rm(temp, { recursive: true, force: true, maxRetries: 3 });
  }
}
