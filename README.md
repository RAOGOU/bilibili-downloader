# bilibili downloader

在 Chrome 或 Microsoft Edge 的侧栏保存 B 站普通投稿为 MP4。支持分段和画质选择、音视频并行下载、实时速度、文件大小和记住保存目录。

## 安装

1. 下载并解压 [v1.3.0 安装包](bilibili-downloader-v1.3.0.zip)。
2. 打开 `chrome://extensions/` 或 `edge://extensions/`，开启开发者模式。
3. 点击「加载已解压的扩展程序」，选择包含 `manifest.json` 的 `bili-download` 文件夹。
4. 打开 B 站视频，点击扩展图标，在侧栏选择画质和保存目录，然后点击「保存 MP4」。

## 源码与资源

扩展源码位于 [bili-download](bili-download)，可以直接加载，无需构建。音视频使用 Mediabunny 在本地无重编码合并。[Mediabunny 许可证](bili-download/vendor/LICENSE-Mediabunny.txt) · [对应源码](https://github.com/Vanilagy/mediabunny/tree/52ca0157194bad6ae3f2a4238cf7cffaa7b8449a)

这是独立扩展。图标来自哔哩哔哩的 App Store 页面。[图标来源](https://apps.apple.com/cn/app/id736536022)
