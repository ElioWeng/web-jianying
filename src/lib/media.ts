import type { Asset, AssetKind, Clip } from '../types';
import { uid, defaultText, makeClip } from '../types';
import { idbPutAsset } from './idb';

export function kindOf(file: File | Blob, name = ''): AssetKind | null {
  const t = (file as File).type || '';
  if (t.startsWith('video/') || /\.(mp4|mov|webm|m4v)$/i.test(name)) return 'video';
  if (t.startsWith('image/') || /\.(jpe?g|png|webp|gif)$/i.test(name)) return 'image';
  if (t.startsWith('audio/') || /\.(mp3|wav|m4a|aac|ogg)$/i.test(name)) return 'audio';
  return null;
}

const seekVideo = (v: HTMLVideoElement, t: number) => new Promise<void>(res => {
  const done = () => { v.removeEventListener('seeked', done); res(); };
  v.addEventListener('seeked', done); v.currentTime = t;
  setTimeout(done, 1200);
});

export async function probeAsset(file: Blob, name: string): Promise<Asset> {
  const kind = kindOf(file, name);
  if (!kind) throw new Error(`不支持的文件：${name}`);
  const id = uid(); const url = URL.createObjectURL(file);
  const asset: Asset = { id, name, kind, duration: 3, width: 0, height: 0, url };
  if (kind === 'image') {
    const img = new Image(); img.src = url;
    await img.decode().catch(() => new Promise(r => { img.onload = r; }));
    asset.width = img.naturalWidth; asset.height = img.naturalHeight; asset.duration = 3;
    asset.thumb = thumbOf(img, img.naturalWidth, img.naturalHeight);
    asset.thumbs = [asset.thumb];
  } else if (kind === 'video') {
    const v = document.createElement('video');
    v.muted = true; v.playsInline = true; v.preload = 'auto'; v.src = url;
    await new Promise<void>((res, rej) => { v.onloadedmetadata = () => res(); v.onerror = () => rej(new Error('视频读取失败：' + name)); });
    asset.duration = isFinite(v.duration) && v.duration > 0 ? v.duration : 3;
    asset.width = v.videoWidth; asset.height = v.videoHeight;
    // 胶片抽帧：隐藏 video + canvas
    const n = Math.min(12, Math.max(3, Math.round(asset.duration)));
    asset.thumbs = [];
    for (let i = 0; i < n; i++) {
      await seekVideo(v, (asset.duration * (i + 0.5)) / n);
      asset.thumbs.push(thumbOf(v, v.videoWidth, v.videoHeight));
    }
    asset.thumb = asset.thumbs[0];
    asset.waveform = await waveformOf(file).catch(() => undefined);
    v.removeAttribute('src');
  } else {
    const buf = await decodeAudio(file);
    asset.duration = buf.duration;
    asset.waveform = peaks(buf, 240);
  }
  await idbPutAsset(id, file).catch(() => {});
  return asset;
}

function thumbOf(src: CanvasImageSource, w: number, h: number): string {
  const c = document.createElement('canvas'); const tw = 160, th = Math.max(30, Math.round(tw * (h || 90) / (w || 160)));
  c.width = tw; c.height = Math.min(160, th);
  c.getContext('2d')!.drawImage(src, 0, 0, c.width, c.height);
  return c.toDataURL('image/jpeg', 0.65);
}

let actx: AudioContext | null = null;
export const audioCtx = () => (actx ??= new (window.AudioContext || (window as any).webkitAudioContext)());
export async function decodeAudio(blob: Blob): Promise<AudioBuffer> {
  const ab = await blob.arrayBuffer();
  return audioCtx().decodeAudioData(ab.slice(0));
}
export function peaks(buf: AudioBuffer, n: number): number[] {
  const ch = buf.getChannelData(0); const step = Math.max(1, Math.floor(ch.length / n)); const out: number[] = [];
  for (let i = 0; i < n; i++) {
    let m = 0; const s = i * step;
    for (let j = 0; j < step; j += Math.max(1, step >> 6)) m = Math.max(m, Math.abs(ch[s + j] || 0));
    out.push(Math.min(1, m));
  }
  return out;
}
async function waveformOf(blob: Blob): Promise<number[]> { return peaks(await decodeAudio(blob), 240); }

// ---------- SRT / LRC ----------
const srtTime = (t: string) => { const m = t.trim().match(/(\d+):(\d+):(\d+)[,.](\d+)/); return m ? +m[1] * 3600 + +m[2] * 60 + +m[3] + +m[4] / 1000 : 0; };
const toSrtTime = (s: number) => {
  const h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60), sec = Math.floor(s % 60), ms = Math.round((s % 1) * 1000);
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')},${String(ms).padStart(3, '0')}`;
};
export function parseSrt(text: string): Clip[] {
  const blocks = text.replace(/\r/g, '').split(/\n\n+/); const clips: Clip[] = [];
  for (const b of blocks) {
    const lines = b.split('\n').filter(Boolean); if (lines.length < 2) continue;
    const ti = lines.findIndex(l => l.includes('-->')); if (ti < 0) continue;
    const [a, z] = lines[ti].split('-->'); const start = srtTime(a), end = srtTime(z);
    const content = lines.slice(ti + 1).join('\n').replace(/<[^>]+>/g, '');
    if (!content || end <= start) continue;
    clips.push(makeClip({ track: 'text', name: content.slice(0, 12), start, duration: end - start, text: defaultText(content) }));
  }
  return clips;
}
export function parseLrc(text: string): Clip[] {
  const rows: { t: number; content: string }[] = [];
  for (const line of text.split('\n')) {
    const m = line.match(/\[(\d+):(\d+(?:\.\d+)?)\](.*)/); if (!m) continue;
    const content = m[3].trim(); if (content) rows.push({ t: +m[1] * 60 + +m[2], content });
  }
  rows.sort((a, b) => a.t - b.t);
  return rows.map((r, i) => makeClip({
    track: 'text', name: r.content.slice(0, 12), start: r.t,
    duration: Math.max(0.5, (rows[i + 1]?.t ?? r.t + 3) - r.t), text: defaultText(r.content),
  }));
}
export function toSrt(clips: Clip[]): string {
  return clips.filter(c => c.track === 'text').sort((a, b) => a.start - b.start)
    .map((c, i) => `${i + 1}\n${toSrtTime(c.start)} --> ${toSrtTime(c.start + c.duration)}\n${c.text?.content ?? ''}\n`).join('\n');
}
export function toLrc(clips: Clip[]): string {
  return clips.filter(c => c.track === 'text').sort((a, b) => a.start - b.start)
    .map(c => `[${String(Math.floor(c.start / 60)).padStart(2, '0')}:${(c.start % 60).toFixed(2).padStart(5, '0')}]${c.text?.content ?? ''}`).join('\n');
}
export function download(blob: Blob, name: string) {
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}

// ---------- 示例素材（本地生成，便于马上试） ----------
export async function makeSamples(): Promise<Asset[]> {
  const out: Asset[] = [];
  // 图片
  const c = document.createElement('canvas'); c.width = 720; c.height = 1280;
  const g = c.getContext('2d')!; const grad = g.createLinearGradient(0, 0, 0, 1280);
  grad.addColorStop(0, '#123a5c'); grad.addColorStop(1, '#00a8c8'); g.fillStyle = grad; g.fillRect(0, 0, 720, 1280);
  g.fillStyle = '#fff'; g.font = 'bold 64px sans-serif'; g.textAlign = 'center';
  g.fillText('示例图片', 360, 620); g.font = '36px sans-serif'; g.fillText('Web Jianying', 360, 690);
  const imgBlob = await new Promise<Blob>(r => c.toBlob(b => r(b!), 'image/png'));
  out.push(await probeAsset(imgBlob, '示例图片.png'));
  // 音频：正弦旋律 WAV
  const sr = 44100, dur = 4, off = new OfflineAudioContext(1, sr * dur, sr);
  [523.25, 587.33, 659.25, 783.99].forEach((f, i) => {
    const o = off.createOscillator(), gn = off.createGain();
    o.frequency.value = f; gn.gain.setValueAtTime(0.25, i); gn.gain.exponentialRampToValueAtTime(0.01, i + 0.95);
    o.connect(gn).connect(off.destination); o.start(i); o.stop(i + 1);
  });
  out.push(await probeAsset(wavBlob(await off.startRendering()), '示例音乐.wav'));
  // 视频：canvas 录制 4 秒动画（带声音轨尝试）
  try {
    const vc = document.createElement('canvas'); vc.width = 540; vc.height = 960;
    const vg = vc.getContext('2d')!; const stream = (vc as any).captureStream(30) as MediaStream;
    const rec = new MediaRecorder(stream, { mimeType: MediaRecorder.isTypeSupported('video/webm;codecs=vp9') ? 'video/webm;codecs=vp9' : 'video/webm' });
    const chunks: Blob[] = []; rec.ondataavailable = e => chunks.push(e.data);
    const done = new Promise<void>(r => { rec.onstop = () => r(); });
    rec.start(); const t0 = performance.now();
    await new Promise<void>(res => {
      const tick = () => {
        const t = (performance.now() - t0) / 1000;
        const gr = vg.createLinearGradient(0, 0, 540, 960);
        gr.addColorStop(0, `hsl(${200 + t * 40},80%,28%)`); gr.addColorStop(1, `hsl(${280 + t * 30},80%,20%)`);
        vg.fillStyle = gr; vg.fillRect(0, 0, 540, 960);
        vg.fillStyle = '#00E5FF'; vg.beginPath();
        vg.arc(270 + Math.sin(t * 2) * 140, 480 + Math.cos(t * 3) * 120, 70, 0, Math.PI * 2); vg.fill();
        vg.fillStyle = '#fff'; vg.font = 'bold 44px sans-serif'; vg.textAlign = 'center';
        vg.fillText('示例视频 ' + t.toFixed(1) + 's', 270, 140);
        if (t < 4) requestAnimationFrame(tick); else res();
      }; tick();
    });
    rec.stop(); await done;
    out.unshift(await probeAsset(new Blob(chunks, { type: 'video/webm' }), '示例视频.webm'));
  } catch { /* 录制不支持时只有图片+音频 */ }
  return out;
}
export function wavBlob(buf: AudioBuffer): Blob {
  const n = buf.length, ch = Math.min(2, buf.numberOfChannels), sr = buf.sampleRate;
  const bytes = 44 + n * ch * 2, ab = new ArrayBuffer(bytes), v = new DataView(ab);
  const wstr = (o: number, s: string) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  wstr(0, 'RIFF'); v.setUint32(4, bytes - 8, true); wstr(8, 'WAVEfmt '); v.setUint32(16, 16, true);
  v.setUint16(20, 1, true); v.setUint16(22, ch, true); v.setUint32(24, sr, true);
  v.setUint32(28, sr * ch * 2, true); v.setUint16(32, ch * 2, true); v.setUint16(34, 16, true);
  wstr(36, 'data'); v.setUint32(40, n * ch * 2, true);
  const chans = Array.from({ length: ch }, (_, i) => buf.getChannelData(i));
  let o = 44;
  for (let i = 0; i < n; i++) for (let c = 0; c < ch; c++) {
    const s = Math.max(-1, Math.min(1, chans[c][i])); v.setInt16(o, s * 32767, true); o += 2;
  }
  return new Blob([ab], { type: 'audio/wav' });
}
