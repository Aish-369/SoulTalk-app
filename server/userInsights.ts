export interface InsightMoodRecord { mood: string; emotion: string; score: number; created_at: number; }
export interface InsightChatRecord { role: string; emotion: string; created_at: number; }
export interface UserInsightsInput {
  moods: InsightMoodRecord[];
  chats: InsightChatRecord[];
  voiceReflections: Array<{ created_at: number }>;
  breathingSessions: Array<{ created_at: number }>;
  now?: number;
}

/** Builds factual activity summaries from persisted records only. */
export function buildUserInsights(input: UserInsightsInput) {
  const now = input.now ?? Date.now();
  const weekStart = now - 7 * 24 * 60 * 60 * 1000;
  const recent = (createdAt: number) => Number.isFinite(createdAt) && createdAt >= weekStart && createdAt <= now;
  const userChats = input.chats.filter((chat) => chat.role === 'user');
  const recentMoodCount = input.moods.filter((item) => recent(Number(item.created_at))).length;
  const recentChatCount = userChats.filter((item) => recent(Number(item.created_at))).length;
  const recentVoiceCount = input.voiceReflections.filter((item) => recent(Number(item.created_at))).length;
  const recentBreathingCount = input.breathingSessions.filter((item) => recent(Number(item.created_at))).length;

  const emotionCounts: Record<string, number> = {};
  for (const mood of input.moods) {
    const emotion = (mood.emotion || mood.mood || '').trim();
    if (emotion) emotionCounts[emotion] = (emotionCounts[emotion] || 0) + 1;
  }
  for (const chat of userChats) {
    const emotion = (chat.emotion || '').trim();
    if (emotion) emotionCounts[emotion] = (emotionCounts[emotion] || 0) + 1;
  }

  const topEmotions = Object.entries(emotionCounts).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([emotion]) => emotion);
  const weeklyActivity = recentMoodCount + recentChatCount + recentVoiceCount + recentBreathingCount;

  return {
    weekly_summary: weeklyActivity === 0
      ? 'No saved activity was recorded in the last 7 days.'
      : `In the last 7 days, you saved ${recentMoodCount} mood check-ins, ${recentChatCount} messages, ${recentVoiceCount} voice reflections, and ${recentBreathingCount} breathing sessions.`,
    achievements: [
      ...(input.moods.length > 0 ? ['Saved a mood check-in'] : []),
      ...(input.voiceReflections.length > 0 ? ['Saved a voice reflection'] : []),
      ...(input.breathingSessions.length > 0 ? ['Completed a breathing session'] : [])
    ],
    growth_areas: [],
    personalized_encouragement: 'Use check-ins and reflections whenever they are helpful to you.',
    insights: [
      `Saved mood check-ins: ${input.moods.length}`,
      `Messages sent to Wolfie: ${userChats.length}`,
      `Saved voice reflections: ${input.voiceReflections.length}`,
      `Completed breathing sessions: ${input.breathingSessions.length}`
    ],
    most_common_emotion: topEmotions[0] || '',
    best_day_of_week: '',
    most_positive_time: '',
    stress_triggers: '',
    mood_improvement_factors: ''
  };
}
