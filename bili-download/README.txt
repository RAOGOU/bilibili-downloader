bilibili downloader 1.3.0 · Chrome / Edge

更新
用压缩包内 bili-download 的文件覆盖原扩展文件夹，在 chrome://extensions/ 或 edge://extensions/ 重新加载扩展，然后刷新 B 站视频页。

首次安装
解压 ZIP。在浏览器扩展管理页开启「开发者模式」，选择「加载已解压的扩展程序」，选中含 manifest.json 的 bili-download 文件夹。

使用
在普通投稿页点击扩展图标，在侧栏选择画质及所需视频分段。在「选择保存目录」中设好目录后，点击「保存 MP4」；同名文件会自动编号。目录会记住，浏览器在权限失效时可能要求重新授权。下载及合并期间请保持侧栏打开。
「总文件大小」在下载前显示媒体轨道合计，保存后显示最终 MP4 的大小。下载速度每秒更新，以 MB/s 显示。
音视频同时下载。CDN 支持分段时，视频最多 6 路、音频最多 2 路；单文件视频最多 8 路。CDN 拒绝分段时自动使用兼容方式。实际速率受线路与 CDN 限制。
音视频在本机无重编码合并。Mediabunny 1.66.5 的许可证见 vendor/LICENSE-Mediabunny.txt。
对应源代码 https://github.com/Vanilagy/mediabunny/tree/52ca0157194bad6ae3f2a4238cf7cffaa7b8449a
