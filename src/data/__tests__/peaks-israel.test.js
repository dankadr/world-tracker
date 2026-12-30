import { describe, it, expect } from 'vitest';
import peaks from '../peaks.json';

const expected = {
  "hermon": [
    33.317794,
    35.803523,
    2236
  ],
  "meron": [
    32.997885,
    35.413653,
    1208
  ],
  "ramon": [
    30.502562,
    34.635922,
    1035
  ],
  "arif": [
    30.42591,
    34.734,
    956
  ],
  "karkom": [
    30.28828,
    34.74297,
    847
  ],
  "tabor": [
    32.686903,
    35.390319,
    575
  ],
  "carmel": [
    32.730262,
    35.050037,
    545
  ],
  "gilboa": [
    32.4372,
    35.4167,
    538
  ],
  "masada": [
    31.317193,
    35.353732,
    63
  ],
  "sodom": [
    31.0803,
    35.3842,
    -164
  ]
};

describe('Verified israel peak data', () => {
  it('retains requested stable IDs and approximate source-backed markers', () => {
    const range = peaks.filter(p => p.range === 'Israel');
    expect(range.length).toBeGreaterThanOrEqual(Object.keys(expected).length);
    for (const [id, [lat, lng, elevationM]] of Object.entries(expected)) {
      const matches = range.filter(p => p.id === id);
      expect(matches, id).toHaveLength(1);
      expect(matches[0].lat, id).toBeCloseTo(lat, 4);
      expect(matches[0].lng, id).toBeCloseTo(lng, 4);
      expect(matches[0].elevationM, id).toBe(elevationM);
    }
  });
});
