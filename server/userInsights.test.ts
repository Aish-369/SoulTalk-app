import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildUserInsights } from './userInsights';

const now = 1_800_000_000_000;

test('does not invent emotions or achievements for an empty account', () => {
  const result = buildUserInsights({ moods: [], chats: [], voiceReflections: [], breathingSessions: [], now });
  assert.equal(result.most_common_emotion, '');
  assert.deepEqual(result.achievements, []);
  assert.deepEqual(result.growth_areas, []);
  assert.equal(result.best_day_of_week, '');
  assert.equal(result.stress_triggers, '');
  assert.match(result.weekly_summary, /No saved activity/);
});

test('summarizes persisted activity and counts only user messages', () => {
  const result = buildUserInsights({
    moods: [
      { mood: '🙂', emotion: 'Calm', score: 85, created_at: now - 1000 },
      { mood: '😟', emotion: 'Anxious', score: 30, created_at: now - 8 * 24 * 60 * 60 * 1000 }
    ],
    chats: [
      { role: 'user', emotion: 'Calm', created_at: now - 2000 },
      { role: 'companion', emotion: 'Supportive', created_at: now - 1500 }
    ],
    voiceReflections: [{ created_at: now - 3000 }],
    breathingSessions: [{ created_at: now - 4000 }],
    now
  });
  assert.equal(result.most_common_emotion, 'Calm');
  assert.match(result.weekly_summary, /1 mood check-ins/);
  assert.match(result.weekly_summary, /1 messages/);
  assert.match(result.weekly_summary, /1 voice reflections/);
  assert.match(result.weekly_summary, /1 breathing sessions/);
  assert.equal(result.insights[1], 'Messages sent to Wolfie: 1');
  assert.equal(result.best_day_of_week, '');
});

test('excludes future-dated activity from the seven-day summary', () => {
  const result = buildUserInsights({
    moods: [{ mood: '🙂', emotion: 'Happy', score: 90, created_at: now + 1000 }],
    chats: [], voiceReflections: [], breathingSessions: [], now
  });
  assert.match(result.weekly_summary, /No saved activity/);
});
