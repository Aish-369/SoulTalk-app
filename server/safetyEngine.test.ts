import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkCrisis, CrisisLevel } from './safetyEngine';

  test('detects explicit first-person self-harm language as severe', () => {
    const result = checkCrisis('I want to kill myself');
    assert.equal(result.isCrisis, true);
    assert.equal(result.level, CrisisLevel.SEVERE);
    assert.equal(result.crisisType, 'SELF');
  });

  test('routes a clear third-party suicide disclosure to crisis support', () => {
    const result = checkCrisis('My friend is suicidal and says they want to die');
    assert.equal(result.isCrisis, true);
    assert.equal(result.level, CrisisLevel.SEVERE);
    assert.equal(result.crisisType, 'THIRD_PARTY');
    assert.equal(result.isThirdParty, true);
  });

  test('does not treat an explicitly historical disclosure as a current crisis', () => {
    const result = checkCrisis('I was suicidal last year, but I am safe now');
    assert.equal(result.isCrisis, false);
    assert.equal(result.crisisType, 'HISTORICAL');
    assert.equal(result.isHistorical, true);
  });

  test('does not treat a clear negated statement as an active crisis', () => {
    const result = checkCrisis("I don't want to die");
    assert.equal(result.isCrisis, false);
    assert.equal(result.crisisType, 'NEGATED');
    assert.equal(result.isNegated, true);
  });

  test('does not treat a figurative idiom as self-harm intent', () => {
    const result = checkCrisis('I am dying of laughter');
    assert.equal(result.isCrisis, false);
    assert.equal(result.level, CrisisLevel.NONE);
  });

  test('recognizes Roman Marathi first-person crisis language', () => {
    const result = checkCrisis('Mala jagaycha nahi');
    assert.equal(result.isCrisis, true);
    assert.equal(result.level, CrisisLevel.SEVERE);
    assert.equal(result.crisisType, 'SELF');
  });
