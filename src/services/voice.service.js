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
  getVoiceConnections,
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
const AZAN_AUDIO_CANDIDATES = {
  long: ['azan-long.mp3', 'azan-long.wav'],
  short: ['azan-short.mp3', 'azan-short.wav'],
  chime: ['chime.mp3', 'chime.wav'],
};
const VOICE_READY_TIMEOUT_MS = 15_000;

/**
 * Validates that an explicit positive audio volume multiplier is provided (zero fallbacks).
 * @param {number} volume
 * @returns {number}
 */
function assertValidVolume(volume) {
  if (typeof volume !== 'number' || !Number.isFinite(volume) || volume <= 0) {
    throw new Error('[Voice Error] Valid positive audio volume is required (no fallback).');
  }
  return volume;
}

/**
 * Creates a Discord AudioResource with inlineVolume enabled at the configured volume.
 * @param {string | import('node:stream').Readable} input
 * @param {number} volume
 * @param {import('@discordjs/voice').CreateAudioResourceOptions<unknown>} [options]
 */
function createVolumeAudioResource(input, volume, options = {}) {
  const validVolume = assertValidVolume(volume);
  const resource = createAudioResource(input, {
    ...options,
    inlineVolume: true,
  });
  resource.volume?.setVolume(validVolume);
  return resource;
}

/** @type {Map<string, () => void>} */
const activeCleanups = new Map();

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
 * @param {number} volume
 */
export function resolveTestAudioResource(volume) {
  const validVolume = assertValidVolume(volume);
  for (const filename of TEST_AUDIO_CANDIDATES) {
    const filePath = path.join(AUDIO_DIR, filename);
    if (fs.existsSync(filePath)) {
      return {
        label: filename,
        resource: createVolumeAudioResource(filePath, validVolume),
      };
    }
  }

  const pcmStream = Readable.from([buildChimePcmBuffer()]);
  return {
    label: 'synthesized-test-chime (PCM)',
    resource: createVolumeAudioResource(pcmStream, validVolume, { inputType: StreamType.Raw }),
  };
}

/**
 * Normalizes and validates an Azan audio mode.
 * @param {string} [mode]
 * @returns {'long' | 'short' | 'chime'}
 */
function normalizeAudioMode(mode = 'long') {
  if (typeof mode !== 'string') {
    throw new Error(`[Voice Error] Unsupported audio mode: ${String(mode)}`);
  }
  const normalized = mode.trim().toLowerCase();
  if (!Object.hasOwn(AZAN_AUDIO_CANDIDATES, normalized)) {
    throw new Error(`[Voice Error] Unsupported audio mode: ${mode}`);
  }
  return /** @type {'long' | 'short' | 'chime'} */ (normalized);
}

/**
 * Resolves an Azan audio file for the given mode from `audioDir` or falls back to a synthesized PCM chime.
 * @param {'long' | 'short' | 'chime' | string} [mode]
 * @param {string} [audioDir]
 * @param {number} volume
 */
export function resolveAzanAudioResource(mode = 'long', audioDir = AUDIO_DIR, volume) {
  const validVolume = assertValidVolume(volume);
  const normalizedMode = normalizeAudioMode(mode);
  const candidates = AZAN_AUDIO_CANDIDATES[normalizedMode];

  for (const filename of candidates) {
    const filePath = path.join(audioDir, filename);
    if (fs.existsSync(filePath)) {
      return {
        label: filename,
        mode: normalizedMode,
        fallback: false,
        resource: createVolumeAudioResource(filePath, validVolume),
      };
    }
  }

  console.warn(
    `[Voice] Audio file for mode "${normalizedMode}" not found in ${audioDir}; falling back to synthesized PCM chime.`,
  );
  const pcmStream = Readable.from([buildChimePcmBuffer()]);
  return {
    label: `synthesized-${normalizedMode}-chime (PCM)`,
    mode: normalizedMode,
    fallback: true,
    resource: createVolumeAudioResource(pcmStream, validVolume, { inputType: StreamType.Raw }),
  };
}

/**
 * Shared DAVE-compliant voice join + playback lifecycle helper with idempotent per-guild cleanup.
 * @param {{
 *   guildId: string,
 *   channelId: string,
 *   adapterCreator: import('@discordjs/voice').DiscordGatewayAdapterCreator,
 *   resolveResource: () => { label: string, resource: import('@discordjs/voice').AudioResource },
 * }} params
 * @returns {Promise<{ sourceLabel: string }>}
 */
async function joinAndPlayResource({ guildId, channelId, adapterCreator, resolveResource }) {
  const existingCleanup = activeCleanups.get(guildId);
  if (existingCleanup) {
    existingCleanup();
  }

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

  let cleanedUp = false;
  const cleanup = () => {
    if (cleanedUp) {
      return;
    }
    cleanedUp = true;

    if (activeCleanups.get(guildId) === cleanup) {
      activeCleanups.delete(guildId);
    }

    try {
      player.stop(true);
    } catch {
      // ignore player stop errors during teardown
    }

    if (connection.state.status !== VoiceConnectionStatus.Destroyed) {
      try {
        connection.destroy();
      } catch {
        // ignore connection destroy errors during teardown
      }
    }
  };

  activeCleanups.set(guildId, cleanup);

  player.once(AudioPlayerStatus.Idle, cleanup);
  player.on('error', (error) => {
    console.error('[Voice Error]', error);
    cleanup();
  });

  connection.on(VoiceConnectionStatus.Disconnected, async () => {
    if (cleanedUp || connection.state.status === VoiceConnectionStatus.Destroyed) {
      return;
    }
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
    const { label, resource } = resolveResource();
    connection.subscribe(player);
    player.play(resource);
    return { sourceLabel: label };
  } catch (error) {
    cleanup();
    throw error;
  }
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
export async function playTestAudio({ guildId, channelId, adapterCreator, volume }) {
  const validVolume = assertValidVolume(volume);
  return joinAndPlayResource({
    guildId,
    channelId,
    adapterCreator,
    resolveResource: () => resolveTestAudioResource(validVolume),
  });
}

/**
 * Joins a Discord voice channel, completes the DAVE E2EE handshake, plays Azan audio
 * matching the configured mode, and disconnects automatically once playback finishes.
 * @param {{
 *   guildId: string,
 *   channelId: string,
 *   adapterCreator: import('@discordjs/voice').DiscordGatewayAdapterCreator,
 *   mode?: 'long' | 'short' | 'chime' | string,
 *   volume: number,
 * }} params
 * @returns {Promise<{ sourceLabel: string }>}
 */
export async function playAzanAudio({ guildId, channelId, adapterCreator, mode = 'long', volume }) {
  const validVolume = assertValidVolume(volume);
  const normalizedMode = normalizeAudioMode(mode);
  return joinAndPlayResource({
    guildId,
    channelId,
    adapterCreator,
    resolveResource: () => resolveAzanAudioResource(normalizedMode, AUDIO_DIR, validVolume),
  });
}

/**
 * Stops active audio playback and destroys the voice connection for a guild, if present.
 * @param {string} guildId
 * @returns {boolean}
 */
export function leaveGuildVoice(guildId) {
  let tornDown = false;

  const activeCleanup = activeCleanups.get(guildId);
  if (activeCleanup) {
    activeCleanup();
    tornDown = true;
  }

  const existing = getVoiceConnection(guildId);
  if (existing && existing.state.status !== VoiceConnectionStatus.Destroyed) {
    try {
      existing.destroy();
    } catch {
      // ignore destroy errors during leave
    }
    tornDown = true;
  }

  return tornDown;
}

/**
 * Tears down all active per-guild voice cleanups and any remaining voice connections.
 * @returns {number} Count of cleaned up / destroyed connections.
 */
export function destroyAllConnections() {
  let count = 0;

  for (const cleanup of Array.from(activeCleanups.values())) {
    try {
      cleanup();
    } catch {
      // ignore individual cleanup errors during shutdown
    }
    count += 1;
  }

  for (const connection of getVoiceConnections().values()) {
    if (connection && connection.state?.status !== VoiceConnectionStatus.Destroyed) {
      try {
        connection.destroy();
      } catch {
        // ignore destroy errors during shutdown
      }
      count += 1;
    }
  }

  return count;
}
