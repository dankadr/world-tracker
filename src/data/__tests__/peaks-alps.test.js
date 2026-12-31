import { describe, it, expect } from 'vitest';
import peaks from '../peaks.json';

const expected = {
  "mont-blanc": [
    45.8325,
    6.865,
    4807
  ],
  "dufourspitze": [
    45.93691,
    7.86677,
    4634
  ],
  "dom": [
    46.09389,
    7.85889,
    4546
  ],
  "weisshorn": [
    46.10139,
    7.71583,
    4505
  ],
  "matterhorn": [
    45.97639,
    7.65861,
    4478
  ],
  "grand-combin": [
    45.93758,
    7.29923,
    4314
  ],
  "finsteraarhorn": [
    46.53729,
    8.12619,
    4274
  ],
  "jungfrau": [
    46.53667,
    7.9625,
    4158
  ],
  "monch": [
    46.55833,
    7.99722,
    4107
  ],
  "gran-paradiso": [
    45.51786,
    7.26713,
    4061
  ],
  "piz-bernina": [
    46.38242,
    9.90799,
    4049
  ],
  "eiger": [
    46.5775,
    8.00528,
    3967
  ],
  "ortler": [
    46.509,
    10.54486,
    3905
  ],
  "grossglockner": [
    47.07454,
    12.69387,
    3798
  ],
  "wildspitze": [
    46.88525,
    10.86729,
    3768
  ],
  "zugspitze": [
    47.42122,
    10.98459,
    2962
  ],
  "barre-des-ecrins": [
    44.9225,
    6.36,
    4102
  ],
  "triglav": [
    46.37831,
    13.83659,
    2864
  ]
};

describe('Verified alps peak data', () => {
  it('retains requested stable IDs and approximate source-backed markers', () => {
    const range = peaks.filter(p => p.range === 'Alps');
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
