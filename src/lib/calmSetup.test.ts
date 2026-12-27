import { beforeEach, describe, expect, it } from 'vitest';
import {
  CARD_MESSAGE_BN,
  CARD_MESSAGE_EN,
  DEFAULT_CALM_SETUP,
  cardVoiceLang,
  hasBengaliScript,
  movePlanStep,
  readCalmSetup,
  sanitizeCalmSetup,
  sanitizePlan,
  saveCalmSetup,
  togglePlanStep,
} from './calmSetup';
import { clearLocalData, exportLocalData } from './dataStores';

beforeEach(() => localStorage.clear());

describe('sanitizePlan', () => {
  it('keeps known steps once, in order, capped at five', () => {
    expect(
      sanitizePlan(['card', 'nope', 'card', 'orient', 'grounding', 'breathing', 'contact', 'non-breathing']),
    ).toEqual(['card', 'orient', 'grounding', 'breathing', 'contact']);
  });
  it('rejects non-arrays', () => {
    expect(sanitizePlan('card')).toEqual([]);
    expect(sanitizePlan(null)).toEqual([]);
  });
});

describe('sanitizeCalmSetup', () => {
  it('falls back to defaults for malformed data', () => {
    expect(sanitizeCalmSetup(null)).toEqual(DEFAULT_CALM_SETUP);
    expect(sanitizeCalmSetup('x')).toEqual(DEFAULT_CALM_SETUP);
  });
  it('only true booleans count and the card message is capped', () => {
    const setup = sanitizeCalmSetup({
      plan: ['orient'],
      cardMessage: 'a'.repeat(600),
      preferNonBreathing: 'yes',
      sensory: { largeText: true, noSound: 1 },
      discreet: true,
    });
    expect(setup.preferNonBreathing).toBe(false);
    expect(setup.sensory.largeText).toBe(true);
    expect(setup.sensory.noSound).toBe(false);
    expect(setup.discreet).toBe(true);
    expect(setup.cardMessage).toHaveLength(500);
  });
});

describe('storage', () => {
  it('round-trips and scopes per account', () => {
    const setup = { ...structuredClone(DEFAULT_CALM_SETUP), discreet: true };
    saveCalmSetup(setup, 'uid-1');
    expect(readCalmSetup('uid-1').discreet).toBe(true);
    expect(readCalmSetup('uid-2').discreet).toBe(false);
    expect(readCalmSetup(null).discreet).toBe(false);
  });
  it('survives corrupted storage', () => {
    localStorage.setItem('psw_calm_setup', '{broken');
    expect(readCalmSetup(null)).toEqual(DEFAULT_CALM_SETUP);
  });
  // Storage decision (see calmSetup.ts header): not yet encrypted,
  // so the disclosed contract must hold — account-scoped, included
  // in export, removed on logout/wipe.
  it('keeps the card message in its own scope only', () => {
    const setup = {
      ...structuredClone(DEFAULT_CALM_SETUP),
      cardMessage: 'আমার নিজের কথা',
    };
    saveCalmSetup(setup, 'uid-1');
    expect(readCalmSetup('uid-1').cardMessage).toBe('আমার নিজের কথা');
    expect(readCalmSetup('uid-2').cardMessage).toBe('');
    expect(readCalmSetup(null).cardMessage).toBe('');
  });
  it('is included in export and removed on logout and wipe', async () => {
    const setup = {
      ...structuredClone(DEFAULT_CALM_SETUP),
      cardMessage: 'please stay near me',
    };
    saveCalmSetup(setup, 'uid-1');
    const exported = await exportLocalData('uid-1');
    expect(exported.calmSetup).toMatchObject({
      cardMessage: 'please stay near me',
    });
    await clearLocalData('uid-1', { reason: 'logout' });
    expect(readCalmSetup('uid-1').cardMessage).toBe('');
    saveCalmSetup(setup, null);
    await clearLocalData(null, { reason: 'wipe' });
    expect(readCalmSetup(null).cardMessage).toBe('');
  });
});

describe('cardVoiceLang', () => {
  it('reads a custom Bangla message with a Bangla voice', () => {
    expect(cardVoiceLang('আমি অসুস্থ বোধ করছি', false, true)).toBe('bn-BD');
    expect(cardVoiceLang('আমি অসুস্থ বোধ করছি', true, true)).toBe('bn-BD');
  });
  it('reads a custom English message with an English voice', () => {
    expect(cardVoiceLang('Please stay near me', true, true)).toBe('en-US');
    expect(cardVoiceLang('Please stay near me', false, true)).toBe('en-US');
  });
  it('uses bn-BD for mixed Bangla/English custom text', () => {
    expect(cardVoiceLang('Please আমার পাশে থাকুন', false, true)).toBe('bn-BD');
  });
  it('follows the toggle for the built-in card', () => {
    expect(cardVoiceLang(CARD_MESSAGE_BN, true, false)).toBe('bn-BD');
    expect(cardVoiceLang(CARD_MESSAGE_EN, false, false)).toBe('en-US');
  });
  it('detects Bengali script only', () => {
    expect(hasBengaliScript('আমি')).toBe(true);
    expect(hasBengaliScript('ami valo achi 123')).toBe(false);
    expect(hasBengaliScript('')).toBe(false);
  });
});

describe('plan editing', () => {
  it('toggles steps and stops at five', () => {
    let plan = togglePlanStep([], 'orient');
    plan = togglePlanStep(plan, 'card');
    expect(plan).toEqual(['orient', 'card']);
    expect(togglePlanStep(plan, 'orient')).toEqual(['card']);
    const full = ['orient', 'grounding', 'breathing', 'card', 'contact'] as const;
    expect(togglePlanStep(full, 'non-breathing')).toEqual([...full]);
  });
  it('moves steps within bounds only', () => {
    expect(movePlanStep(['orient', 'card'], 'card', -1)).toEqual(['card', 'orient']);
    expect(movePlanStep(['orient', 'card'], 'orient', -1)).toEqual(['orient', 'card']);
  });
});
