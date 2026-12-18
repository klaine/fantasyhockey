import { ArrayBufferTarget, Muxer } from 'mp4-muxer';
import type { MatchHUDSnapshot } from './GameController';

export interface ReplayExportProgress {
  frame: number;
  totalFrames: number;
  percent: number;
  statusText: string;
}

export interface ReplayExportHooks {
  /** Prepare WebGL renderer at exact export resolution & seek replay to trimStart */
  beginExport: (width: number, height: number, trimStartSec: number) => void;
  /** Advance replay by dt seconds (0 for frame 0) and render WebGL scene, returning canvas & HUD snapshot */
  renderFrame: (dt: number) => { sourceCanvas: HTMLCanvasElement; snapshot: MatchHUDSnapshot };
  /** Restore viewport resolution & normal replay playback */
  endExport: () => void;
}

export interface ReplayExportOptions {
  trimStartSec: number;
  trimEndSec: number;
  speed: number;
  clipTitle: string;
  signal: AbortSignal;
  onProgress: (p: ReplayExportProgress) => void;
}

const EXPORT_WIDTH = 1280;
const EXPORT_HEIGHT = 720;
const EXPORT_FPS = 30;
const EXPORT_BITRATE = 4_000_000; // 4 Mbps

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
): void {
  const rad = Math.min(r, w * 0.5, h * 0.5);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.lineTo(x + w - rad, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rad);
  ctx.lineTo(x + w, y + h - rad);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rad, y + h);
  ctx.lineTo(x + rad, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rad);
  ctx.lineTo(x, y + rad);
  ctx.quadraticCurveTo(x, y, x + rad, y);
  ctx.closePath();
}

/**
 * Draws the 3D WebGL canvas plus a crisp TV broadcast replay overlay onto the 1280x720 2D export canvas.
 */
let cachedVignetteGrad: CanvasGradient | null = null;
let cachedOverlaySig = '';
let cachedPillW = 100;
let cachedCardW = 280;

function compositeBroadcastFrame(
  ctx: CanvasRenderingContext2D,
  sourceCanvas: HTMLCanvasElement,
  snap: MatchHUDSnapshot,
  speed: number,
  frameIdx: number
): void {
  // 1. Draw the 3D WebGL scene cleanly to 1280x720 (opaque destination, no clearRect needed)
  ctx.drawImage(sourceCanvas, 0, 0, EXPORT_WIDTH, EXPORT_HEIGHT);

  // Subtle broadcast edge vignette (cached once per session)
  if (!cachedVignetteGrad) {
    cachedVignetteGrad = ctx.createRadialGradient(
      EXPORT_WIDTH * 0.5,
      EXPORT_HEIGHT * 0.5,
      EXPORT_HEIGHT * 0.36,
      EXPORT_WIDTH * 0.5,
      EXPORT_HEIGHT * 0.5,
      EXPORT_WIDTH * 0.65
    );
    cachedVignetteGrad.addColorStop(0, 'rgba(0,0,0,0)');
    cachedVignetteGrad.addColorStop(1, 'rgba(3, 8, 20, 0.34)');
  }
  ctx.fillStyle = cachedVignetteGrad;
  ctx.fillRect(0, 0, EXPORT_WIDTH, EXPORT_HEIGHT);

  const rp = snap.replay;

  // 2. Top-left Broadcast Replay Bug
  const badgeX = 24;
  const badgeY = 22;
  const speedText = speed !== 1 ? ` · ${speed}x` : '';
  const titleText = rp.clipTitle.toUpperCase();
  const subText = rp.clipSubtitle;

  const sbW = 356;
  const sbH = 44;
  const sbX = EXPORT_WIDTH - sbW - 24;
  const sbY = 24;
  const maxCardW = sbX - badgeX - 16;

  const measureSig = `${speedText}|${titleText}|${subText}`;
  if (measureSig !== cachedOverlaySig) {
    cachedOverlaySig = measureSig;
    ctx.font = '700 13px Inter, system-ui, sans-serif';
    cachedPillW = ctx.measureText(`● REPLAY${speedText}`).width + 24;
    ctx.font = '700 18px Cinzel, Georgia, serif';
    const titleW = ctx.measureText(titleText).width;
    ctx.font = '500 13px Inter, system-ui, sans-serif';
    const subW = ctx.measureText(subText).width;
    cachedCardW = Math.min(maxCardW, Math.max(250, cachedPillW + Math.max(titleW, subW) + 38));
  }
  const pillW = cachedPillW;
  const cardW = cachedCardW;
  const cardH = 56;

  drawRoundedRect(ctx, badgeX, badgeY, cardW, cardH, 14);
  ctx.fillStyle = 'rgba(7, 15, 32, 0.82)';
  ctx.fill();
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = 'rgba(255, 110, 126, 0.55)';
  ctx.stroke();

  // Pulsing red REPLAY pill
  const pulse = 0.55 + 0.45 * Math.sin((frameIdx / EXPORT_FPS) * Math.PI * 2.2);
  drawRoundedRect(ctx, badgeX + 12, badgeY + 14, pillW, 28, 14);
  ctx.fillStyle = 'rgba(255, 68, 88, 0.24)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(255, 110, 126, 0.65)';
  ctx.lineWidth = 1;
  ctx.stroke();

  ctx.beginPath();
  ctx.arc(badgeX + 24, badgeY + 28, 4.5, 0, Math.PI * 2);
  ctx.fillStyle = `rgba(255, 72, 92, ${pulse.toFixed(2)})`;
  ctx.fill();

  ctx.fillStyle = '#ffa2ad';
  ctx.font = '700 12px Inter, system-ui, sans-serif';
  ctx.textBaseline = 'middle';
  ctx.fillText(`REPLAY${speedText}`, badgeX + 34, badgeY + 28.5);

  const textX = badgeX + pillW + 24;
  const textMaxW = Math.max(80, cardW - pillW - 36);
  ctx.fillStyle = rp.clipAccent || '#6ef7c8';
  ctx.font = '700 17px Cinzel, Georgia, serif';
  ctx.fillText(titleText, textX, badgeY + 21, textMaxW);

  ctx.fillStyle = '#b6d0ee';
  ctx.font = '500 12.5px Inter, system-ui, sans-serif';
  ctx.fillText(subText, textX, badgeY + 41, textMaxW);

  // 3. Top-right Compact Scorebug
  const mins = Math.floor(Math.max(0, rp.recordedClockSec) / 60);
  const secs = Math.floor(Math.max(0, rp.recordedClockSec) % 60);
  const pNames = ['1ST', '2ND', '3RD', 'OT'];
  const pStr = pNames[Math.min(rp.recordedPeriod - 1, 3)] ?? 'OT';
  const clkStr = `${pStr}  ${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;

  drawRoundedRect(ctx, sbX, sbY, sbW, sbH, 12);
  ctx.fillStyle = 'rgba(7, 15, 32, 0.84)';
  ctx.fill();
  ctx.lineWidth = 1.25;
  ctx.strokeStyle = 'rgba(164, 212, 255, 0.34)';
  ctx.stroke();

  // Home swatch + name + score
  drawRoundedRect(ctx, sbX + 12, sbY + 13, 6, 18, 3);
  ctx.fillStyle = snap.homeTeam.primaryColor;
  ctx.fill();

  ctx.fillStyle = '#eef6ff';
  ctx.font = '700 14px Inter, system-ui, sans-serif';
  ctx.textAlign = 'left';
  ctx.fillText(snap.homeTeam.shortName, sbX + 24, sbY + 23, 72);

  ctx.fillStyle = '#ffe28f';
  ctx.font = '800 18px Inter, system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText(String(rp.recordedHomeScore), sbX + 114, sbY + 23);

  // Period + clock center
  ctx.fillStyle = '#8cefd0';
  ctx.font = '700 13px ui-monospace, SFMono-Regular, Menlo, monospace';
  ctx.fillText(clkStr, sbX + 178, sbY + 23);

  // Away score + name + swatch
  ctx.fillStyle = '#ffe28f';
  ctx.font = '800 18px Inter, system-ui, sans-serif';
  ctx.fillText(String(rp.recordedAwayScore), sbX + 242, sbY + 23);

  ctx.fillStyle = '#eef6ff';
  ctx.font = '700 14px Inter, system-ui, sans-serif';
  ctx.textAlign = 'right';
  ctx.fillText(snap.awayTeam.shortName, sbX + sbW - 24, sbY + 23, 72);

  drawRoundedRect(ctx, sbX + sbW - 18, sbY + 13, 6, 18, 3);
  ctx.fillStyle = snap.awayTeam.primaryColor;
  ctx.fill();

  // 4. Bottom-right subtle broadcast watermark
  ctx.textAlign = 'right';
  ctx.fillStyle = 'rgba(235, 245, 255, 0.52)';
  ctx.font = '700 12px Cinzel, Georgia, serif';
  ctx.fillText('KORVATUNTURI CLASH · 720P REPLAY', EXPORT_WIDTH - 24, EXPORT_HEIGHT - 18);
  ctx.textAlign = 'left';
}

function makeFilename(clipTitle: string, ext: 'mp4' | 'webm'): string {
  const slug = clipTitle
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 36);
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  return `korvatunturi-${slug || 'replay'}-${stamp}.${ext}`;
}

function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

async function pickWebCodecsH264Config(): Promise<VideoEncoderConfig | null> {
  if (typeof VideoEncoder === 'undefined' || typeof VideoFrame === 'undefined') {
    return null;
  }
  const codecs = ['avc1.64001f', 'avc1.4d001f', 'avc1.42001f', 'avc1.42E01E'];
  for (const codec of codecs) {
    const cfg: VideoEncoderConfig = {
      codec,
      width: EXPORT_WIDTH,
      height: EXPORT_HEIGHT,
      bitrate: EXPORT_BITRATE,
      framerate: EXPORT_FPS,
      bitrateMode: 'variable',
      latencyMode: 'quality',
      avc: { format: 'avc' },
    };
    try {
      const support = await VideoEncoder.isConfigSupported(cfg);
      if (support.supported && support.config) {
        return support.config;
      }
    } catch {
      // Try next profile
    }
  }
  return null;
}

async function exportWithWebCodecsMP4(
  config: VideoEncoderConfig,
  exportCanvas: HTMLCanvasElement,
  ctx: CanvasRenderingContext2D,
  hooks: ReplayExportHooks,
  opts: ReplayExportOptions,
  totalFrames: number
): Promise<Blob> {
  const target = new ArrayBufferTarget();
  const muxer = new Muxer({
    target,
    video: {
      codec: 'avc',
      width: EXPORT_WIDTH,
      height: EXPORT_HEIGHT,
      frameRate: EXPORT_FPS,
    },
    fastStart: 'in-memory',
  });

  let encodeError: Error | null = null;
  const encoder = new VideoEncoder({
    output: (chunk, meta) => {
      muxer.addVideoChunk(chunk, meta);
    },
    error: (err) => {
      encodeError = err instanceof Error ? err : new Error(String(err));
    },
  });
  encoder.configure(config);

  const frameDurationUs = Math.round(1_000_000 / EXPORT_FPS);
  const dt = 1 / EXPORT_FPS;

  try {
    for (let i = 0; i < totalFrames; i++) {
      if (opts.signal.aborted) {
        throw new DOMException('Replay export cancelled', 'AbortError');
      }
      if (encodeError) throw encodeError;

      // Backpressure guard so memory stays flat on longer slow-mo exports
      while (encoder.encodeQueueSize > 8) {
        if (opts.signal.aborted) {
          throw new DOMException('Replay export cancelled', 'AbortError');
        }
        if (encodeError) throw encodeError;
        await new Promise((r) => setTimeout(r, 8));
      }

      const { sourceCanvas, snapshot } = hooks.renderFrame(i === 0 ? 0 : dt);
      compositeBroadcastFrame(ctx, sourceCanvas, snapshot, opts.speed, i);

      const frame = new VideoFrame(exportCanvas, {
        timestamp: i * frameDurationUs,
        duration: frameDurationUs,
      });
      encoder.encode(frame, { keyFrame: i % 60 === 0 });
      frame.close();

      opts.onProgress({
        frame: i + 1,
        totalFrames,
        percent: Math.round(((i + 1) / totalFrames) * 96),
        statusText: `Encoding 720p MP4… ${i + 1} / ${totalFrames}`,
      });

      // Yield periodically so progress UI & cancel button stay responsive
      if (i % 2 === 1) {
        await new Promise((r) => setTimeout(r, 0));
      }
    }

    opts.onProgress({
      frame: totalFrames,
      totalFrames,
      percent: 98,
      statusText: 'Finalizing MP4 file…',
    });
    await encoder.flush();
    if (encodeError) throw encodeError;
    muxer.finalize();
    return new Blob([target.buffer], { type: 'video/mp4' });
  } finally {
    if (encoder.state !== 'closed') {
      try {
        encoder.close();
      } catch {
        // Ignore close error on abort
      }
    }
  }
}

async function exportWithMediaRecorder(
  exportCanvas: HTMLCanvasElement,
  ctx: CanvasRenderingContext2D,
  hooks: ReplayExportHooks,
  opts: ReplayExportOptions,
  totalFrames: number
): Promise<{ blob: Blob; ext: 'mp4' | 'webm' }> {
  if (typeof MediaRecorder === 'undefined' || !exportCanvas.captureStream) {
    throw new Error('This browser does not support WebCodecs or MediaRecorder video export.');
  }

  const candidates: Array<{ mime: string; ext: 'mp4' | 'webm' }> = [
    { mime: 'video/mp4;codecs=avc1.42E01E', ext: 'mp4' },
    { mime: 'video/mp4;codecs=avc1', ext: 'mp4' },
    { mime: 'video/mp4', ext: 'mp4' },
    { mime: 'video/webm;codecs=vp9', ext: 'webm' },
    { mime: 'video/webm;codecs=vp8', ext: 'webm' },
    { mime: 'video/webm', ext: 'webm' },
  ];
  const chosen = candidates.find((c) => MediaRecorder.isTypeSupported(c.mime));
  if (!chosen) {
    throw new Error('No supported MP4 or WebM MediaRecorder codec found in this browser.');
  }

  const stream = exportCanvas.captureStream(EXPORT_FPS);
  const chunks: BlobPart[] = [];
  const recorder = new MediaRecorder(stream, {
    mimeType: chosen.mime,
    videoBitsPerSecond: EXPORT_BITRATE,
  });

  const stopped = new Promise<Blob>((resolve, reject) => {
    recorder.ondataavailable = (ev) => {
      if (ev.data && ev.data.size > 0) chunks.push(ev.data);
    };
    recorder.onerror = () => reject(new Error('MediaRecorder encoding failed.'));
    recorder.onstop = () => resolve(new Blob(chunks, { type: chosen.mime }));
  });

  recorder.start(200);
  const dt = 1 / EXPORT_FPS;
  const frameMs = 1000 / EXPORT_FPS;

  try {
    for (let i = 0; i < totalFrames; i++) {
      if (opts.signal.aborted) {
        if (recorder.state !== 'inactive') recorder.stop();
        throw new DOMException('Replay export cancelled', 'AbortError');
      }
      const t0 = performance.now();
      const { sourceCanvas, snapshot } = hooks.renderFrame(i === 0 ? 0 : dt);
      compositeBroadcastFrame(ctx, sourceCanvas, snapshot, opts.speed, i);

      opts.onProgress({
        frame: i + 1,
        totalFrames,
        percent: Math.round(((i + 1) / totalFrames) * 96),
        statusText: `Recording 720p ${chosen.ext.toUpperCase()}… ${i + 1} / ${totalFrames}`,
      });

      const waitMs = Math.max(0, frameMs - (performance.now() - t0));
      await new Promise((r) => setTimeout(r, waitMs));
    }
    recorder.stop();
    const blob = await stopped;
    return { blob, ext: chosen.ext };
  } finally {
    stream.getTracks().forEach((tr) => tr.stop());
  }
}

/**
 * Renders and downloads a trimmed replay clip as a canvas-drawn 1280x720 4 Mbps 30p MP4 video.
 */
export async function exportReplayClipToMP4(
  hooks: ReplayExportHooks,
  opts: ReplayExportOptions
): Promise<{ filename: string; sizeBytes: number; ext: 'mp4' | 'webm' }> {
  const clipSpanSec = Math.max(0.25, opts.trimEndSec - opts.trimStartSec);
  const outputDurationSec = clipSpanSec / Math.max(0.25, opts.speed);
  const totalFrames = Math.max(2, Math.round(outputDurationSec * EXPORT_FPS));

  const exportCanvas = document.createElement('canvas');
  exportCanvas.width = EXPORT_WIDTH;
  exportCanvas.height = EXPORT_HEIGHT;
  const ctx = exportCanvas.getContext('2d', { alpha: false });
  if (!ctx) {
    throw new Error('Could not create 2D canvas context for replay export.');
  }

  hooks.beginExport(EXPORT_WIDTH, EXPORT_HEIGHT, opts.trimStartSec);

  try {
    const h264Config = await pickWebCodecsH264Config();
    let blob: Blob;
    let ext: 'mp4' | 'webm' = 'mp4';

    if (h264Config) {
      blob = await exportWithWebCodecsMP4(h264Config, exportCanvas, ctx, hooks, opts, totalFrames);
    } else {
      const rec = await exportWithMediaRecorder(exportCanvas, ctx, hooks, opts, totalFrames);
      blob = rec.blob;
      ext = rec.ext;
    }

    const filename = makeFilename(opts.clipTitle, ext);
    downloadBlob(blob, filename);
    opts.onProgress({
      frame: totalFrames,
      totalFrames,
      percent: 100,
      statusText: `Saved ${filename} (${(blob.size / (1024 * 1024)).toFixed(1)} MB)`,
    });
    return { filename, sizeBytes: blob.size, ext };
  } finally {
    exportCanvas.width = 0;
    exportCanvas.height = 0;
    cachedVignetteGrad = null;
    hooks.endExport();
  }
}
