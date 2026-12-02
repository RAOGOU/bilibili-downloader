import {
  BlobSource, EncodedAudioPacketSource, EncodedPacketSink, EncodedVideoPacketSource,
  Input, MP4, Mp4OutputFormat, Output, StreamTarget
} from './vendor/mediabunny.mjs';

async function copyPackets(track, source, config, signal) {
  try {
    let first = true;
    for await (const packet of new EncodedPacketSink(track).packets()) {
      signal.throwIfAborted();
      await source.add(packet, first ? { decoderConfig: config } : undefined);
      first = false;
    }
    if (first) throw new Error('媒体轨道为空。');
  } finally {
    source.close();
  }
}

export async function mergeMp4(video, audio, write, signal) {
  const videoInput = new Input({ source: new BlobSource(video), formats: [MP4] });
  const audioInput = new Input({ source: new BlobSource(audio), formats: [MP4] });
  let output;
  try {
    const [videoTrack, audioTrack] = await Promise.all([videoInput.getPrimaryVideoTrack(), audioInput.getPrimaryAudioTrack()]);
    if (!videoTrack || !audioTrack) throw new Error('媒体文件缺少视频轨或音频轨。');
    const [videoCodec, audioCodec, videoConfig, audioConfig] = await Promise.all([
      videoTrack.getCodec(), audioTrack.getCodec(), videoTrack.getDecoderConfig(), audioTrack.getDecoderConfig()
    ]);
    if (!videoCodec || !audioCodec || !videoConfig || !audioConfig) throw new Error('无法读取音视频编码。');
    const videoSource = new EncodedVideoPacketSource(videoCodec);
    const audioSource = new EncodedAudioPacketSource(audioCodec);
    output = new Output({
      format: new Mp4OutputFormat({ fastStart: false }),
      target: new StreamTarget(new WritableStream({ write }), { chunked: true, chunkSize: 1024 * 1024 })
    });
    output.addVideoTrack(videoSource);
    output.addAudioTrack(audioSource);
    signal.throwIfAborted();
    await output.start();
    const copies = await Promise.allSettled([
      copyPackets(videoTrack, videoSource, videoConfig, signal),
      copyPackets(audioTrack, audioSource, audioConfig, signal)
    ]);
    for (const result of copies) if (result.status === 'rejected') throw result.reason;
    signal.throwIfAborted();
    await output.finalize();
  } catch (error) {
    if (output) await output.cancel().catch(() => {});
    throw error;
  } finally {
    videoInput.dispose();
    audioInput.dispose();
  }
}
