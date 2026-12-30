import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// Regression: on mobile the Peaks panel (shared UNESCO shell) opened
// underneath the countries bottom sheet (z-index 2000) and the floating
// Ko-fi button (2100), hiding part of the peaks list.
const panelCss = readFileSync(join(process.cwd(), 'src/components/UnescoPanel.css'), 'utf8');
const appCss = readFileSync(join(process.cwd(), 'src/App.css'), 'utf8');

function zIndexOf(css, selector) {
  const start = css.indexOf(selector + ' {');
  if (start === -1) return null;
  const block = css.slice(start, css.indexOf('}', start));
  const match = block.match(/z-index:\s*(\d+)/);
  return match ? Number(match[1]) : null;
}

describe('mobile peaks panel stacking', () => {
  it('paints above the bottom sheet and floating Ko-fi button', () => {
    const mobileBlock = panelCss.slice(panelCss.indexOf('@media (max-width: 768px)'));
    const panelZ = zIndexOf(mobileBlock, '.unesco-panel');
    expect(panelZ).not.toBeNull();
    expect(panelZ).toBeGreaterThan(zIndexOf(appCss, '.mobile-bottom-sheet'));
    expect(panelZ).toBeGreaterThan(zIndexOf(appCss, '.kofi-fab'));
  });
});
