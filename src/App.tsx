import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Play, Pause, Plus, Upload, Scissors, Trash2, Copy, Volume2, VolumeX, Undo2, Redo2,
  Download, Film, Music, Type, Layers, SlidersHorizontal, Gauge, ArrowLeftRight,
  FolderOpen, ChevronLeft, ChevronRight, SkipBack, SkipForward, FlipHorizontal2,
  FlipVertical2, RotateCw, Image as ImageIcon, Clapperboard, Snowflake, AudioLines,
} from 'lucide-react';
import { useEditor } from './store/editor';
import type { Asset, Clip, FilterPreset, Ratio, TrackKind, TransitionType } from './types';
import { RATIO_SIZE, fmtClock, fmtTime } from './types';
import { download, makeSamples, parseLrc, parseSrt, probeAsset, toLrc, toSrt } from './lib/media';
import { MediaPool, drawFrame, syncMedia } from './lib/render';
import { exportVideo, type ExportOpts } from './lib/export';

const pool = new MediaPool();
const TRACKS: { kind: TrackKind; label: string; h: number }[] = [
  { kind: 'pip', label: '画中画', h: 42 },
  { kind: 'main', label: '主视频', h: 66 },
  { kind: 'text', label: '文本', h: 38 },
  { kind: 'audio', label: '音频', h: 46 },
];
type Tab = 'media' | 'edit' | 'visual' | 'audio' | 'transition' | 'text' | 'project';

export default function App() {
  const s = useEditor();
  const [tab, setTab] = useState<Tab>('media');
  const [busy, setBusy] = useState('');
  useEffect(() => { s.restore(); /* eslint-disable-next-line */ }, []);

  const importFiles = async (files: FileList | null) => {
    if (!files?.length) return;
    setBusy('正在导入素材…');
    const added: Asset[] = [];
    for (const f of Array.from(files)) {
      try { added.push(await probeAsset(f, f.name)); }
      catch (e) { s.say((e as Error).message); }
    }
    if (added.length) {
      s.addAssets(added);
      const firstVideo = added.find(a => a.kind === 'video' || a.kind === 'image');
      if (firstVideo && !useEditor.getState().clips.some(c => c.track === 'main')) s.addToTrack(firstVideo, 'main');
      else s.say(`已导入 ${added.length} 个素材，点 + 加到轨道`);
    }
    setBusy('');
  };
  const loadSamples = async () => {
    setBusy('正在生成示例素材…');
    try {
      const a = await makeSamples(); s.addAssets(a);
      const v = a.find(x => x.kind === 'video') ?? a[0];
      if (v && !useEditor.getState().clips.some(c => c.track === 'main')) s.addToTrack(v, 'main');
      const au = a.find(x => x.kind === 'audio'); if (au) s.addToTrack(au, 'audio');
      s.addText('欢迎使用网页版剪映');
    } catch (e) { s.say('示例生成失败：' + (e as Error).message); }
    setBusy('');
  };

  return (
    <div className="h-full flex flex-col bg-[#0b0c0e] overflow-hidden">
      <header className="flex items-center gap-2 px-3 h-14 shrink-0 bg-[#15171b] border-b border-[#23262d]">
        <Clapperboard className="text-[#00E5FF]" size={22} />
        <input aria-label="工程名" className="!min-h-0 !py-1 w-32 sm:w-48 font-semibold" value={s.name}
          onChange={e => s.set({ name: e.target.value })} onBlur={() => s.save()} />
        <div className="flex-1" />
        <button aria-label="撤销" className="p-2.5 rounded-lg hover:bg-[#23262d] disabled:opacity-30" disabled={!s.past.length} onClick={s.undo}><Undo2 size={20} /></button>
        <button aria-label="重做" className="p-2.5 rounded-lg hover:bg-[#23262d] disabled:opacity-30" disabled={!s.future.length} onClick={s.redo}><Redo2 size={20} /></button>
        <button className="ml-1 px-4 h-10 rounded-lg bg-[#fe2c55] font-semibold text-white" onClick={() => setTab('project')}>导出</button>
      </header>

      <div className="flex-1 min-h-0 flex flex-col lg:flex-row">
        <section className="flex flex-col min-h-0 lg:flex-1">
          <Preview />
          <Timeline />
        </section>
        <aside className="flex-1 min-h-0 lg:flex-none lg:w-[380px] lg:border-l border-t lg:border-t-0 border-[#23262d] bg-[#15171b] flex flex-col">
          <div className="overflow-y-auto no-scrollbar p-3 flex-1 min-h-0">
            {tab === 'media' && <MediaPanel importFiles={importFiles} loadSamples={loadSamples} busy={busy} />}
            {tab === 'edit' && <EditPanel />}
            {tab === 'visual' && <VisualPanel />}
            {tab === 'audio' && <AudioPanel />}
            {tab === 'transition' && <TransitionPanel />}
            {tab === 'text' && <TextPanel />}
            {tab === 'project' && <ProjectPanel />}
          </div>
          <nav className="grid grid-cols-7 border-t border-[#23262d] shrink-0" aria-label="工具栏">
            {([
              ['media', Film, '素材'], ['edit', Scissors, '剪辑'], ['visual', SlidersHorizontal, '画面'],
              ['audio', Gauge, '变速音频'], ['transition', ArrowLeftRight, '转场'], ['text', Type, '文本'],
              ['project', FolderOpen, '工程'],
            ] as [Tab, any, string][]).map(([k, Icon, label]) => (
              <button key={k} onClick={() => setTab(k)}
                className={`flex flex-col items-center justify-center gap-0.5 h-14 text-[11px] ${tab === k ? 'text-[#00E5FF]' : 'text-zinc-400'}`}>
                <Icon size={20} />{label}
              </button>
            ))}
          </nav>
        </aside>
      </div>
      {s.toast && <div className="fixed left-1/2 -translate-x-1/2 bottom-24 z-50 bg-black/85 border border-[#333842] px-4 py-2.5 rounded-full text-sm pointer-events-none">{s.toast}</div>}
      {busy && <div className="fixed inset-0 z-40 bg-black/50 flex items-center justify-center"><div className="bg-[#1d2026] px-5 py-4 rounded-2xl">{busy}</div></div>}
    </div>
  );
}

// ---------------- 预览 ----------------
function Preview() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const s = useEditor();
  const [bw, bh] = RATIO_SIZE[s.ratio];
  const pw = Math.round(bw * 540 / Math.min(bw, bh) / 2) * 2, ph = Math.round(bh * 540 / Math.min(bw, bh) / 2) * 2;

  useEffect(() => {
    let raf = 0; let last = performance.now();
    const loop = (now: number) => {
      const st = useEditor.getState(); const dt = (now - last) / 1000; last = now;
      let t = st.time;
      if (st.playing) {
        t += dt; const dur = st.duration();
        if (t >= dur) { t = dur; st.set({ playing: false }); }
        st.set({ time: t });
      }
      const cv = canvasRef.current;
      if (cv) {
        const frame = { clips: st.clips, assets: st.assets, blurFill: st.blurFill };
        syncMedia(frame, t, st.playing, pool);
        drawFrame(cv.getContext('2d')!, cv.width, cv.height, frame, t, pool);
      }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, []);

  const dur = s.duration();
  const step = (d: number) => s.set({ playing: false, time: Math.max(0, Math.min(dur, s.time + d / 30)) });
  return (
    <div className="flex flex-col items-center bg-black shrink-0 lg:flex-1 lg:justify-center min-h-0 py-2">
      <div className="relative h-[29vh] lg:h-[min(54vh,560px)]" style={{ aspectRatio: `${bw}/${bh}`, maxWidth: '94vw' }}>
        <canvas ref={canvasRef} width={pw} height={ph} className="w-full h-full bg-black rounded-sm" data-testid="preview" />
        {!s.clips.length && (
          <div className="absolute inset-0 flex flex-col items-center justify-center text-zinc-500 gap-2 text-sm">
            <Film size={36} /><span>导入素材或点「示例素材」开始</span>
          </div>
        )}
      </div>
      <div className="flex items-center gap-1 mt-1">
        <span className="text-sm tabular-nums text-zinc-300 mr-2">{fmtClock(s.time)} / {fmtClock(dur)}</span>
        <button aria-label="回到开头" className="p-2.5" onClick={() => s.set({ time: 0, playing: false })}><SkipBack size={20} /></button>
        <button aria-label="上一帧" className="p-2.5" onClick={() => step(-1)}><ChevronLeft size={22} /></button>
        <button aria-label={s.playing ? '暂停' : '播放'} data-testid="play"
          className="w-12 h-12 rounded-full bg-[#00E5FF] text-black flex items-center justify-center"
          onClick={() => { if (!s.playing && s.time >= dur - 0.01) s.set({ time: 0 }); s.set({ playing: !s.playing }); }}>
          {s.playing ? <Pause size={24} /> : <Play size={24} className="ml-0.5" />}
        </button>
        <button aria-label="下一帧" className="p-2.5" onClick={() => step(1)}><ChevronRight size={22} /></button>
        <button aria-label="到结尾" className="p-2.5" onClick={() => s.set({ time: dur, playing: false })}><SkipForward size={20} /></button>
        <span className="text-xs tabular-nums text-zinc-500 ml-2">{fmtTime(s.time)}</span>
      </div>
      <div className="flex items-center gap-1.5 pb-1 flex-wrap justify-center px-2">
        {(['9:16', '16:9', '1:1', '4:3'] as Ratio[]).map(r => (
          <button key={r} onClick={() => s.commit(() => ({ ratio: r }))}
            className={`px-3 h-9 rounded-full text-sm ${s.ratio === r ? 'bg-[#00E5FF] text-black font-semibold' : 'bg-[#1d2026] text-zinc-300'}`}>{r}</button>
        ))}
        <button onClick={() => s.commit(() => ({ blurFill: !s.blurFill }))}
          className={`px-3 h-9 rounded-full text-sm ${s.blurFill ? 'bg-[#00E5FF]/20 text-[#00E5FF] border border-[#00E5FF]' : 'bg-[#1d2026] text-zinc-300'}`}>
          背景模糊填充{s.blurFill ? '开' : '关'}
        </button>
      </div>
    </div>
  );
}

// ---------------- 时间轴：播放头居中，胶片移动（剪映式） ----------------
function Timeline() {
  const s = useEditor();
  const scrollRef = useRef<HTMLDivElement>(null);
  const programmatic = useRef(false);
  const pointers = useRef(new Map<number, number>());
  const pinch = useRef<{ d: number; px: number } | null>(null);
  const dur = Math.max(10, s.duration() + 2);
  const width = dur * s.pxPerSec;

  // 播放/外部改时间 -> 胶片移动到播放头居中
  useEffect(() => {
    const el = scrollRef.current; if (!el) return;
    const target = s.time * s.pxPerSec;
    if (Math.abs(el.scrollLeft - target) > 1.5) {
      programmatic.current = true; el.scrollLeft = target;
      requestAnimationFrame(() => { programmatic.current = false; });
    }
  }, [s.time, s.pxPerSec]);

  const onScroll = () => {
    const el = scrollRef.current; if (!el || programmatic.current) return;
    const t = el.scrollLeft / s.pxPerSec;
    if (Math.abs(t - s.time) > 0.001) s.set({ time: Math.min(t, Math.max(0, s.duration())), playing: false });
  };

  const pinchHandlers = {
    onPointerDown: (e: React.PointerEvent) => { pointers.current.set(e.pointerId, e.clientX); },
    onPointerMove: (e: React.PointerEvent) => {
      if (!pointers.current.has(e.pointerId)) return;
      pointers.current.set(e.pointerId, e.clientX);
      if (pointers.current.size === 2) {
        const [a, b] = [...pointers.current.values()]; const d = Math.abs(a - b);
        if (!pinch.current) pinch.current = { d, px: s.pxPerSec };
        else s.set({ pxPerSec: Math.max(14, Math.min(240, pinch.current.px * d / Math.max(20, pinch.current.d))) });
      }
    },
    onPointerUp: (e: React.PointerEvent) => { pointers.current.delete(e.pointerId); if (pointers.current.size < 2) pinch.current = null; },
    onPointerCancel: (e: React.PointerEvent) => { pointers.current.delete(e.pointerId); pinch.current = null; },
  };

  const tickStep = s.pxPerSec >= 90 ? 1 : s.pxPerSec >= 45 ? 2 : s.pxPerSec >= 22 ? 5 : 10;
  const ticks = useMemo(() => Array.from({ length: Math.floor(dur / tickStep) + 1 }, (_, i) => i * tickStep), [dur, tickStep]);

  return (
    <div className="shrink-0 bg-[#101215] border-t border-[#23262d]">
      <div className="flex items-center gap-2 px-3 h-11">
        <button className="px-3 h-9 rounded-lg bg-[#1d2026] text-sm flex items-center gap-1" onClick={() => s.splitAtPlayhead()}><Scissors size={16} />拆分</button>
        <button className="px-3 h-9 rounded-lg bg-[#1d2026] text-sm" onClick={s.packMain}>主轨相接</button>
        <div className="flex-1" />
        <span className="text-xs text-zinc-500">缩放</span>
        <input aria-label="时间轴缩放" type="range" min={14} max={240} value={s.pxPerSec}
          className="!w-28 sm:!w-40" onChange={e => s.set({ pxPerSec: +e.target.value })} />
      </div>
      <div className="relative">
        {/* 居中播放头 */}
        <div className="absolute left-1/2 top-0 bottom-0 w-[2px] bg-white z-20 pointer-events-none -translate-x-1/2">
          <div className="absolute -left-[5px] top-0 w-3 h-3 bg-white rotate-45 rounded-[2px]" />
        </div>
        <div ref={scrollRef} onScroll={onScroll} {...pinchHandlers} data-testid="timeline"
          className="tl-scroll overflow-x-auto overflow-y-hidden" style={{ touchAction: 'pan-x' }}>
          <div className="relative" style={{ width: `calc(50% + ${width}px + 50%)`, paddingLeft: '50%', paddingRight: '50%' }}>
            {/* 刻度尺 */}
            <div className="relative h-7 border-b border-[#23262d]" style={{ width }}>
              {ticks.map(t => (
                <span key={t} className="absolute top-0 text-[10px] text-zinc-500 tabular-nums" style={{ left: t * s.pxPerSec + 3 }}>
                  <span className="absolute left-[-3px] top-4 w-px h-2.5 bg-zinc-600" />{fmtClock(t)}
                </span>
              ))}
            </div>
            {TRACKS.map(tr => (
              <div key={tr.kind} className="relative border-b border-[#1b1e24] bg-[#121419]" style={{ width, height: tr.h }}>
                <span className="absolute left-1 top-1 z-10 text-[10px] px-1.5 py-0.5 rounded bg-black/60 text-zinc-400 pointer-events-none">{tr.label}</span>
                {s.clips.filter(c => c.track === tr.kind).map(c => <ClipEl key={c.id} clip={c} h={tr.h} />)}
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

function ClipEl({ clip: c, h }: { clip: Clip; h: number }) {
  const s = useEditor();
  const asset = s.assets.find(a => a.id === c.assetId);
  const selected = s.selectedId === c.id;
  const drag = useRef<{ mode: 'move' | 'l' | 'r'; x: number; orig: Clip } | null>(null);

  const down = (mode: 'move' | 'l' | 'r') => (e: React.PointerEvent) => {
    e.stopPropagation(); s.set({ selectedId: c.id }); s.pushHistory();
    drag.current = { mode, x: e.clientX, orig: JSON.parse(JSON.stringify(c)) };
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
  };
  const move = (e: React.PointerEvent) => {
    const d = drag.current; if (!d) return;
    const dt = (e.clientX - d.x) / s.pxPerSec; const o = d.orig;
    if (d.mode === 'move') s.updateClip(c.id, { start: Math.max(0, +(o.start + dt).toFixed(3)) }, false);
    else if (d.mode === 'r') {
      const maxDur = asset && asset.kind !== 'image' && !o.freeze ? (asset.duration - o.inPoint) / o.speed : 120;
      s.updateClip(c.id, { duration: Math.max(0.2, Math.min(maxDur, o.duration + dt)) }, false);
    } else {
      const nd = Math.max(0.2, o.duration - dt); const used = o.duration - nd;
      s.updateClip(c.id, {
        start: Math.max(0, o.start + used), duration: nd,
        inPoint: o.freeze || asset?.kind === 'image' ? o.inPoint : Math.max(0, o.inPoint + used * o.speed),
      }, false);
    }
  };
  const up = () => { drag.current = null; s.save(); };

  const thumbs = asset?.thumbs?.length ? asset.thumbs : asset?.thumb ? [asset.thumb] : [];
  return (
    <div data-testid="clip" data-clip-id={c.id}
      className={`clip-el absolute top-[3px] rounded-md overflow-hidden cursor-grab ${selected ? 'ring-2 ring-[#00E5FF] z-10' : 'ring-1 ring-black/60'}`}
      style={{ left: c.start * s.pxPerSec, width: Math.max(18, c.duration * s.pxPerSec), height: h - 6,
        background: c.track === 'text' ? '#3b2d5c' : c.track === 'audio' ? '#0d3a2e' : '#243447' }}
      onPointerDown={down('move')} onPointerMove={move} onPointerUp={up} onPointerCancel={up}>
      {c.track === 'main' || c.track === 'pip' ? (
        <div className="absolute inset-0 flex">
          {thumbs.length ? Array.from({ length: Math.max(1, Math.ceil(c.duration * s.pxPerSec / 64)) }).map((_, i) => (
            <img key={i} src={thumbs[i % thumbs.length]} alt="" draggable={false}
              className="h-full object-cover pointer-events-none" style={{ width: 64 }} />
          )) : <span className="text-[10px] p-1 truncate">{c.name}{asset?.missing ? '（缺原文件）' : ''}</span>}
        </div>
      ) : c.track === 'audio' ? (
        <Waveform asset={asset} clip={c} />
      ) : (
        <span className="absolute inset-0 px-2 flex items-center text-xs truncate pointer-events-none"><Type size={13} className="mr-1 shrink-0" />{c.text?.content}</span>
      )}
      {(c.track === 'main' || c.track === 'pip') && (
        <span className="absolute left-1 bottom-0.5 text-[10px] px-1 rounded bg-black/65 max-w-[90%] truncate pointer-events-none">
          {c.freeze ? '❄ ' : ''}{c.name}{c.speed !== 1 ? ` · ${c.speed}x` : ''}
        </span>
      )}
      <div aria-label="左裁剪" className="absolute left-0 top-0 bottom-0 w-4 z-10 cursor-ew-resize bg-gradient-to-r from-black/50 to-transparent"
        onPointerDown={down('l')} onPointerMove={move} onPointerUp={up} />
      <div aria-label="右裁剪" className="absolute right-0 top-0 bottom-0 w-4 z-10 cursor-ew-resize bg-gradient-to-l from-black/50 to-transparent"
        onPointerDown={down('r')} onPointerMove={move} onPointerUp={up} />
    </div>
  );
}

function Waveform({ asset, clip }: { asset?: Asset; clip: Clip }) {
  const w = asset?.waveform;
  if (!w?.length) return <span className="absolute inset-0 px-2 flex items-center text-[11px] truncate"><Music size={13} className="mr-1" />{clip.name}</span>;
  const from = asset!.duration ? clip.inPoint / asset!.duration : 0;
  const span = asset!.duration ? (clip.duration * clip.speed) / asset!.duration : 1;
  const slice = w.slice(Math.floor(from * w.length), Math.max(8, Math.floor((from + span) * w.length)));
  return (
    <svg className="absolute inset-0 w-full h-full pointer-events-none" preserveAspectRatio="none" viewBox={`0 0 ${slice.length} 100`}>
      {slice.map((v, i) => <rect key={i} x={i} y={50 - v * 46} width={0.7} height={Math.max(2, v * 92)} fill="#2ee6a8" opacity={0.85} />)}
    </svg>
  );
}

// ---------------- 面板 ----------------
const btn = 'px-3 min-h-[44px] rounded-xl bg-[#1d2026] text-sm flex items-center justify-center gap-1.5 active:bg-[#262a33] disabled:opacity-40';
const chip = (on: boolean) => `px-3 min-h-[40px] rounded-full text-sm ${on ? 'bg-[#00E5FF] text-black font-semibold' : 'bg-[#1d2026] text-zinc-300'}`;
function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return <div className="flex items-center gap-3 py-1"><span className="w-20 shrink-0 text-sm text-zinc-400">{label}</span><div className="flex-1 flex items-center gap-2 flex-wrap">{children}</div></div>;
}
function Slider({ label, value, min, max, step = 1, unit = '', onChange }: {
  label: string; value: number; min: number; max: number; step?: number; unit?: string; onChange: (v: number) => void;
}) {
  return <Row label={label}><input aria-label={label} type="range" min={min} max={max} step={step} value={value}
    onChange={e => onChange(+e.target.value)} /><span className="w-16 text-right text-sm tabular-nums">{value}{unit}</span></Row>;
}
const useSel = () => { const s = useEditor(); return { s, c: s.clips.find(x => x.id === s.selectedId) }; };
const NoSel = ({ text = '先在时间轴点选一个片段' }: { text?: string }) => <p className="text-zinc-500 text-sm py-6 text-center">{text}</p>;

function MediaPanel({ importFiles, loadSamples, busy }: { importFiles: (f: FileList | null) => void; loadSamples: () => void; busy: string }) {
  const s = useEditor();
  return (
    <div>
      <div className="flex gap-2 mb-3">
        <label className={`${btn} flex-1 !bg-[#00E5FF] text-black font-semibold cursor-pointer`}>
          <Upload size={18} />导入素材
          <input data-testid="file-input" type="file" multiple accept="video/*,image/*,audio/*,.mp4,.mov,.webm,.mp3,.wav,.m4a" className="hidden"
            onChange={e => { importFiles(e.target.files); e.target.value = ''; }} />
        </label>
        <button className={`${btn} flex-1`} disabled={!!busy} onClick={loadSamples}><Clapperboard size={18} />示例素材</button>
      </div>
      <p className="text-xs text-zinc-500 mb-3">支持 mp4/mov/webm、jpg/png/webp、mp3/wav/m4a。素材只存本机浏览器，不上传。</p>
      {!s.assets.length && <NoSel text="还没有素材，导入后点 + 加到轨道" />}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-2 gap-2">
        {s.assets.map(a => (
          <div key={a.id} className="rounded-xl overflow-hidden bg-[#1d2026]">
            <div className="h-20 bg-black flex items-center justify-center overflow-hidden">
              {a.thumb ? <img src={a.thumb} alt="" className="w-full h-full object-cover" />
                : a.kind === 'audio' ? <AudioLines className="text-emerald-400" size={30} /> : <ImageIcon className="text-zinc-500" size={30} />}
            </div>
            <div className="p-2">
              <p className="text-xs truncate" title={a.name}>{a.name}{a.missing ? '（缺原文件）' : ''}</p>
              <p className="text-[11px] text-zinc-500">{a.kind === 'video' ? '视频' : a.kind === 'image' ? '图片' : '音频'} · {fmtClock(a.duration)}</p>
              <div className="flex gap-1 mt-1.5">
                {a.kind !== 'audio' && <button className="flex-1 h-9 rounded-lg bg-[#00E5FF]/15 text-[#00E5FF] text-xs" onClick={() => s.addToTrack(a, 'main')}>+主轨</button>}
                {a.kind !== 'audio' && <button className="flex-1 h-9 rounded-lg bg-[#262a33] text-xs" onClick={() => s.addToTrack(a, 'pip')}>+画中画</button>}
                {a.kind !== 'image' && <button className="flex-1 h-9 rounded-lg bg-[#262a33] text-xs" onClick={() => s.addToTrack(a, 'audio')}>+音频</button>}
              </div>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

function EditPanel() {
  const { s, c } = useSel();
  if (!c) return <NoSel />;
  return (
    <div>
      <p className="text-sm mb-2 truncate">已选：{c.name} · {fmtTime(c.start)} 起 · {c.duration.toFixed(2)}s</p>
      <div className="grid grid-cols-3 gap-2">
        <button className={btn} onClick={s.splitAtPlayhead}><Scissors size={17} />拆分</button>
        <button className={btn} onClick={() => s.duplicate(c.id)}><Copy size={17} />复制</button>
        <button className={`${btn} !text-red-400`} onClick={() => s.removeClip(c.id)}><Trash2 size={17} />删除</button>
        {(c.track === 'main' || c.track === 'pip') && <>
          <button className={btn} onClick={() => s.freeze(c.id)}><Snowflake size={17} />定格</button>
          <button className={btn} onClick={() => s.extractAudio(c.id)}><AudioLines size={17} />提取音频</button>
        </>}
        {c.track === 'main' && <>
          <button className={btn} onClick={() => s.moveMain(c.id, -1)}><ChevronLeft size={17} />前移</button>
          <button className={btn} onClick={() => s.moveMain(c.id, 1)}>后移<ChevronRight size={17} /></button>
        </>}
      </div>
      <p className="text-xs text-zinc-500 mt-3">拖动片段移动位置，拖左右边缘裁剪时长；主轨用前移/后移换顺序（自动首尾相接）。</p>
      <Slider label="起始时间" value={+c.start.toFixed(2)} min={0} max={Math.max(10, s.duration())} step={0.05} unit="s"
        onChange={v => s.updateClip(c.id, { start: v })} />
      <Slider label="时长" value={+c.duration.toFixed(2)} min={0.2} max={60} step={0.05} unit="s"
        onChange={v => s.updateClip(c.id, { duration: v })} />
    </div>
  );
}

function VisualPanel() {
  const { s, c } = useSel();
  if (!c || c.track === 'audio' || c.track === 'text') return <NoSel text="点选主视频或画中画片段后调画面" />;
  const tr = c.transform, ad = c.adjust;
  const setTr = (p: Partial<typeof tr>) => s.updateClip(c.id, { transform: { ...tr, ...p } });
  const setAd = (p: Partial<typeof ad>) => s.updateClip(c.id, { adjust: { ...ad, ...p } });
  const filters: [FilterPreset, string][] = [['none', '原图'], ['retro', '复古'], ['bw', '黑白'], ['warm', '暖色'], ['cool', '冷色'], ['cinema', '电影感']];
  return (
    <div>
      <Row label="滤镜">{filters.map(([k, label]) => (
        <button key={k} className={chip(c.filter === k)} onClick={() => s.updateClip(c.id, { filter: k })}>{label}</button>))}</Row>
      <Slider label="缩放" value={tr.scale} min={10} max={300} unit="%" onChange={v => setTr({ scale: v })} />
      <Slider label="左右位移" value={tr.x} min={-60} max={60} unit="%" onChange={v => setTr({ x: v })} />
      <Slider label="上下位移" value={tr.y} min={-60} max={60} unit="%" onChange={v => setTr({ y: v })} />
      <Slider label="旋转" value={tr.rotation} min={-180} max={180} unit="°" onChange={v => setTr({ rotation: v })} />
      <Row label="翻转/旋转">
        <button className={btn} onClick={() => setTr({ flipH: !tr.flipH })}><FlipHorizontal2 size={17} />水平</button>
        <button className={btn} onClick={() => setTr({ flipV: !tr.flipV })}><FlipVertical2 size={17} />垂直</button>
        <button className={btn} onClick={() => setTr({ rotation: (tr.rotation + 90) % 360 })}><RotateCw size={17} />90°</button>
      </Row>
      <div className="border-t border-[#23262d] mt-2 pt-1">
        <Slider label="亮度" value={ad.brightness} min={30} max={180} unit="%" onChange={v => setAd({ brightness: v })} />
        <Slider label="对比度" value={ad.contrast} min={30} max={180} unit="%" onChange={v => setAd({ contrast: v })} />
        <Slider label="饱和度" value={ad.saturation} min={0} max={220} unit="%" onChange={v => setAd({ saturation: v })} />
        <Slider label="色温" value={ad.temperature} min={-60} max={60} onChange={v => setAd({ temperature: v })} />
        <Slider label="暗角" value={ad.vignette} min={0} max={100} onChange={v => setAd({ vignette: v })} />
        <Slider label="模糊" value={ad.blur} min={0} max={20} unit="px" onChange={v => setAd({ blur: v })} />
      </div>
    </div>
  );
}

function AudioPanel() {
  const { s, c } = useSel();
  if (!c || c.track === 'text') return <NoSel text="点选视频/音频片段后调变速和声音" />;
  const setSpeed = (v: number) => {
    const asset = s.assets.find(a => a.id === c.assetId);
    const srcLen = c.duration * c.speed;
    s.updateClip(c.id, { speed: v, duration: asset?.kind === 'image' || c.freeze ? c.duration : Math.max(0.2, srcLen / v) });
  };
  return (
    <div>
      <Row label="变速">{[0.2, 0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4].map(v => (
        <button key={v} className={chip(c.speed === v)} onClick={() => setSpeed(v)}>{v}x</button>))}</Row>
      <Slider label="速度微调" value={c.speed} min={0.2} max={4} step={0.05} unit="x" onChange={setSpeed} />
      <Slider label="音量" value={Math.round(c.volume * 100)} min={0} max={200} unit="%"
        onChange={v => s.updateClip(c.id, { volume: v / 100 })} />
      <Row label="静音">
        <button className={btn} onClick={() => s.updateClip(c.id, { muted: !c.muted })}>
          {c.muted ? <VolumeX size={17} /> : <Volume2 size={17} />}{c.muted ? '已静音，点恢复' : '静音'}
        </button>
      </Row>
      <Slider label="淡入" value={c.fadeIn} min={0} max={5} step={0.1} unit="s" onChange={v => s.updateClip(c.id, { fadeIn: v })} />
      <Slider label="淡出" value={c.fadeOut} min={0} max={5} step={0.1} unit="s" onChange={v => s.updateClip(c.id, { fadeOut: v })} />
      <p className="text-xs text-zinc-500">预览音量上限 100%，100% 以上在导出混音时生效。</p>
    </div>
  );
}

function TransitionPanel() {
  const { s, c } = useSel();
  if (!c || c.track !== 'main') return <NoSel text="点选主视频轨片段，给它和上一段之间加转场" />;
  const types: [TransitionType, string][] = [
    ['none', '无'], ['dissolve', '叠化'], ['flash-black', '闪黑'], ['flash-white', '闪白'],
    ['slide-left', '左滑'], ['slide-right', '右滑'], ['zoom', '缩放'], ['blur', '模糊'],
  ];
  return (
    <div>
      <p className="text-sm text-zinc-400 mb-2">转场加在「{c.name}」开头，与上一段衔接（第一段无上一段时不显示）。</p>
      <Row label="转场">{types.map(([k, label]) => (
        <button key={k} className={chip(c.transitionIn.type === k)}
          onClick={() => s.updateClip(c.id, { transitionIn: { ...c.transitionIn, type: k } })}>{label}</button>))}</Row>
      <Slider label="转场时长" value={c.transitionIn.duration} min={0.1} max={2} step={0.1} unit="s"
        onChange={v => s.updateClip(c.id, { transitionIn: { ...c.transitionIn, duration: v } })} />
    </div>
  );
}

function TextPanel() {
  const { s, c } = useSel();
  const importSub = async (f: File | undefined) => {
    if (!f) return;
    const text = await f.text();
    const clips = /\.lrc$/i.test(f.name) ? parseLrc(text) : parseSrt(text);
    if (!clips.length) { s.say('没解析到字幕，检查文件格式'); return; }
    s.commit(() => ({ clips: [...useEditor.getState().clips, ...clips], selectedId: clips[0].id }));
    s.say(`已导入 ${clips.length} 条字幕`);
  };
  return (
    <div>
      <div className="flex gap-2 mb-2">
        <button className={`${btn} flex-1 !bg-[#00E5FF] text-black font-semibold`} onClick={() => s.addText()}><Plus size={17} />添加字幕</button>
        <label className={`${btn} flex-1 cursor-pointer`}><Upload size={17} />导入 SRT/LRC
          <input data-testid="sub-input" type="file" accept=".srt,.lrc" className="hidden"
            onChange={e => { importSub(e.target.files?.[0]); e.target.value = ''; }} /></label>
      </div>
      <div className="flex gap-2 mb-3">
        <button className={`${btn} flex-1`} onClick={() => download(new Blob([toSrt(s.clips)], { type: 'text/plain' }), '字幕.srt')}><Download size={16} />导出 SRT</button>
        <button className={`${btn} flex-1`} onClick={() => download(new Blob([toLrc(s.clips)], { type: 'text/plain' }), '歌词.lrc')}><Download size={16} />导出 LRC</button>
      </div>
      {(!c || c.track !== 'text' || !c.text) ? <NoSel text="点选文本轨字幕后编辑样式" /> : (() => {
        const t = c.text;
        const setT = (p: Partial<typeof t>) => s.updateClip(c.id, { text: { ...t, ...p }, name: (p.content ?? t.content).slice(0, 12) });
        return (
          <div>
            <textarea aria-label="字幕内容" className="w-full mb-1" rows={2} value={t.content}
              onChange={e => setT({ content: e.target.value })} />
            <Slider label="字号" value={t.fontSize} min={16} max={110} onChange={v => setT({ fontSize: v })} />
            <Row label="文字颜色"><input aria-label="文字颜色" type="color" value={t.color} onChange={e => setT({ color: e.target.value })} />
              {['#ffffff', '#ffe600', '#00E5FF', '#fe2c55', '#000000'].map(col => (
                <button key={col} aria-label={col} className="w-9 h-9 rounded-full border border-zinc-600" style={{ background: col }} onClick={() => setT({ color: col })} />))}</Row>
            <Row label="描边"><input aria-label="描边颜色" type="color" value={t.strokeColor} onChange={e => setT({ strokeColor: e.target.value })} /></Row>
            <Slider label="描边宽度" value={t.strokeWidth} min={0} max={14} onChange={v => setT({ strokeWidth: v })} />
            <Row label="背景框"><input aria-label="背景框颜色" type="color" value={t.bgColor} onChange={e => setT({ bgColor: e.target.value })} /></Row>
            <Slider label="背景透明" value={Math.round(t.bgOpacity * 100)} min={0} max={100} unit="%" onChange={v => setT({ bgOpacity: v / 100 })} />
            <Row label="阴影/对齐">
              <button className={chip(t.shadow)} onClick={() => setT({ shadow: !t.shadow })}>阴影</button>
              {(['left', 'center', 'right'] as const).map(a => (
                <button key={a} className={chip(t.align === a)} onClick={() => setT({ align: a })}>{a === 'left' ? '左' : a === 'center' ? '中' : '右'}</button>))}
            </Row>
            <Slider label="左右位置" value={t.x} min={5} max={95} unit="%" onChange={v => setT({ x: v })} />
            <Slider label="上下位置" value={t.y} min={5} max={95} unit="%" onChange={v => setT({ y: v })} />
            <button className={`${btn} w-full !text-red-400 mt-1`} onClick={() => s.removeClip(c.id)}><Trash2 size={16} />删除这条字幕</button>
          </div>
        );
      })()}
    </div>
  );
}

function ProjectPanel() {
  const s = useEditor();
  const [height, setHeight] = useState<720 | 1080>(1080);
  const [fps, setFps] = useState<24 | 30 | 60>(30);
  const [progress, setProgress] = useState(-1);
  const [label, setLabel] = useState('');
  const [result, setResult] = useState<{ url: string; name: string; note: string } | null>(null);
  const cancel = useRef(false);

  const doExport = async () => {
    cancel.current = false; setResult(null); setProgress(0); setLabel('准备中…');
    try {
      const st = { clips: s.clips, assets: s.assets, blurFill: s.blurFill, ratio: s.ratio };
      const opts: ExportOpts = { height, fps };
      const r = await exportVideo(st, s.duration(), opts,
        (p, l) => { setProgress(p); setLabel(l); }, () => cancel.current);
      const name = `${s.name || 'web-jianying'}.${r.ext}`;
      setResult({ url: URL.createObjectURL(r.blob), name, note: `${r.note} · ${(r.blob.size / 1048576).toFixed(2)} MB` });
      download(r.blob, name);
      s.say('导出完成，已开始下载');
    } catch (e) { s.say((e as Error).message); }
    setProgress(-1);
  };
  const importProject = async (f: File | undefined) => {
    if (!f) return;
    try {
      const d = JSON.parse(await f.text());
      if (d.version !== 1 || !Array.isArray(d.clips)) throw new Error('不是有效的工程 JSON');
      await s.loadDraft(d); s.say('工程已导入（原素材在本机时自动恢复）');
    } catch (e) { s.say('导入失败：' + (e as Error).message); }
  };
  return (
    <div>
      <p className="text-sm text-zinc-400 mb-2">草稿自动保存在本机浏览器（IndexedDB），刷新不丢失。导出全在本地渲染，不上传视频。</p>
      <div className="flex gap-2 mb-3">
        <button className={`${btn} flex-1`} onClick={() => download(
          new Blob([JSON.stringify(s.toDraft(), null, 2)], { type: 'application/json' }), 'draft_content.json')}>
          <Download size={16} />导出工程 JSON</button>
        <label className={`${btn} flex-1 cursor-pointer`}><Upload size={16} />导入工程
          <input type="file" accept=".json,application/json" className="hidden"
            onChange={e => { importProject(e.target.files?.[0]); e.target.value = ''; }} /></label>
      </div>
      <Row label="分辨率">{([720, 1080] as const).map(h => (
        <button key={h} className={chip(height === h)} onClick={() => setHeight(h)}>{h}p</button>))}</Row>
      <Row label="帧率">{([24, 30, 60] as const).map(f => (
        <button key={f} className={chip(fps === f)} onClick={() => setFps(f)}>{f}fps</button>))}</Row>
      {progress < 0 ? (
        <button data-testid="export" className="w-full min-h-[52px] rounded-xl bg-[#fe2c55] text-white font-semibold text-base mt-2 disabled:opacity-40"
          disabled={!s.clips.length} onClick={doExport}>导出视频（MP4 优先）</button>
      ) : (
        <div className="mt-2">
          <div className="h-3 rounded-full bg-[#262a33] overflow-hidden">
            <div className="h-full bg-[#00E5FF] transition-all" style={{ width: `${Math.round(progress * 100)}%` }} />
          </div>
          <div className="flex items-center justify-between mt-2">
            <span className="text-sm text-zinc-400">{label} {Math.round(progress * 100)}%</span>
            <button className={btn} onClick={() => { cancel.current = true; }}>取消</button>
          </div>
        </div>
      )}
      {result && (
        <div className="mt-3 p-3 rounded-xl bg-[#0d3a2e]/60 border border-emerald-800">
          <p className="text-sm mb-2">{result.note}</p>
          <a href={result.url} download={result.name} className="inline-flex items-center gap-1.5 px-4 min-h-[44px] rounded-xl bg-emerald-500 text-black font-semibold">
            <Download size={17} />下载 {result.name}</a>
          <p className="text-xs text-zinc-400 mt-2">iPhone 上若没自动保存，点上面下载后在「文件」里长按存到照片。</p>
        </div>
      )}
      <button className={`${btn} w-full mt-3 !text-red-400`} onClick={() => {
        if (confirm('清空当前工程？素材文件仍在本机，可重新添加。'))
          s.commit(() => ({ clips: [], selectedId: null, time: 0 }));
      }}><Trash2 size={16} />清空时间轴</button>
      <p className="text-xs text-zinc-600 mt-3 flex items-center gap-1"><Layers size={13} />纯前端 · 零成本 · 无 AI 功能 · 无云端素材库</p>
    </div>
  );
}
