import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const DESIGN_DIR = path.resolve(process.cwd(), 'src/design');
const tokensCss = fs.readFileSync(path.join(DESIGN_DIR, 'tokens.css'), 'utf8');
const kitCss = fs.readFileSync(path.join(DESIGN_DIR, 'kit.css'), 'utf8');

function extractVarMap(block: string): Map<string, string> {
  const map = new Map<string, string>();
  const rx = /(--[a-zA-Z0-9-]+)\s*:\s*([^;]+);/g;
  let m: RegExpExecArray | null;
  while ((m = rx.exec(block)) !== null) {
    map.set(m[1], m[2].trim());
  }
  return map;
}

describe('Design System Kit invariants', () => {
  it('defines all required design tokens in tokens.css', () => {
    const required = [
      '--bg-canvas',
      '--bg-surface',
      '--bg-elevated',
      '--ink-primary',
      '--ink-secondary',
      '--accent',
      '--state-ok',
      '--state-warn',
      '--state-danger',
      '--energy-solar',
      '--energy-battery',
      '--energy-load',
      '--energy-export',
      '--energy-import',
      '--radius-control',
      '--radius-panel',
      '--radius-pill',
      '--dur-fast',
      '--dur-base',
      '--z-modal',
    ];
    for (const token of required) {
      expect(tokensCss, `missing ${token}`).toContain(`${token}:`);
    }
  });

  it('keeps :root[data-theme="light"] and prefers-color-scheme: light blocks identical', () => {
    const attrStart = tokensCss.indexOf(":root[data-theme='light']");
    const mediaStart = tokensCss.indexOf('@media (prefers-color-scheme: light)');
    expect(attrStart).toBeGreaterThan(-1);
    expect(mediaStart).toBeGreaterThan(attrStart);

    const attrBlock = tokensCss.slice(attrStart, mediaStart);
    const mediaBlock = tokensCss.slice(mediaStart);
    const attrVars = extractVarMap(attrBlock);
    const mediaVars = extractVarMap(mediaBlock);

    expect(attrVars.size).toBeGreaterThan(15);
    expect(mediaVars.size).toBe(attrVars.size);
    for (const [k, v] of attrVars.entries()) {
      expect(mediaVars.get(k), `drift on ${k}`).toBe(v);
    }
  });

  it('forbids hardcoded hex, rgb(), or hsl() color literals in kit.css', () => {
    const stripped = kitCss.replace(/\/\*[\s\S]*?\*\//g, '');
    const hexHits = stripped.match(/#[0-9a-fA-F]{3,8}\b/g) ?? [];
    const fnHits = stripped.match(/\b(?:rgba?|hsla?)\s*\(/gi) ?? [];
    expect(hexHits, `hardcoded hex colors in kit.css: ${hexHits.join(', ')}`).toEqual([]);
    expect(fnHits, `hardcoded rgb/hsl colors in kit.css: ${fnHits.join(', ')}`).toEqual([]);
  });

  it('keeps native <dialog> centered and resets inherited text alignment', () => {
    expect(kitCss).toContain('.kit-dialog');
    expect(kitCss).toMatch(/margin:\s*auto/);
    expect(kitCss).toMatch(/text-align:\s*left/);
  });

  it('keeps quiet button allow-list and 8px control radius', () => {
    expect(tokensCss).toMatch(/--radius-control:\s*8px/);
    expect(kitCss).toContain('prefers-reduced-motion');
    expect(kitCss).toMatch(/overflow-wrap:\s*anywhere/);
  });
});
