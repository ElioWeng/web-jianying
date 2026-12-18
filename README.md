# 网页版剪映（全基础功能版）

纯前端、零成本、无 AI 功能的本地视频剪辑 PWA。素材和草稿只存在浏览器本地（IndexedDB），不上传。

技术栈：React 19 + TypeScript + Vite + Tailwind CSS + Zustand + lucide-react。

功能：素材导入（视频/图片/音频）、主视频/画中画/文本/音频多轨、播放头居中胶片移动、
拆分/复制/删除/定格/裁剪/排序/提取音频、撤销重做、缩略图抽帧、音频波形、
变速 0.2x–4x、音量/静音/淡入淡出、转场、滤镜与调色、画面变换、
手动字幕 + SRT/LRC 导入导出、工程 JSON（draft_content.json）导入导出、
本地导出 MP4（WebCodecs H.264，AAC 视浏览器支持）/ WebM 回退，可选 720p/1080p、24/30/60fps。

本地运行：`npm install && npm run dev`
构建：`npm run build`（GitHub Pages 子路径构建：`PAGES_BASE=/web-jianying/ npm run build`）
