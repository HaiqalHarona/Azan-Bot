import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { buildChimePcmBuffer, resolveTestAudioResource } from '../src/services/voice.service.js';

describe('Voice service test audio utilities', () => {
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

  it('resolves an AudioResource and non-empty label for /test playback', () => {
    const resolved = resolveTestAudioResource();
    assert.ok(resolved.label && resolved.label.length > 0);
    assert.ok(resolved.resource);
  });
});
