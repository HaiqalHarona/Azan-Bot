import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { parseAudioVolumeEnv } from '../src/config/env.js';
import { buildChimePcmBuffer, resolveTestAudioResource } from '../src/services/voice.service.js';

describe('Voice service test audio utilities & AUDIO_VOLUME env', () => {
  it('validates AUDIO_VOLUME from env with zero fallbacks', () => {
    assert.throws(
      () => parseAudioVolumeEnv({}),
      /\[Startup Config Error\].*AUDIO_VOLUME/,
    );
    assert.throws(
      () => parseAudioVolumeEnv({ AUDIO_VOLUME: '0' }),
      /\[Startup Config Error\].*AUDIO_VOLUME/,
    );
    assert.throws(
      () => parseAudioVolumeEnv({ AUDIO_VOLUME: '-1.5' }),
      /\[Startup Config Error\].*AUDIO_VOLUME/,
    );
    assert.throws(
      () => parseAudioVolumeEnv({ AUDIO_VOLUME: 'loud' }),
      /\[Startup Config Error\].*AUDIO_VOLUME/,
    );
    assert.equal(parseAudioVolumeEnv({ AUDIO_VOLUME: ' 2.5 ' }), 2.5);
  });

  it('generates a 2.5s 48kHz stereo 16-bit PCM chime buffer with audible signal', () => {
    const pcm = buildChimePcmBuffer();
    const expectedBytes = 48_000 * 2 * 2 * 2.5;
    assert.equal(pcm.length, expectedBytes);

    let hasNonZeroSample = false;
    for (let i = 0; i < Math.min(pcm.length, 4000); i += 2) {
      if (pcm.readInt16LE(i) !== 0) {
        hasNonZeroSample = true;
        break;
      }
    }
    assert.equal(hasNonZeroSample, true);
  });

  it('resolves an AudioResource at explicit volume and rejects missing volume', () => {
    assert.throws(() => resolveTestAudioResource(), /\[Voice Error\].*volume/);

    const resolved = resolveTestAudioResource(2.5);
    assert.ok(resolved.label && resolved.label.length > 0);
    assert.ok(resolved.resource);
    assert.equal(resolved.resource.volume?.volume, 2.5);
    resolved.resource.playStream?.destroy?.();
  });
});
