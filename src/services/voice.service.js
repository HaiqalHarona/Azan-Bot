import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import ffmpegStatic from 'ffmpeg-static';
import {
  AudioPlayerStatus,
  NoSubscriberBehavior,
  StreamType,
  VoiceConnectionStatus,
  createAudioPlayer,
  createAudioResource,
  entersState,
  getVoiceConnection,
  joinVoiceChannel,
} from '@discordjs/voice';

if (typeof ffmpegStatic === 'string' && !process.env.FFMPEG_PATH) {
  process.env.FFMPEG_PATH = ffmpegStatic;
}

const AUDIO_DIR = path.resolve('assets/audio');
const TEST_AUDIO_CANDIDATES = [
  'Thunder_Sound_effect.wav',
  'test.mp3',
  'test-chime.wav',
  'azan-short.mp3',
  'azan-long.mp3',
  'chime.mp3',
];
const VOICE_READY_TIMEOUT_MS = 15_000;

/**
 * Generates a 2.5-second 48kHz stereo 16-bit PCM chime buffer (C5-E5-G5 harmonic bell).
 * Used when no audio file has been placed in assets/audio/ yet.
 * @returns {Buffer}
 */
export function buildChimePcmBuffer() {
  const sampleRate = 48_000;
  const channels = 2;
  const durationSeconds = 2.5;
  const totalSamples = Math.floor(sampleRate * durationSeconds);
  const buffer = Buffer.alloc(totalSamples * channels * 2);
  const frequencies = [523.25, 659.25, 783.99]; // C5, E5, G5

  for (let i = 0; i < totalSamples; i++) {
    const t = i / sampleRate;
    const attack = Math.min(1, t / 0.03);
    const decay = Math.exp(-2.2 * t);
    let sample = 0;
    for (const freq of frequencies) {
      sample += Math.sin(2 * Math.PI * freq * t);
    }
    const value = Math.max(-1, Math.min(1, (sample / frequencies.length) * 0.45 * attack * decay));
    const int16 = Math.round(value * 32767);
    const offset = i * channels * 2;
    buffer.writeInt16LE(int16, offset);
    buffer.writeInt16LE(int16, offset + 2);
  }

  return buffer;
}

/**
 * Resolves a test audio file from assets/audio/ or falls back to a synthesized PCM chime.
 */
export function resolveTestAudioResource() {
  for (const filename of TEST_AUDIO_CANDIDATES) {
    const filePath = path.join(AUDIO_DIR, filename);
    if (fs.existsSync(filePath)) {
      return {
        label: filename,
        resource: createAudioResource(filePath),
      };
    }
  }

  const pcmStream = Readable.from([buildChimePcmBuffer()]);
  return {
    label: 'synthesized-test-chime (PCM)',
    resource: createAudioResource(pcmStream, { inputType: StreamType.Raw }),
  };
}

/**
 * Joins a Discord voice channel, completes the DAVE E2EE handshake, plays test audio,
 * and disconnects automatically once playback finishes.
 * @param {{
 *   guildId: string,
 *   channelId: string,
 *   adapterCreator: import('@discordjs/voice').DiscordGatewayAdapterCreator,
 * }} params
 * @returns {Promise<{ sourceLabel: string }>}
 */
export async function playTestAudio({ guildId, channelId, adapterCreator }) {
  const existing = getVoiceConnection(guildId);
  if (existing && existing.state.status !== VoiceConnectionStatus.Destroyed) {
    existing.destroy();
  }

  const connection = joinVoiceChannel({
    channelId,
    guildId,
    adapterCreator,
    selfDeaf: true,
  });

  const player = createAudioPlayer({
    behaviors: {
      noSubscriber: NoSubscriberBehavior.Pause,
    },
  });

  const cleanup = () => {
    player.stop(true);
    if (connection.state.status !== VoiceConnectionStatus.Destroyed) {
      connection.destroy();
    }
  };

  player.once(AudioPlayerStatus.Idle, cleanup);
  player.on('error', (error) => {
    console.error('[Voice Error]', error);
    cleanup();
  });

  connection.on(VoiceConnectionStatus.Disconnected, async () => {
    try {
      await Promise.race([
        entersState(connection, VoiceConnectionStatus.Signalling, 5_000),
        entersState(connection, VoiceConnectionStatus.Connecting, 5_000),
      ]);
    } catch {
      cleanup();
    }
  });

  try {
    await entersState(connection, VoiceConnectionStatus.Ready, VOICE_READY_TIMEOUT_MS);
    const { label, resource } = resolveTestAudioResource();
    connection.subscribe(player);
    player.play(resource);
    return { sourceLabel: label };
  } catch (error) {
    cleanup();
    throw error;
  }
}
