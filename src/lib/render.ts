import type { Asset, Clip } from '../types';

// 媒体池：每个片段一个隐藏 video/audio/img 元素，预览与导出共用
export type MediaEl = HTMLVideoElement | HTMLAudioElement | HTMLImageElement;
export class MediaPool {
  map = new Map<string, MediaEl>();
  gain = new Map<string, GainNode>();
  actx: AudioContext | null = null;
  dest: MediaStreamAudioDestinationNode | null = null;

  el(clip: Clip, asset: Asset): MediaEl | null {
    if (!asset.url) return null;
    let el = this.map.get(clip.id);
    if (el && (el as HTMLMediaElement).dataset?.asset === asset.id) return el;
    if (el) this.dispose(clip.id);
    if (asset.kind === 'image') {
      const img = new Image(); img.src = asset.url; el = img;
    } else if (asset.kind === 'audio' || clip.track === 'audio') {
      const a = document.createElement('audio'); a.src = asset.url; a.preload = 'auto'; a.crossOrigin = 'anonymous'; el = a;
    } else {
      const v = document.createElement('video'); v.src = asset.url; v.preload = 'auto';
      v.playsInline = true; v.crossOrigin = 'anonymous'; el = v;
    }
    (el as HTMLMediaElement).dataset.asset = asset.id;
    this.map.set(clip.id, el);
    return el;
  }
  dispose(id: string) {
    const el = this.map.get(id);
    if (el && el instanceof HTMLMediaElement) { el.pause(); el.removeAttribute('src'); }
    this.map.delete(id); this.gain.delete(id);
  }
  prune(liveIds: Set<string>) { for (const id of [...this.map.keys()]) if (!liveIds.has(id)) this.dispose(id); }
  pauseAll() { for (const el of this.map.values()) if (el instanceof HTMLMediaElement) el.pause(); }
}

export const sourceTime = (c: Clip, t: number) => c.freeze ? c.inPoint : c.inPoint + (t - c.start) * c.speed;
export const activeAt = (clips: Clip[], track: Clip['track'], t: number) =>
  clips.filter(c => c.track === track && t >= c.start && t < c.start + c.duration).sort((a, b) => a.start - b.start);
export const fadeGain = (c: Clip, t: number) => {
  let g = c.muted ? 0 : c.volume;
  if (c.fadeIn > 0) g *= Math.min(1, Math.max(0, (t - c.start) / c.fadeIn));
  if (c.fadeOut > 0) g *= Math.min(1, Math.max(0, (c.start + c.duration - t) / c.fadeOut));
  return g;
};

function filterCss(c: Clip): string {
  const a = c.adjust; const parts: string[] = [];
  const preset: Record<string, string> = {
    none: '', retro: 'sepia(0.55) contrast(0.92) brightness(1.05)',
    bw: 'grayscale(1) contrast(1.08)', warm: 'sepia(0.28) saturate(1.25) hue-rotate(-8deg)',
    cool: 'saturate(0.9) hue-rotate(18deg) brightness(1.03)',
    cinema: 'contrast(1.28) saturate(0.82) brightness(0.96)',
  };
  if (preset[c.filter]) parts.push(preset[c.filter]);
  parts.push(`brightness(${a.brightness}%) contrast(${a.contrast}%) saturate(${a.saturation}%)`);
  if (a.temperature) parts.push(a.temperature > 0 ? `sepia(${a.temperature / 160})` : `hue-rotate(${-a.temperature / 3}deg)`);
  if (a.blur) parts.push(`blur(${a.blur}px)`);
  return parts.join(' ');
}

function drawMedia(ctx: CanvasRenderingContext2D, el: MediaEl, asset: Asset, c: Clip,
  W: number, H: number, blurFill: boolean, extra: { alpha?: number; dx?: number; scaleMul?: number; blurPx?: number } = {}) {
  const mw = asset.width || (el as HTMLVideoElement).videoWidth || (el as HTMLImageElement).naturalWidth || W;
  const mh = asset.height || (el as HTMLVideoElement).videoHeight || (el as HTMLImageElement).naturalHeight || H;
  if (!mw || !mh) return;
  ctx.save();
  ctx.globalAlpha = extra.alpha ?? 1;
  // 背景模糊填充（仅主轨）
  if (blurFill && c.track === 'main') {
    const s = Math.max(W / mw, H / mh) * 1.15;
    ctx.filter = 'blur(36px) brightness(0.75)';
    ctx.drawImage(el as CanvasImageSource, (W - mw * s) / 2, (H - mh * s) / 2, mw * s, mh * s);
    ctx.filter = 'none';
  }
  const base = c.track === 'main' ? Math.min(W / mw, H / mh) : Math.min(W / mw, H / mh);
  const s = base * (c.transform.scale / 100) * (extra.scaleMul ?? 1);
  const dw = mw * s, dh = mh * s;
  const cx = W / 2 + (c.transform.x / 100) * W + (extra.dx ?? 0);
  const cy = H / 2 + (c.transform.y / 100) * H;
  ctx.translate(cx, cy);
  ctx.rotate((c.transform.rotation * Math.PI) / 180);
  ctx.scale(c.transform.flipH ? -1 : 1, c.transform.flipV ? -1 : 1);
  const f = filterCss(c);
  ctx.filter = extra.blurPx ? `${f} blur(${extra.blurPx}px)` : f;
  try { ctx.drawImage(el as CanvasImageSource, -dw / 2, -dh / 2, dw, dh); } catch { /* 帧未就绪 */ }
  ctx.restore();
  if (c.adjust.vignette > 0) {
    const g = ctx.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.35, W / 2, H / 2, Math.max(W, H) * 0.75);
    g.addColorStop(0, 'rgba(0,0,0,0)'); g.addColorStop(1, `rgba(0,0,0,${c.adjust.vignette / 130})`);
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
  }
}

function drawText(ctx: CanvasRenderingContext2D, c: Clip, W: number, H: number) {
  const t = c.text; if (!t) return;
  const fs = (t.fontSize / 1080) * W * 2.2;
  ctx.save();
  ctx.font = `700 ${fs}px "PingFang SC","Microsoft YaHei",sans-serif`;
  ctx.textAlign = t.align; ctx.textBaseline = 'middle';
  const x = (t.x / 100) * W, y = (t.y / 100) * H;
  const lines = t.content.split('\n');
  const lh = fs * 1.3;
  if (t.bgOpacity > 0) {
    const wmax = Math.max(...lines.map(l => ctx.measureText(l).width));
    ctx.globalAlpha = t.bgOpacity; ctx.fillStyle = t.bgColor;
    const bx = t.align === 'center' ? x - wmax / 2 - fs * 0.4 : t.align === 'right' ? x - wmax - fs * 0.4 : x - fs * 0.4;
    ctx.fillRect(bx, y - (lines.length * lh) / 2 - fs * 0.25, wmax + fs * 0.8, lines.length * lh + fs * 0.5);
    ctx.globalAlpha = 1;
  }
  lines.forEach((line, i) => {
    const ly = y + (i - (lines.length - 1) / 2) * lh;
    if (t.shadow) { ctx.shadowColor = 'rgba(0,0,0,.65)'; ctx.shadowBlur = fs * 0.18; ctx.shadowOffsetY = fs * 0.05; }
    if (t.strokeWidth > 0) { ctx.lineWidth = (t.strokeWidth / 42) * fs * 0.32; ctx.strokeStyle = t.strokeColor; ctx.strokeText(line, x, ly); }
    ctx.fillStyle = t.color; ctx.fillText(line, x, ly);
  });
  ctx.restore();
}

export interface FrameState { clips: Clip[]; assets: Asset[]; blurFill: boolean }
export function drawFrame(ctx: CanvasRenderingContext2D, W: number, H: number, st: FrameState, t: number, pool: MediaPool) {
  ctx.fillStyle = '#000'; ctx.fillRect(0, 0, W, H);
  const assetOf = (c: Clip) => st.assets.find(a => a.id === c.assetId);
  const mains = st.clips.filter(c => c.track === 'main').sort((a, b) => a.start - b.start);
  const cur = mains.find(c => t >= c.start && t < c.start + c.duration);
  const drawClip = (c: Clip, extra = {}) => {
    const a = assetOf(c); if (!a) return;
    const el = pool.el(c, a); if (el) drawMedia(ctx, el, a, c, W, H, st.blurFill, extra);
  };
  if (cur) {
    const idx = mains.indexOf(cur); const prev = mains[idx - 1];
    const tr = cur.transitionIn; const local = t - cur.start;
    if (prev && tr.type !== 'none' && local < tr.duration) {
      const p = Math.min(1, local / tr.duration);
      // 上一段定格在它的末尾帧附近（元素时间由同步逻辑驱动到 prev 末尾）
      if (tr.type === 'flash-black' || tr.type === 'flash-white') {
        drawClip(p < 0.5 ? prev : cur);
        ctx.fillStyle = tr.type === 'flash-black' ? `rgba(0,0,0,${1 - Math.abs(p - 0.5) * 2})` : `rgba(255,255,255,${1 - Math.abs(p - 0.5) * 2})`;
        ctx.fillRect(0, 0, W, H);
      } else if (tr.type === 'dissolve') {
        drawClip(prev); drawClip(cur, { alpha: p });
      } else if (tr.type === 'slide-left' || tr.type === 'slide-right') {
        const dir = tr.type === 'slide-left' ? 1 : -1;
        drawClip(prev, { dx: -dir * p * W }); drawClip(cur, { dx: dir * (1 - p) * W });
      } else if (tr.type === 'zoom') {
        drawClip(prev, { alpha: 1 - p, scaleMul: 1 + p * 0.35 }); drawClip(cur, { alpha: p, scaleMul: 0.72 + p * 0.28 });
      } else if (tr.type === 'blur') {
        drawClip(prev, { alpha: 1 - p, blurPx: p * 22 }); drawClip(cur, { alpha: p, blurPx: (1 - p) * 22 });
      }
    } else drawClip(cur);
  }
  for (const c of activeAt(st.clips, 'pip', t)) drawClip(c);
  for (const c of activeAt(st.clips, 'text', t)) drawText(ctx, c, W, H);
}

// 同步媒体元素到时间 t（播放/拖动共用）；返回需要等待 seek 的 promise 列表（导出逐帧用）
export function syncMedia(st: FrameState, t: number, playing: boolean, pool: MediaPool, exact = false): Promise<void>[] {
  const waits: Promise<void>[] = [];
  const live = new Set<string>();
  for (const c of st.clips) {
    if (c.track === 'text' || !c.assetId) continue;
    const asset = st.assets.find(a => a.id === c.assetId); if (!asset?.url || asset.kind === 'image') continue;
    const inRange = t >= c.start - 0.001 && t < c.start + c.duration;
    // 转场期间上一段也要同步到其末尾
    const isPrevOfTransition = st.clips.some(x => x.track === 'main' && x.transitionIn.type !== 'none'
      && t >= x.start && t < x.start + x.transitionIn.duration
      && st.clips.filter(m => m.track === 'main').sort((a, b) => a.start - b.start)
        .findIndex(m => m.id === x.id) - 1 === st.clips.filter(m => m.track === 'main').sort((a, b) => a.start - b.start).findIndex(m => m.id === c.id));
    if (!inRange && !isPrevOfTransition) continue;
    live.add(c.id);
    const el = pool.el(c, asset) as HTMLMediaElement | null; if (!el) continue;
    const target = isPrevOfTransition && !inRange
      ? Math.max(0, c.inPoint + c.duration * c.speed - 0.04)
      : Math.max(0, Math.min(sourceTime(c, Math.min(t, c.start + c.duration - 0.001)), (asset.duration || 1e9) - 0.02));
    el.playbackRate = c.freeze ? 0 : c.speed;
    const vol = Math.min(1, fadeGain(c, t));
    if (el.volume !== vol) el.volume = vol;
    el.muted = c.muted || c.freeze === true;
    const drift = Math.abs(el.currentTime - target);
    if (exact || !playing || drift > 0.35) {
      if (drift > 0.02) {
        el.currentTime = target;
        if (exact) waits.push(new Promise<void>(res => {
          const done = () => { el.removeEventListener('seeked', done); res(); };
          el.addEventListener('seeked', done); setTimeout(done, 600);
        }));
      }
    }
    if (playing && !c.freeze && el.paused) el.play().catch(() => {});
    if ((!playing || c.freeze) && !el.paused) el.pause();
  }
  // 不在范围内的暂停
  for (const [id, el] of pool.map) if (!live.has(id) && el instanceof HTMLMediaElement && !el.paused) el.pause();
  pool.prune(new Set(st.clips.map(c => c.id)));
  return waits;
}
