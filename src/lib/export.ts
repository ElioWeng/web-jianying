import { Muxer, ArrayBufferTarget } from 'mp4-muxer';
import type { Asset, Clip, Ratio } from '../types';
import { RATIO_SIZE } from '../types';
import { drawFrame, syncMedia, fadeGain, sourceTime, MediaPool, type FrameState } from './render';
import { decodeAudio } from './media';
import { idbGetAsset } from './idb';

export interface ExportOpts { height: 720 | 1080; fps: 24 | 30 | 60 }
export interface ExportResult { blob: Blob; ext: string; note: string }

function outSize(ratio: Ratio, height: number): [number, number] {
  const [bw, bh] = RATIO_SIZE[ratio];
  const scale = height / Math.min(bw, bh) * (ratio === '9:16' ? 1080 / 1080 : 1);
  // 以短边为基准：720p = 短边 720，1080p = 短边 1080
  const short = Math.min(bw, bh); const k = height / short;
  void scale;
  return [Math.round(bw * k / 2) * 2, Math.round(bh * k / 2) * 2];
}

// 离线混音：音频轨 + 主/画中画视频原声，含音量/淡入淡出/变速
async function mixAudio(st: FrameState, duration: number): Promise<AudioBuffer | null> {
  const sr = 44100;
  const off = new OfflineAudioContext(2, Math.ceil(sr * duration), sr);
  let any = false;
  for (const c of st.clips) {
    if (c.track === 'text' || c.muted || c.freeze || !c.assetId) continue;
    const asset = st.assets.find(a => a.id === c.assetId); if (!asset) continue;
    const blob = await idbGetAsset(asset.id).catch(() => undefined);
    if (!blob) continue;
    let buf: AudioBuffer;
    try { buf = await decodeAudio(blob); } catch { continue; }
    const src = off.createBufferSource(); src.buffer = buf; src.playbackRate.value = c.speed;
    const g = off.createGain();
    const t0 = c.start, t1 = c.start + c.duration;
    g.gain.setValueAtTime(c.fadeIn > 0 ? 0 : c.volume, t0);
    if (c.fadeIn > 0) g.gain.linearRampToValueAtTime(c.volume, t0 + c.fadeIn);
    if (c.fadeOut > 0) { g.gain.setValueAtTime(c.volume, Math.max(t0, t1 - c.fadeOut)); g.gain.linearRampToValueAtTime(0, t1); }
    src.connect(g).connect(off.destination);
    src.start(t0, Math.max(0, c.inPoint), c.duration * c.speed + 0.1);
    any = true;
  }
  if (!any) return null;
  return off.startRendering();
}

export async function exportVideo(
  st: FrameState & { ratio: Ratio }, duration: number, opts: ExportOpts,
  onProgress: (p: number, label: string) => void, cancelled: () => boolean,
): Promise<ExportResult> {
  if (duration <= 0) throw new Error('时间轴是空的，先添加素材');
  const [W, H] = outSize(st.ratio, opts.height);
  const canvas = document.createElement('canvas'); canvas.width = W; canvas.height = H;
  const ctx = canvas.getContext('2d')!;
  const pool = new MediaPool();
  const hasWebCodecs = typeof (window as any).VideoEncoder !== 'undefined' && typeof (window as any).VideoFrame !== 'undefined';

  if (!hasWebCodecs) return exportRecorder(st, duration, opts, canvas, ctx, pool, onProgress, cancelled);

  // ---- WebCodecs MP4 ----
  onProgress(0.02, '正在混音…');
  const mixed = await mixAudio(st, duration).catch(() => null);
  let audioCodec: string | null = null;
  if (mixed && typeof (window as any).AudioEncoder !== 'undefined') {
    const cfg = { codec: 'mp4a.40.2', sampleRate: 44100, numberOfChannels: 2, bitrate: 128000 };
    const sup = await (window as any).AudioEncoder.isConfigSupported(cfg).catch(() => null);
    if (sup?.supported) audioCodec = 'aac';
  }
  const muxer = new Muxer({
    target: new ArrayBufferTarget(),
    video: { codec: 'avc', width: W, height: H, frameRate: opts.fps },
    ...(audioCodec ? { audio: { codec: 'aac' as const, sampleRate: 44100, numberOfChannels: 2 } } : {}),
    fastStart: 'in-memory',
  });
  let encErr: Error | null = null;
  const venc = new (window as any).VideoEncoder({
    output: (chunk: any, meta: any) => muxer.addVideoChunk(chunk, meta),
    error: (e: Error) => { encErr = e; },
  });
  const codecs = ['avc1.640028', 'avc1.64001f', 'avc1.42001f', 'avc1.4d401f'];
  let configured = false;
  for (const codec of codecs) {
    const cfg = { codec, width: W, height: H, bitrate: opts.height >= 1080 ? 10_000_000 : 5_000_000, framerate: opts.fps, avc: { format: 'avc' } };
    const sup = await (window as any).VideoEncoder.isConfigSupported(cfg).catch(() => null);
    if (sup?.supported) { venc.configure(cfg); configured = true; break; }
  }
  if (!configured) { pool.pauseAll(); return exportRecorder(st, duration, opts, canvas, ctx, pool, onProgress, cancelled); }

  const totalFrames = Math.ceil(duration * opts.fps);
  for (let i = 0; i < totalFrames; i++) {
    if (cancelled()) { venc.close(); pool.pauseAll(); throw new Error('已取消导出'); }
    if (encErr) throw encErr;
    const t = i / opts.fps;
    await Promise.all(syncMedia(st, t, false, pool, true));
    drawFrame(ctx, W, H, st, t, pool);
    const frame = new (window as any).VideoFrame(canvas, { timestamp: Math.round(t * 1e6), duration: Math.round(1e6 / opts.fps) });
    venc.encode(frame, { keyFrame: i % (opts.fps * 2) === 0 });
    frame.close();
    if (i % 5 === 0) { onProgress(0.05 + 0.85 * (i / totalFrames), `编码画面 ${i}/${totalFrames}`); await new Promise(r => setTimeout(r, 0)); }
    while (venc.encodeQueueSize > 8) await new Promise(r => setTimeout(r, 10));
  }
  await venc.flush(); venc.close();

  if (mixed && audioCodec) {
    onProgress(0.92, '编码声音…');
    const aenc = new (window as any).AudioEncoder({
      output: (chunk: any, meta: any) => muxer.addAudioChunk(chunk, meta),
      error: (e: Error) => { encErr = e; },
    });
    aenc.configure({ codec: 'mp4a.40.2', sampleRate: 44100, numberOfChannels: 2, bitrate: 128000 });
    const sr = 44100, chunkLen = 1024;
    const L = mixed.getChannelData(0), R = mixed.numberOfChannels > 1 ? mixed.getChannelData(1) : L;
    for (let off = 0; off < mixed.length; off += chunkLen) {
      const n = Math.min(chunkLen, mixed.length - off);
      const data = new Float32Array(n * 2);
      data.set(L.subarray(off, off + n), 0); data.set(R.subarray(off, off + n), n);
      const ad = new (window as any).AudioData({
        format: 'f32-planar', sampleRate: sr, numberOfFrames: n, numberOfChannels: 2,
        timestamp: Math.round(off / sr * 1e6), data,
      });
      aenc.encode(ad); ad.close();
    }
    await aenc.flush(); aenc.close();
    if (encErr) throw encErr;
  }
  muxer.finalize();
  pool.pauseAll();
  onProgress(1, '完成');
  const blob = new Blob([(muxer.target as ArrayBufferTarget).buffer], { type: 'video/mp4' });
  return {
    blob, ext: 'mp4',
    note: mixed && audioCodec ? `MP4 · H.264 + AAC · ${W}×${H} · ${opts.fps}fps`
      : mixed ? `MP4 · H.264 · ${W}×${H} · ${opts.fps}fps（此浏览器无 AAC 编码器，导出为无声）`
      : `MP4 · H.264 · ${W}×${H} · ${opts.fps}fps（工程无声音轨）`,
  };
}

// 回退：实时录制 Canvas + 混音目的地
async function exportRecorder(
  st: FrameState & { ratio: Ratio }, duration: number, opts: ExportOpts,
  canvas: HTMLCanvasElement, ctx: CanvasRenderingContext2D, pool: MediaPool,
  onProgress: (p: number, label: string) => void, cancelled: () => boolean,
): Promise<ExportResult> {
  const [W, H] = [canvas.width, canvas.height];
  const stream = (canvas as any).captureStream(opts.fps) as MediaStream;
  const mixed = await mixAudio(st, duration).catch(() => null);
  let audioNote = '无声音轨';
  if (mixed) {
    const actx = new AudioContext(); const dest = actx.createMediaStreamDestination();
    const src = actx.createBufferSource(); src.buffer = mixed; src.connect(dest);
    dest.stream.getAudioTracks().forEach(tr => stream.addTrack(tr));
    (stream as any)._src = src; (stream as any)._actx = actx; audioNote = '含声音';
  }
  const mime = ['video/mp4;codecs=avc1,mp4a', 'video/mp4', 'video/webm;codecs=vp9,opus', 'video/webm']
    .find(m => MediaRecorder.isTypeSupported(m)) || '';
  const rec = new MediaRecorder(stream, { mimeType: mime || undefined, videoBitsPerSecond: 8_000_000 });
  const chunks: Blob[] = []; rec.ondataavailable = e => chunks.push(e.data);
  const done = new Promise<void>(r => { rec.onstop = () => r(); });
  rec.start(200);
  (stream as any)._src?.start();
  const t0 = performance.now();
  await new Promise<void>((res, rej) => {
    const tick = () => {
      if (cancelled()) { rec.stop(); rej(new Error('已取消导出')); return; }
      const t = (performance.now() - t0) / 1000;
      syncMedia(st, Math.min(t, duration), true, pool);
      drawFrame(ctx, W, H, st, Math.min(t, duration), pool);
      onProgress(Math.min(0.99, t / duration), `实时录制 ${t.toFixed(1)}/${duration.toFixed(1)}s`);
      if (t < duration) requestAnimationFrame(tick); else res();
    }; tick();
  });
  rec.stop(); await done; pool.pauseAll();
  (stream as any)._actx?.close().catch(() => {});
  onProgress(1, '完成');
  const ext = mime.includes('mp4') ? 'mp4' : 'webm';
  return { blob: new Blob(chunks, { type: mime || 'video/webm' }), ext, note: `${ext.toUpperCase()} · 实时录制回退 · ${W}×${H} · ${audioNote}` };
}
export { fadeGain, sourceTime };
export type { Asset, Clip };
