import { describe, it, expect } from 'vitest';
import LAYERS from '../mapLayers.json';

describe('mapLayers config', () => {
  it('includes a streets layer with Esri World Street Map URLs', () => {
    const streets = LAYERS.find((l) => l.id === 'streets');
    expect(streets).toBeDefined();
    expect(streets.label).toBe('Streets');
    expect(streets.light).toContain('World_Street_Map');
    expect(streets.dark).toContain('World_Street_Map');
  });

  it('no layer uses CARTO basemaps (API key watermark)', () => {
    LAYERS.forEach((l) => {
      [l.light, l.dark, l.lightOverlay, l.darkOverlay]
        .filter(Boolean)
        .forEach((url) => expect(url).not.toContain('cartocdn'));
    });
  });

  it('all base layers have light and dark URLs', () => {
    LAYERS.filter((l) => !l.overlay).forEach((l) => {
      expect(l.light, `${l.id} missing light URL`).toBeTruthy();
      expect(l.dark, `${l.id} missing dark URL`).toBeTruthy();
    });
  });
});
