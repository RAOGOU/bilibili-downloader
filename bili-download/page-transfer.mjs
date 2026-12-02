function readUrl(video, url, signal, onProgress) {
  signal.throwIfAborted();
  const port = chrome.tabs.connect(video.source, { name: 'bili-media', frameId: 0 });
  let cancel;
  return new Promise((resolve, reject) => {
    const chunks = [];
    let received = 0;
    cancel = () => reject(signal.reason);
    signal.addEventListener('abort', cancel, { once: true });
    port.onDisconnect.addListener(() => reject(new Error(chrome.runtime.lastError?.message || '原视频页连接已关闭')));
    port.onMessage.addListener((message) => {
      try {
        if (message.error) throw new Error(message.error);
        if (message.data) {
          const binary = atob(message.data);
          const bytes = new Uint8Array(binary.length);
          for (let i = 0; i < bytes.length; i++) bytes[i] = binary.charCodeAt(i);
          chunks.push(new Blob([bytes]));
          received += bytes.length;
          onProgress(received, message.total);
        }
        if (message.done) resolve(new Blob(chunks));
        else port.postMessage({ next: true });
      } catch (error) { reject(error); }
    });
    port.postMessage({ id: video.id, url });
  }).finally(() => {
    signal.removeEventListener('abort', cancel);
    port.disconnect();
  });
}

export async function downloadFromPage(video, urls, signal, onProgress) {
  signal.throwIfAborted();
  await chrome.scripting.executeScript({ target: { tabId: video.source }, files: ['page-reader.js'] });
  const errors = new Set();
  for (const url of urls) {
    try { return await readUrl(video, url, signal, onProgress); }
    catch (error) {
      signal.throwIfAborted();
      errors.add(error.message);
    }
  }
  throw new Error([...errors].join('、'));
}
