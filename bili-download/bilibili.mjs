const CDN_SUFFIXES = ['bilivideo.com', 'bilivideo.cn', 'akamaized.net'];

export function parseVideoUrl(address) {
  const url = new URL(address);
  if (url.origin !== 'https://www.bilibili.com') return null;
  const match = /^\/video\/(BV[\da-zA-Z]{10}|av[1-9]\d*)\/?$/.exec(url.pathname);
  if (!match) return null;
  const part = Number(url.searchParams.get('p') || 1);
  return { id: match[1], part: Number.isSafeInteger(part) && part > 0 ? part : 1 };
}

export async function usePageReferrer() {
  const ruleId = 1;
  await chrome.declarativeNetRequest.updateSessionRules({
    removeRuleIds: [ruleId],
    addRules: [{
      id: ruleId,
      action: {
        type: 'modifyHeaders',
        requestHeaders: [{ header: 'referer', operation: 'set', value: 'https://www.bilibili.com/' }]
      },
      condition: {
        initiatorDomains: [chrome.runtime.id],
        requestDomains: CDN_SUFFIXES,
        resourceTypes: ['xmlhttprequest']
      }
    }]
  });
}

async function getApi(video, path, query, fresh = false) {
  const url = new URL(path, 'https://api.bilibili.com');
  url.search = new URLSearchParams(query);
  let result;
  try {
    [{ result }] = await chrome.scripting.executeScript({
      target: { tabId: video.source },
      world: 'MAIN',
      args: [url.href, video.id, fresh],
      func: async (apiUrl, expectedId, fresh) => {
        if (location.origin !== 'https://www.bilibili.com' || location.pathname.replace(/\/$/, '') !== `/video/${expectedId}`) {
          return { error: '原视频页已切换，请回到目标视频并重新打开下载面板。' };
        }
        const request = new URL(apiUrl);
        const state = window.__INITIAL_STATE__;
        const video = state?.videoData;
        const sameVideo = video && (video.bvid === expectedId || `av${video.aid}` === expectedId);
        const isMetadata = request.pathname === '/x/web-interface/view';
        if (sameVideo && isMetadata && video.pages?.length) return { code: 0, data: video };
        const cid = request.searchParams.get('cid');
        const currentPart = Number(new URL(location.href).searchParams.get('p') || 1);
        if (!fresh && !isMetadata && sameVideo && String(state.cid) === cid && Number(state.p) === currentPart) {
          const player = window.__playinfo__;
          if (player?.code === 0 && (player.data?.dash || player.data?.durl)) return player;
        }
        const usedByPlayer = !isMetadata && performance.getEntriesByType('resource').map((entry) => new URL(entry.name))
          .reverse().find((url) => url.origin === request.origin && /^\/x\/player\/(wbi\/)?playurl$/.test(url.pathname) &&
            url.searchParams.get('cid') === cid && (url.searchParams.get('bvid') === expectedId ||
              (expectedId.startsWith('av') && (url.searchParams.get('avid') ?? url.searchParams.get('aid')) === expectedId.slice(2))));
        try {
          const response = await fetch(usedByPlayer ? usedByPlayer.href : apiUrl,
            { credentials: 'include', cache: fresh ? 'no-store' : 'default', signal: AbortSignal.timeout(20000) });
          if (!response.ok) return { error: `B 站接口返回 HTTP ${response.status}。请在原视频页播放所选分 P，再刷新画质。` };
          return await response.json();
        } catch (error) {
          return { error: error.name === 'TimeoutError' ? '连接 B 站超时，请重试。' : '无法连接 B 站接口，请刷新原视频页后重试。' };
        }
      }
    });
  } catch {
    throw new Error('原视频页已关闭或访问权限已失效，请在 B 站视频页重新打开下载面板。');
  }
  if (result?.error) throw new Error(result.error);
  if (result?.code !== 0 || !result.data) {
    throw new Error(`B 站接口返回 ${result?.code ?? '未知错误'}${result?.message ? `（${result.message}）` : ''}。`);
  }
  return result.data;
}

const idQuery = (id) => id.startsWith('BV') ? { bvid: id } : { aid: id.slice(2) };

export function getVideo(video) {
  return getApi(video, '/x/web-interface/view', idQuery(video.id));
}

export function getStreams(video, cid, fresh = false, quality = 120) {
  return getApi(video, '/x/player/playurl', { ...idQuery(video.id), cid, fnval: 144, fourk: 1, qn: quality, fnver: 0 }, fresh);
}

function urlsFor(stream) {
  return [...new Set([stream.baseUrl, stream.base_url, stream.url,
    ...(stream.backupUrl ?? []), ...(stream.backup_url ?? [])].flatMap((address) => {
    try {
      const url = new URL(address);
      if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.port) return [];
      if (!CDN_SUFFIXES.some((domain) => url.hostname === domain || url.hostname.endsWith(`.${domain}`))) return [];
      url.protocol = 'https:';
      return [url.href];
    } catch {
      return [];
    }
  }))];
}

export function availableFormats(streams) {
  const labels = new Map((streams.support_formats ?? []).map((format) => [format.quality, format.new_description]));
  const order = (a, b) => (b.bandwidth || 0) - (a.bandwidth || 0);
  const audio = [...(streams.dash?.audio ?? [])].filter((track) =>
    /^mp4a\./.test(track.codecs || '') && urlsFor(track).length).sort(order)[0];
  const formats = new Map();
  if (audio) {
    const tracks = [...(streams.dash?.video ?? [])].filter((track) =>
      /^(avc1|avc3|hev1|hvc1|av01)\./.test(track.codecs || '') && urlsFor(track).length);
    tracks.sort((a, b) => Number(/^avc/.test(b.codecs)) - Number(/^avc/.test(a.codecs)) || order(a, b));
    for (const track of tracks) {
      if (formats.has(track.id)) continue;
      const label = labels.get(track.id) || `${track.height || '?'}P`;
      const codec = /^avc/.test(track.codecs) ? 'H.264' : /^av01/.test(track.codecs) ? 'AV1' : 'HEVC';
      formats.set(track.id, { id: track.id, label, codec, video: urlsFor(track), audio: urlsFor(audio) });
    }
  }
  if (!formats.size && streams.durl?.length === 1 && /mp4/i.test(streams.format || '')) {
    const video = urlsFor(streams.durl[0]);
    if (video.length) formats.set(streams.quality, {
      id: streams.quality, label: labels.get(streams.quality) || '原始画质', codec: '', video
    });
  }
  return [...formats.values()].sort((a, b) => b.id - a.id);
}

export function suggestedName(title, part, count, format) {
  const description = count > 1 ? `${title} - P${part.page} ${part.part}` : title;
  const safe = description.replace(/[<>:"/\\|?*\u0000-\u001f]/g, ' ').trim().replace(/[. ]+$/g, '');
  return `${Array.from(safe || 'B 站视频').slice(0, 64).join('')} - ${format.id}.mp4`;
}

async function parallelRanges(url, signal, onProgress, lanes) {
  const block = 4 * 1024 * 1024;
  const probe = 256 * 1024;
  const controller = new AbortController();
  const options = { credentials: 'omit', redirect: 'error', signal: AbortSignal.any([signal, controller.signal]) };
  let total;
  let validator;
  let received = 0;
  const parts = [];
  async function fetchBlock(index) {
    const start = index === 0 ? 0 : probe + (index - 1) * block;
    const end = Math.min(start + (index === 0 ? probe : block), total ?? Infinity) - 1;
    const headers = { Range: `bytes=${start}-${end}` };
    if (validator) headers['If-Range'] = validator;
    const response = await fetch(url, { ...options, headers });
    const range = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(response.headers.get('content-range') || '');
    const [first, last, size] = range ? range.slice(1).map(Number) : [];
    const etag = response.headers.get('etag');
    if (response.status !== 206 || !response.body || !Number.isSafeInteger(size) ||
        first !== start || last !== Math.min(end, size - 1) || size <= start ||
        (total !== undefined && size !== total) || (validator && etag && etag !== validator)) {
      await response.body?.cancel().catch(() => {});
      throw new Error('CDN 不支持并行分段');
    }
    total = size;
    if (index === 0 && etag && !etag.startsWith('W/')) validator = etag;
    const body = response.body.pipeThrough(new TransformStream({
      transform(chunk, output) {
        received += chunk.byteLength;
        onProgress(received, total);
        output.enqueue(chunk);
      }
    }));
    parts[index] = await new Response(body).blob();
    if (parts[index].size !== last - first + 1) throw new Error('媒体分段不完整');
  }
  try {
    await fetchBlock(0);
    const count = 1 + Math.max(0, Math.ceil((total - probe) / block));
    let next = 1;
    const workers = Array.from({ length: Math.min(lanes, count - 1) }, async () => {
      while (next < count) await fetchBlock(next++);
    });
    try { await Promise.all(workers); }
    catch (error) {
      controller.abort();
      await Promise.allSettled(workers);
      throw error;
    }
    return new Blob(parts);
  } finally { controller.abort(); }
}

export async function getTrackSize(urls, signal) {
  for (const url of urls) {
    try {
      const response = await fetch(url, {
        headers: { Range: 'bytes=0-0' }, credentials: 'omit', redirect: 'error',
        signal: AbortSignal.any([signal, AbortSignal.timeout(3500)])
      });
      try {
        if (/text\/|json/i.test(response.headers.get('content-type') || '')) continue;
        const range = /^bytes 0-0\/(\d+)$/.exec(response.headers.get('content-range') || '');
        const size = Number(response.status === 206 ? range?.[1] :
          response.status === 200 ? response.headers.get('content-length') : undefined);
        if (Number.isSafeInteger(size) && size > 0) return size;
      } finally { await response.body?.cancel().catch(() => {}); }
    } catch { signal.throwIfAborted(); }
  }
  return 0;
}

export async function downloadTrack(urls, signal, onProgress, lanes = 4) {
  const errors = [];
  for (const url of urls) {
    signal.throwIfAborted();
    try { return await parallelRanges(url, signal, onProgress, lanes); }
    catch { signal.throwIfAborted(); onProgress(0, 0); }
    try {
      let received = 0;
      let total;
      let validator;
      const parts = [];
      do {
        const start = received;
        const headers = { Range: `bytes=${start}-` };
        if (start && validator) headers['If-Range'] = validator;
        const response = await fetch(url, { headers, credentials: 'omit', signal, redirect: 'error' });
        try {
          if (![200, 206].includes(response.status)) throw new Error(`HTTP ${response.status}`);
          if (!response.body || /text\/|json/i.test(response.headers.get('content-type') || '')) throw new Error('媒体内容无效');
          let expected;
          if (response.status === 206) {
            const range = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(response.headers.get('content-range') || '');
            if (!range) throw new Error('缺少分段范围');
            const [first, last, size] = range.slice(1).map(Number);
            if (![first, last, size].every(Number.isSafeInteger) || first !== start || last < first || last >= size || (start && total !== size)) {
              throw new Error('媒体分段范围不连续');
            }
            total = size;
            expected = last - first + 1;
          } else {
            // A full response replaces any previously received ranges.
            received = 0;
            parts.length = 0;
            total = Number(response.headers.get('content-length')) || undefined;
            expected = total;
          }
          const etag = response.headers.get('etag');
          if (start && response.status === 206 && validator && etag && etag !== validator) throw new Error('媒体版本已变化');
          validator = etag && !etag.startsWith('W/') ? etag : undefined;
          const body = response.body.pipeThrough(new TransformStream({
            transform(chunk, controller) {
              received += chunk.byteLength;
              onProgress(received, total);
              controller.enqueue(chunk);
            }
          }));
          const part = await new Response(body).blob();
          if (!part.size || (expected !== undefined && part.size !== expected)) throw new Error('媒体数据不完整');
          parts.push(part);
        } finally {
          if (!response.bodyUsed) await response.body?.cancel().catch(() => {});
        }
      } while (received < total);
      return new Blob(parts);
    } catch (error) {
      signal.throwIfAborted();
      errors.push(error.message);
    }
  }
  throw new Error([...new Set(errors)].join('、') || '无可用地址');
}
