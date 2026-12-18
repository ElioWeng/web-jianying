// draft_content.json 风格的工程数据结构（纯本地，无 AI、无云端）
export type TrackKind = 'main' | 'pip' | 'text' | 'audio';
export type AssetKind = 'video' | 'image' | 'audio';
export type Ratio = '9:16' | '16:9' | '1:1' | '4:3';
export type TransitionType = 'none' | 'dissolve' | 'flash-black' | 'flash-white' | 'slide-left' | 'slide-right' | 'zoom' | 'blur';
export type FilterPreset = 'none' | 'retro' | 'bw' | 'warm' | 'cool' | 'cinema';

export interface Asset {
  id: string; name: string; kind: AssetKind;
  duration: number; width: number; height: number;
  url?: string;            // 运行时 objectURL，不进工程 JSON
  thumb?: string;          // dataURL 缩略图
  thumbs?: string[];       // 胶片抽帧
  waveform?: number[];     // 0..1 峰值
  missing?: boolean;       // 工程导入后本地没有原文件
}

export interface Adjust { brightness: number; contrast: number; saturation: number; temperature: number; vignette: number; blur: number }
export interface Transform { scale: number; x: number; y: number; rotation: number; flipH: boolean; flipV: boolean }
export interface TextStyle {
  content: string; fontSize: number; color: string;
  strokeColor: string; strokeWidth: number;
  bgColor: string; bgOpacity: number;
  shadow: boolean; x: number; y: number; align: 'left' | 'center' | 'right';
}

export interface Clip {
  id: string; track: TrackKind; assetId?: string; name: string;
  start: number;        // 时间轴起始秒
  duration: number;     // 时间轴时长秒
  inPoint: number;      // 素材入点秒
  speed: number;        // 0.2 - 4
  volume: number;       // 0 - 2
  muted: boolean; fadeIn: number; fadeOut: number;
  freeze?: boolean;
  transitionIn: { type: TransitionType; duration: number };
  filter: FilterPreset; adjust: Adjust; transform: Transform;
  text?: TextStyle;
}

export interface Draft {
  version: 1; name: string; ratio: Ratio; blurFill: boolean;
  assets: Omit<Asset, 'url'>[]; clips: Clip[]; updatedAt: number;
}

export const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
export const defaultAdjust = (): Adjust => ({ brightness: 100, contrast: 100, saturation: 100, temperature: 0, vignette: 0, blur: 0 });
export const defaultTransform = (): Transform => ({ scale: 100, x: 0, y: 0, rotation: 0, flipH: false, flipV: false });
export const defaultText = (content = '双击编辑字幕'): TextStyle => ({
  content, fontSize: 42, color: '#ffffff', strokeColor: '#000000', strokeWidth: 4,
  bgColor: '#000000', bgOpacity: 0, shadow: true, x: 50, y: 82, align: 'center',
});
export function makeClip(p: Partial<Clip> & { track: TrackKind; name: string }): Clip {
  return {
    id: uid(), start: 0, duration: 3, inPoint: 0, speed: 1, volume: 1, muted: false,
    fadeIn: 0, fadeOut: 0, transitionIn: { type: 'none', duration: 0.5 },
    filter: 'none', adjust: defaultAdjust(), transform: defaultTransform(), ...p,
  };
}
export const RATIO_SIZE: Record<Ratio, [number, number]> = {
  '9:16': [1080, 1920], '16:9': [1920, 1080], '1:1': [1080, 1080], '4:3': [1440, 1080],
};
export const fmtTime = (s: number) => {
  s = Math.max(0, s); const m = Math.floor(s / 60), sec = Math.floor(s % 60), f = Math.floor((s % 1) * 30);
  return `${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}.${String(f).padStart(2, '0')}`;
};
export const fmtClock = (s: number) => {
  s = Math.max(0, Math.round(s)); return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
};
