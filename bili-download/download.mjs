import { availableFormats, downloadTrack, getStreams, getTrackSize, getVideo, parseVideoUrl,
  suggestedName, usePageReferrer } from './bilibili.mjs';
import { mergeMp4 } from './mux.mjs';
import { downloadFromPage } from './page-transfer.mjs';
import { createUniqueFile, loadDirectory, rememberDirectory } from './destination.mjs';

const ui = Object.fromEntries(['part', 'quality', 'title', 'save', 'reload', 'cancel', 'progress', 'status',
  'directory', 'directory-name', 'speed', 'size']
  .map((id) => [id, document.getElementById(id)]));
const query = new URLSearchParams(location.search);
const legacy = query.has('source');
const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
const video = legacy ? parseVideoUrl(`https://www.bilibili.com/video/${query.get('id')}?p=${encodeURIComponent(query.get('part') || '')}`) :
  (tab?.url ? parseVideoUrl(tab.url) : null);
const source = legacy ? Number(query.get('source')) : tab?.id;
if (video) video.source = source;
let metadata;
let formats = [];
let formatsCid;
let activeDownload;
let loading = false;
let choosingDirectory = false;
let directory = await loadDirectory().catch(() => undefined);
let sizeRequest;

let pendingNavigation = false;

function followTab() {
  if (activeDownload || choosingDirectory) pendingNavigation = true;
  else location.reload();
}
if (!legacy) {
  chrome.tabs.onActivated.addListener((info) => {
    if (info.windowId === tab?.windowId && info.tabId !== source) followTab();
  });
  chrome.tabs.onUpdated.addListener((id, change) => {
    if (id === source && change.url && change.url !== tab.url) followTab();
  });
}

function status(message, error = false) {
  if (ui.status.textContent !== message) ui.status.textContent = message;
  ui.status.toggleAttribute('data-error', error);
}

function updateControls() {
  const busy = loading || Boolean(activeDownload) || choosingDirectory;
  ui.part.disabled = busy || !metadata;
  ui.quality.disabled = busy || !formats.length;
  ui.save.disabled = busy || !formats.length;
  ui.reload.disabled = busy || !video;
  ui.cancel.hidden = !activeDownload;
  ui.directory.disabled = busy;
  ui.directory.textContent = directory ? '更改保存目录' : '选择保存目录';
  ui['directory-name'].textContent = directory?.name || '未选择';
  ui['directory-name'].title = directory?.name || '';
  if (pendingNavigation && !busy) location.reload();
}

function currentPart() {
  return metadata.pages.find((part) => String(part.cid) === ui.part.value);
}

const megabytes = (bytes) => `${(bytes / 1e6).toFixed(2)} MB`;

async function showSize() {
  sizeRequest?.abort();
  const format = formats.find((item) => String(item.id) === ui.quality.value);
  if (!format) { ui.size.textContent = '—'; return; }
  const controller = new AbortController();
  sizeRequest = controller;
  ui.size.textContent = '正在查询…';
  try {
    const sizes = await Promise.all([format.video, ...(format.audio ? [format.audio] : [])]
      .map((urls) => getTrackSize(urls, controller.signal)));
    if (!controller.signal.aborted) ui.size.textContent = sizes.every(Boolean)
      ? `约 ${megabytes(sizes.reduce((sum, size) => sum + size, 0))}` : '下载时获取';
  } catch {
    if (!controller.signal.aborted) ui.size.textContent = '下载时获取';
  } finally {
    if (sizeRequest === controller) sizeRequest = undefined;
  }
}

async function chooseDirectory() {
  const selected = await window.showDirectoryPicker({ mode: 'readwrite', id: 'bilibili-downloads',
    ...(directory ? { startIn: directory } : {}) });
  directory = selected;
  await rememberDirectory(directory);
  return directory;
}

async function loadFormats(fresh = false) {
  loading = true;
  updateControls();
  const selectedQuality = ui.quality.value;
  const previousFormats = fresh && metadata && currentPart().cid === formatsCid ? formats : [];
  formats = [];
  ui.quality.replaceChildren();
  void showSize();
  try {
    if (!metadata) {
      status('正在读取视频信息…');
      await usePageReferrer(video.id);
      const result = await getVideo(video);
      if (!result.pages?.length) throw new Error('该视频没有可用分 P。');
      metadata = result;
      ui.title.textContent = metadata.title;
      document.getElementById('part-field').hidden = metadata.pages.length === 1;
      ui.part.replaceChildren(...metadata.pages.map((part) => new Option(
        `${part.part?.trim() || metadata.title} · 第 ${part.page} 段`, part.cid)));
      const page = metadata.pages.find((part) => part.page === video.part) ?? metadata.pages[0];
      ui.part.value = String(page.cid);
    }
    status('正在读取可用画质…');
    const cid = currentPart().cid;
    let refreshed = [];
    let refreshFailed = false;
    try {
      refreshed = availableFormats(await getStreams(video, cid, fresh,
        Math.max(120, ...previousFormats.map((item) => item.id))));
    } catch (error) {
      if (!previousFormats.length) throw error;
      refreshFailed = true;
    }
    const byQuality = new Map(previousFormats.map((item) => [item.id, item]));
    for (const item of refreshed) byQuality.set(item.id, item);
    formats = [...byQuality.values()].sort((a, b) => b.id - a.id);
    formatsCid = cid;
    if (!formats.length) throw new Error('B 站没有为该分 P 返回可保存的 MP4 音视频。');
    ui.quality.replaceChildren(...formats.map((format) => new Option(
      format.codec ? `${format.label} · ${format.codec}` : format.label, format.id
    )));
    if (formats.some((format) => String(format.id) === selectedQuality)) ui.quality.value = selectedQuality;
    void showSize();
    const keptPrevious = refreshed.length < formats.length;
    status(refreshFailed || keptPrevious
      ? '保留了原分 P 已识别的画质。若原地址失效，请在视频播放器选择该画质后刷新侧栏。'
      : '下载期间请保持侧栏打开。');
  } catch (error) {
    if (!metadata) ui.title.textContent = video.id;
    status(error.name === 'TimeoutError' ? '连接 B 站超时，请重试。' : error.message, true);
  } finally {
    loading = false;
    updateControls();
  }
}

async function save() {
  if (activeDownload || loading || choosingDirectory) return;
  const format = formats.find((item) => String(item.id) === ui.quality.value);
  if (!format) return;
  const filename = suggestedName(metadata.title, currentPart(), metadata.pages.length, format);
  const controller = new AbortController();
  const { signal } = controller;
  sizeRequest?.abort();
  if (ui.size.textContent === '正在查询…') ui.size.textContent = '下载时获取';
  activeDownload = controller;
  ui.cancel.disabled = false;
  updateControls();
  let file;
  let handle;
  let target;
  let speedTimer;
  try {
    try {
      target = directory;
      if (!target) target = await chooseDirectory();
      else if (await target.requestPermission({ mode: 'readwrite' }) !== 'granted') {
        throw new Error('请点击「更改保存目录」并授权写入。');
      }
    } catch (error) {
      if (error.name === 'AbortError') {
        status('已取消保存。');
        return;
      }
      throw error;
    }
    const transfers = new AbortController();
    const dataSignal = AbortSignal.any([signal, transfers.signal, AbortSignal.timeout(30 * 60 * 1000)]);
    let refreshRequest;
    const progress = { video: [0, 0], ...(format.audio ? { audio: [0, 0] } : {}) };
    let nextUpdate = 0;
    let traffic = 0;
    let lastTraffic = 0;
    let lastSample = performance.now();
    ui.speed.textContent = '0.00 MB/s';
    speedTimer = window.setInterval(() => {
      const now = performance.now();
      ui.speed.textContent = `${((traffic - lastTraffic) / (now - lastSample) / 1000).toFixed(2)} MB/s`;
      lastTraffic = traffic;
      lastSample = now;
    }, 1000);
    ui.progress.hidden = false;
    ui.progress.removeAttribute('value');
    status('正在下载媒体…');
    async function fetchTrack(kind, label) {
      const urls = format[kind];
      const errors = new Set();
      const lanes = kind === 'video' ? (format.audio ? 6 : 8) : 2;
      const report = (bytes, total) => {
        traffic += Math.max(0, bytes - progress[kind][0]);
        progress[kind] = [bytes, total];
        if (performance.now() < nextUpdate && bytes !== total) return;
        nextUpdate = performance.now() + 160;
        const tracks = Object.values(progress);
        const downloaded = tracks.reduce((sum, [done]) => sum + done, 0);
        if (tracks.every(([, size]) => size > 0)) {
          const totalSize = tracks.reduce((sum, [, size]) => sum + size, 0);
          ui.size.textContent = `约 ${megabytes(totalSize)}`;
          ui.progress.value = Math.min(100, downloaded / totalSize * 100);
        } else ui.progress.removeAttribute('value');
        status(`已下载 ${megabytes(downloaded)}`);
      };
      try {
        return await downloadTrack(urls, dataSignal, report, lanes);
      } catch (error) {
        dataSignal.throwIfAborted();
        errors.add(error.message);
      }
      status(`正在重新获取${label}地址…`);
      let refreshed;
      try {
        refreshRequest ??= getStreams(video, currentPart().cid, true, format.id).then(availableFormats);
        refreshed = await refreshRequest;
      } catch (error) {
        errors.add(`更新地址失败：${error.message}`);
      }
      dataSignal.throwIfAborted();
      let fallbackUrls = urls;
      if (refreshed) {
        const match = refreshed.find((item) => item.id === format.id && item.codec === format.codec &&
          Boolean(item.audio) === Boolean(format.audio));
        if (match) {
          fallbackUrls = match[kind];
          formats = formats.map((item) => item.id === match.id ? match : item);
          const newUrls = match[kind].filter((url) => !urls.includes(url));
          if (newUrls.length) {
            try { return await downloadTrack(newUrls, dataSignal, report, lanes); }
            catch (error) { dataSignal.throwIfAborted(); errors.add(error.message); }
          }
        }
      }
      try {
        return await downloadFromPage(video, fallbackUrls, dataSignal, report);
      } catch (error) {
        dataSignal.throwIfAborted();
        errors.add(error.message);
        throw new Error(`${label}下载失败（${[...errors].join('；')}）。请确认原视频页能播放所选分 P 和画质。`);
      }
    }
    const tasks = [fetchTrack('video', '视频')];
    if (format.audio) tasks.push(fetchTrack('audio', '音频'));
    let videoBlob;
    let audioBlob;
    try { [videoBlob, audioBlob] = await Promise.all(tasks); }
    catch (error) {
      transfers.abort();
      await Promise.allSettled(tasks);
      throw error;
    }
    signal.throwIfAborted();
    clearInterval(speedTimer);
    ui.speed.textContent = '— MB/s';
    ui.progress.removeAttribute('value');
    status(audioBlob ? '正在合并音视频并写入 MP4…' : '正在写入 MP4…');
    handle = await navigator.locks.request('bilibili-output-name', () => createUniqueFile(target, filename));
    file = await handle.createWritable();
    if (audioBlob) {
      await mergeMp4(videoBlob, audioBlob, (chunk) => file.write(chunk), signal);
    } else {
      await videoBlob.stream().pipeTo(file, { signal, preventClose: true, preventAbort: true });
    }
    signal.throwIfAborted();
    ui.cancel.disabled = true;
    await file.close();
    file = undefined;
    const completed = handle;
    handle = undefined;
    const saved = await completed.getFile();
    ui.size.textContent = megabytes(saved.size);
    status(`已保存 ${completed.name}`);
  } catch (error) {
    if (file) await file.abort().catch(() => {});
    if (handle) {
      try { if (!(await handle.getFile()).size) await target.removeEntry(handle.name); }
      catch { /* The folder may no longer be accessible. */ }
    }
    if (signal.aborted) status('已取消下载。');
    else status(error.name === 'TimeoutError' ? '下载超时，请重试。' : `保存失败。${error.message}`, true);
  } finally {
    clearInterval(speedTimer);
    ui.speed.textContent = '— MB/s';
    if (ui.size.textContent === '下载时获取') void showSize();
    activeDownload = undefined;
    ui.progress.hidden = true;
    updateControls();
  }
}

ui.directory.onclick = async () => {
  if (choosingDirectory || activeDownload) return;
  choosingDirectory = true;
  updateControls();
  try {
    await chooseDirectory();
    status('已记住保存目录。');
  } catch (error) {
    if (error.name !== 'AbortError') status(`无法记住保存目录。${error.message}`, true);
  } finally {
    choosingDirectory = false;
    updateControls();
  }
};
updateControls();

if (video && Number.isSafeInteger(source) && source > 0) {
  ui.part.onchange = () => loadFormats();
  ui.quality.onchange = () => void showSize();
  ui.reload.onclick = () => loadFormats(true);
  ui.save.onclick = save;
  ui.cancel.onclick = () => activeDownload?.abort();
  window.addEventListener('beforeunload', (event) => {
    if (activeDownload) event.preventDefault();
  });
  await loadFormats();
} else {
  ui.title.textContent = '尚未选择视频';
  status('请在 B 站普通投稿页点击扩展图标。', true);
}
