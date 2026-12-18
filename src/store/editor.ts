import { create } from 'zustand';
import type { Asset, Clip, Draft, Ratio, TrackKind } from '../types';
import { defaultText, makeClip, uid } from '../types';
import { idbGetAsset, idbGetKV, idbPutKV } from '../lib/idb';

interface Snapshot { clips: Clip[]; ratio: Ratio; blurFill: boolean; name: string }
interface State {
  name: string; ratio: Ratio; blurFill: boolean;
  assets: Asset[]; clips: Clip[];
  selectedId: string | null; time: number; playing: boolean; pxPerSec: number;
  past: Snapshot[]; future: Snapshot[]; toast: string;
  set: (p: Partial<State>) => void;
  say: (t: string) => void;
  commit: (fn: (s: State) => Partial<State>) => void;   // 带历史栈的修改
  pushHistory: () => void;
  undo: () => void; redo: () => void;
  addAssets: (a: Asset[]) => void;
  addToTrack: (asset: Asset, track: TrackKind) => void;
  addText: (content?: string) => void;
  updateClip: (id: string, p: Partial<Clip>, history?: boolean) => void;
  removeClip: (id: string) => void;
  splitAtPlayhead: () => void;
  duplicate: (id: string) => void;
  freeze: (id: string) => void;
  extractAudio: (id: string) => void;
  moveMain: (id: string, dir: -1 | 1) => void;
  packMain: () => void;
  duration: () => number;
  toDraft: () => Draft;
  loadDraft: (d: Draft) => Promise<void>;
  restore: () => Promise<void>;
  save: () => void;
}
const snap = (s: State): Snapshot => JSON.parse(JSON.stringify({ clips: s.clips, ratio: s.ratio, blurFill: s.blurFill, name: s.name }));
let saveTimer: ReturnType<typeof setTimeout> | undefined;
let lastPush = 0;

export const useEditor = create<State>((set, get) => ({
  name: '未命名草稿', ratio: '9:16', blurFill: true,
  assets: [], clips: [], selectedId: null, time: 0, playing: false, pxPerSec: 60,
  past: [], future: [], toast: '',
  set: p => set(p),
  say: t => { set({ toast: t }); setTimeout(() => { if (get().toast === t) set({ toast: '' }); }, 2600); },
  commit: fn => {
    const s = get(); const now = Date.now();
    // 滑杆连续修改 700ms 内只记一步历史
    if (now - lastPush > 700) { set({ past: [...s.past.slice(-99), snap(s)], future: [] }); lastPush = now; }
    set(fn(get())); get().save();
  },
  pushHistory: () => { const s=get(); set({ past: [...s.past.slice(-99), snap(s)], future: [] }); lastPush = Date.now(); },
  undo: () => { const s = get(); const prev = s.past[s.past.length - 1]; if (!prev) return;
    set({ past: s.past.slice(0, -1), future: [snap(s), ...s.future], ...prev, selectedId: null }); get().save(); },
  redo: () => { const s = get(); const next = s.future[0]; if (!next) return;
    set({ future: s.future.slice(1), past: [...s.past, snap(s)], ...next, selectedId: null }); get().save(); },
  addAssets: a => { set({ assets: [...get().assets, ...a] }); get().save(); },
  addToTrack: (asset, track) => {
    const s = get();
    const end = Math.max(0, ...s.clips.filter(c => c.track === track).map(c => c.start + c.duration));
    const start = track === 'main' || track === 'audio' ? end : s.time;
    const clip = makeClip({
      track, assetId: asset.id, name: asset.name, start,
      duration: asset.kind === 'image' ? 3 : Math.max(0.5, asset.duration),
      transform: track === 'pip'
        ? { scale: 42, x: 24, y: -28, rotation: 0, flipH: false, flipV: false }
        : { scale: 100, x: 0, y: 0, rotation: 0, flipH: false, flipV: false },
    });
    s.commit(() => ({ clips: [...get().clips, clip], selectedId: clip.id }));
    s.say(`已添加到${{ main: '主视频轨', pip: '画中画轨', audio: '音频轨', text: '文本轨' }[track]}`);
  },
  addText: content => {
    const s = get();
    const clip = makeClip({ track: 'text', name: (content ?? '字幕').slice(0, 12), start: s.time, duration: 3, text: defaultText(content) });
    s.commit(() => ({ clips: [...get().clips, clip], selectedId: clip.id }));
  },
  updateClip: (id, p, history = true) => {
    const apply = () => ({ clips: get().clips.map(c => c.id === id ? { ...c, ...p } : c) });
    if (history) get().commit(apply); else { set(apply()); get().save(); }
  },
  removeClip: id => get().commit(() => ({ clips: get().clips.filter(c => c.id !== id), selectedId: null })),
  splitAtPlayhead: () => {
    const s = get(); const t = s.time;
    const c = s.clips.find(x => x.id === s.selectedId && t > x.start + 0.05 && t < x.start + x.duration - 0.05)
      ?? s.clips.find(x => x.track === 'main' && t > x.start + 0.05 && t < x.start + x.duration - 0.05);
    if (!c) { s.say('把播放头移到片段中间再拆分'); return; }
    const leftDur = t - c.start;
    const left: Clip = { ...JSON.parse(JSON.stringify(c)), duration: leftDur, fadeOut: 0 };
    const right: Clip = { ...JSON.parse(JSON.stringify(c)), id: uid(), start: t, duration: c.duration - leftDur,
      inPoint: c.freeze ? c.inPoint : c.inPoint + leftDur * c.speed, fadeIn: 0,
      transitionIn: { type: 'none', duration: 0.5 } };
    s.commit(() => ({ clips: get().clips.flatMap(x => x.id === c.id ? [left, right] : [x]), selectedId: right.id }));
    s.say('已拆分');
  },
  duplicate: id => { const s = get(); const c = s.clips.find(x => x.id === id); if (!c) return;
    const copy: Clip = { ...JSON.parse(JSON.stringify(c)), id: uid(), start: c.start + c.duration };
    s.commit(() => ({ clips: [...get().clips, copy], selectedId: copy.id })); },
  freeze: id => { const s = get(); const c = s.clips.find(x => x.id === id); if (!c) return;
    const at = Math.min(Math.max(s.time, c.start), c.start + c.duration - 0.01);
    const f: Clip = { ...JSON.parse(JSON.stringify(c)), id: uid(), name: c.name + '·定格', freeze: true,
      start: at, duration: 2, inPoint: c.inPoint + (at - c.start) * c.speed, muted: true,
      transitionIn: { type: 'none', duration: 0.5 } };
    // 定格插入后，主轨后面的片段整体后移 2 秒
    s.commit(() => ({ clips: [...get().clips.map(x => x.track === c.track && x.start >= at && x.id !== c.id ? { ...x, start: x.start + 2 } : x), f], selectedId: f.id }));
    s.say('已插入 2 秒定格'); },
  extractAudio: id => { const s = get(); const c = s.clips.find(x => x.id === id); if (!c?.assetId) return;
    const a = makeClip({ track: 'audio', assetId: c.assetId, name: c.name + '·音频', start: c.start,
      duration: c.duration, inPoint: c.inPoint, speed: c.speed, volume: c.volume });
    s.commit(() => ({ clips: [...get().clips, a], selectedId: a.id })); s.say('已提取音频到音频轨'); },
  moveMain: (id, dir) => { const s = get();
    const main = s.clips.filter(c => c.track === 'main').sort((a, b) => a.start - b.start);
    const i = main.findIndex(c => c.id === id), j = i + dir;
    if (i < 0 || j < 0 || j >= main.length) return;
    [main[i], main[j]] = [main[j], main[i]];
    let t = 0; const starts = new Map(main.map(c => { const st = t; t += c.duration; return [c.id, st]; }));
    s.commit(() => ({ clips: get().clips.map(c => starts.has(c.id) ? { ...c, start: starts.get(c.id)! } : c) })); },
  packMain: () => { const s = get(); let t = 0;
    const main = s.clips.filter(c => c.track === 'main').sort((a, b) => a.start - b.start);
    const starts = new Map(main.map(c => { const st = t; t += c.duration; return [c.id, st]; }));
    s.commit(() => ({ clips: get().clips.map(c => starts.has(c.id) ? { ...c, start: starts.get(c.id)! } : c) }));
    s.say('主轨已首尾相接'); },
  duration: () => Math.max(0, ...get().clips.map(c => c.start + c.duration)),
  toDraft: () => { const s = get(); return { version: 1, name: s.name, ratio: s.ratio, blurFill: s.blurFill,
    assets: s.assets.map(({ url, ...rest }) => rest), clips: s.clips, updatedAt: Date.now() }; },
  loadDraft: async d => {
    const assets: Asset[] = [];
    for (const a of d.assets) {
      const blob = await idbGetAsset(a.id).catch(() => undefined);
      assets.push({ ...a, url: blob ? URL.createObjectURL(blob) : undefined, missing: !blob });
    }
    set({ name: d.name, ratio: d.ratio, blurFill: d.blurFill, assets, clips: d.clips,
      selectedId: null, time: 0, playing: false, past: [], future: [] });
    get().save();
  },
  restore: async () => {
    const d = await idbGetKV<Draft>('draft').catch(() => undefined);
    if (d && d.clips?.length) await get().loadDraft(d);
  },
  save: () => { clearTimeout(saveTimer);
    saveTimer = setTimeout(() => { idbPutKV('draft', get().toDraft()).catch(() => {}); }, 400); },
}));
