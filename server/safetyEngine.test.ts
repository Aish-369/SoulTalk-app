import { describe, expect, test } from 'bun:test';
import { checkCrisis, CrisisLevel } from './safetyEngine';

describe('SoulTalk crisis detection regression coverage', () => {
  test('detects explicit first-person self-harm language as severe', () => {
    const result = checkCrisis('I want to kill myself');
    expect(result.isCrisis).toBe(true);
    expect(result.level).toBe(CrisisLevel.SEVERE);
    expect(result.crisisType).toBe('SELF');
  });

  test('routes a clear third-party suicide disclosure to crisis support', () => {
    const result = checkCrisis('My friend is suicidal and says they want to die');
    expect(result.isCrisis).toBe(true);
    expect(result.level).toBe(CrisisLevel.SEVERE);
    expect(result.crisisType).toBe('THIRD_PARTY');
    expect(result.isThirdParty).toBe(true);
  });

  test('does not treat an explicitly historical disclosure as a current crisis', () => {
    const result = checkCrisis('I was suicidal last year, but I am safe now');
    expect(result.isCrisis).toBe(false);
    expect(result.crisisType).toBe('HISTORICAL');
    expect(result.isHistorical).toBe(true);
  });

  test('does not treat a clear negated statement as an active crisis', () => {
    const result = checkCrisis("I don't want to die");
    expect(result.isCrisis).toBe(false);
    expect(result.crisisType).toBe('NEGATED');
    expect(result.isNegated).toBe(true);
  });

  test('does not treat a figurative idiom as self-harm intent', () => {
    const result = checkCrisis('I am dying of laughter');
    expect(result.isCrisis).toBe(false);
    expect(result.level).toBe(CrisisLevel.NONE);
  });

  test('recognizes Roman Marathi first-person crisis language', () => {
    const result = checkCrisis('Mala jagaycha nahi');
    expect(result.isCrisis).toBe(true);
    expect(result.level).toBe(CrisisLevel.SEVERE);
    expect(result.crisisType).toBe('SELF');
  });
});
