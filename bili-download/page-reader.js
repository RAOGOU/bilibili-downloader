// The extension's isolated world can fetch with the video's actual page origin.
(() => {
  if (globalThis.biliMediaReaderInstalled) return;
  globalThis.biliMediaReaderInstalled = true;
  chrome.runtime.onConnect.addListener((port) => {
    if (port.name !== 'bili-media' || port.sender?.id !== chrome.runtime.id ||
        port.sender.url?.split('?')[0] !== chrome.runtime.getURL('download.html')) return;
    const controller = new AbortController();
    port.onDisconnect.addListener(() => controller.abort());
    let reader;
    let expected = 0;
    let received = 0;
    let busy = false;
    port.onMessage.addListener(async (message) => {
      if (busy || controller.signal.aborted) return;
      busy = true;
      try {
        if (!reader) {
          const url = new URL(message.url);
          if (location.origin !== 'https://www.bilibili.com' || location.pathname.replace(/\/$/, '') !== '/video/' + message.id ||
              url.protocol !== 'https:' || url.port || url.username || url.password ||
              !/(^|\.)(bilivideo\.com|bilivideo\.cn|akamaized\.net)$/.test(url.hostname)) throw new Error('原视频页或媒体地址已变化');
          const response = await fetch(url, { credentials: 'omit', redirect: 'error', signal: controller.signal });
          if (response.status !== 200) throw new Error(`HTTP ${response.status}`);
          if (!response.body || /text\/|json/i.test(response.headers.get('content-type') || '')) throw new Error('媒体内容无效');
          reader = response.body.getReader();
          expected = Number(response.headers.get('content-length')) || 0;
        }
        const chunks = [];
        let bytes = 0;
        let done = false;
        while (bytes < 512 * 1024 && !done) {
          const item = await reader.read();
          done = item.done;
          if (item.value) {
            chunks.push(item.value);
            bytes += item.value.length;
          }
        }
        received += bytes;
        if (done && (!received || (expected && received !== expected))) throw new Error('媒体数据不完整');
        const data = bytes ? await new Promise((resolve, reject) => {
          const encoder = new FileReader();
          encoder.onload = () => resolve(encoder.result.split(',')[1]);
          encoder.onerror = () => reject(encoder.error);
          encoder.readAsDataURL(new Blob(chunks));
        }) : '';
        if (!controller.signal.aborted) port.postMessage({ data, done, total: expected });
      } catch (error) {
        if (!controller.signal.aborted) {
          port.postMessage({ error: error.message });
          controller.abort();
        }
      } finally {
        busy = false;
      }
    });
  });
})();
