# YouTube 中文字幕

Chrome 浏览器扩展，自动将 YouTube 英文字幕实时翻译为中文，叠加显示在视频上。

Chrome extension that automatically translates YouTube English subtitles into Chinese in real time. Free, no API key required.

## 功能

- 自动检测英文字幕并翻译为中文
- 字幕实时同步，与视频进度保持一致
- 支持 YouTube SPA 导航（切换视频无需刷新页面）
- 广告切换时自动取消上一个翻译任务，避免请求过多
- 遇到限速（429）自动退避重试
- 弹窗可随时开关字幕

## 安装方法

### 方法一：手动加载（无需上架商店）

1. 下载或克隆本仓库
   ```bash
   git clone https://github.com/chichi1230/youtube-zh-subtitle.git
   ```
2. 打开 Chrome，地址栏输入 `chrome://extensions/`
3. 右上角开启 **开发者模式**
4. 点击 **加载已解压的扩展程序**，选择项目文件夹

### 方法二：Chrome Web Store

（待发布）

## 使用说明

1. 打开任意 YouTube 视频
2. 扩展会自动加载英文字幕并翻译，稍等片刻后中文字幕出现在视频底部
3. 点击浏览器右上角扩展图标可查看状态或关闭字幕

**注意：仅对有英文字幕的视频有效**（手动上传或自动生成的字幕均可）。

## 技术说明

- 从 YouTube 内部 `ytInitialPlayerResponse` 提取字幕数据
- 使用 Google Translate 非官方接口进行翻译（免费，无需 API Key）
- 翻译按批次进行，每批间隔 300ms，遇到限速自动指数退避重试

## 免责声明

本项目使用的翻译接口（`translate.googleapis.com`）为 Google Translate 非官方接口，未经 Google 官方授权，仅供个人学习使用。请勿将本工具用于商业用途。

## License

[MIT](LICENSE)
