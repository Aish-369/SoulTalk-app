/**
 * Product analytics client.
 * Only event names are sent to the server; identifiers and event properties
 * are intentionally not persisted or transmitted.
 */

export type AnalyticsEventType =
  | 'install'
  | 'first_app_open'
  | 'onboarding_completion'
  | 'account_creation'
  | 'first_conversation'
  | 'first_ai_response'
  | 'message_sent'
  | 'session_start'
  | 'session_end'
  | 'retention_1d'
  | 'retention_7d'
  | 'retention_30d'
  | 'feature_usage'
  | 'voice_usage'
  | 'mood_feature_usage'
  | 'chat_abandonment'
  | 'crash_rate'
  | 'api_failure'
  | 'subscription_conversion';

export interface AnalyticsAggregateMetrics {
  totalInstalls: number;
  firstAppOpens: number;
  onboardingCompletions: number;
  accountsCreated: number;
  firstConversations: number;
  firstAiResponses: number;
  totalMessagesSent: number;
  totalSessions: number;
  averageMessagesPerSession: number;
  averageSessionDurationSec: number | null;
  retention1DayPct: number | null;
  retention7DayPct: number | null;
  retention30DayPct: number | null;
  voiceUsageCount: number;
  moodFeatureUsageCount: number;
  chatAbandonmentCount: number;
  totalCrashes: number;
  crashRatePct: number | null;
  apiFailureCount: number;
  apiSuccessRatePct: number | null;
  subscriptionConversions: number;
  featureUsageBreakdown: Record<string, number>;
}

const STORAGE_KEYS = {
  INSTALL_TIME: 'soultalk_install_timestamp',
  SESSION_MSG_COUNT: 'soultalk_session_msg_count',
  FIRST_CONV_RECORDED: 'soultalk_first_conv_done',
  FIRST_AI_RECORDED: 'soultalk_first_ai_done',
  ONBOARDING_DONE: 'soultalk_onboarding_analytics_done',
  RETENTION_1D: 'soultalk_ret_1d_done',
  RETENTION_7D: 'soultalk_ret_7d_done',
  RETENTION_30D: 'soultalk_ret_30d_done'
};

class AnalyticsManager {
  private messageCountInSession: number = 0;
  private isFlushing: boolean = false;
  private eventQueue: AnalyticsEventType[] = [];

  constructor() {
    this.initSession();
  }

  public initSession() {
    this.messageCountInSession = 0;

    // Remove legacy client-side analytics identifiers and buffered event payloads.
    for (const key of ['soultalk_anon_user_id', 'soultalk_current_session_id', 'soultalk_local_analytics_buffer', 'soultalk_session_start_time', 'soultalk_session_msg_count']) {
      localStorage.removeItem(key);
    }

    // Check Install & First Open
    const installTime = localStorage.getItem(STORAGE_KEYS.INSTALL_TIME);
    if (!installTime) {
      const now = Date.now();
      localStorage.setItem(STORAGE_KEYS.INSTALL_TIME, now.toString());
      this.track('install');
      this.track('first_app_open');
    }

    this.track('session_start');

    this.checkRetentionMilestones();

    // Hook unhandled errors for crash analytics
    if (typeof window !== 'undefined') {
      window.addEventListener('error', (e) => {
        this.trackCrash(e.message || 'Script error', e.filename);
      });
      window.addEventListener('unhandledrejection', (e) => {
        this.trackCrash(e.reason?.message || 'Unhandled Promise Rejection');
      });
    }
  }

  private checkRetentionMilestones() {
    const installTimeStr = localStorage.getItem(STORAGE_KEYS.INSTALL_TIME);
    if (!installTimeStr) return;

    const installTime = parseInt(installTimeStr, 10);
    const daysSinceInstall = (Date.now() - installTime) / (1000 * 60 * 60 * 24);

    if (daysSinceInstall >= 1 && !localStorage.getItem(STORAGE_KEYS.RETENTION_1D)) {
      localStorage.setItem(STORAGE_KEYS.RETENTION_1D, 'true');
      this.track('retention_1d', { daysSinceInstall: Math.floor(daysSinceInstall) });
    }

    if (daysSinceInstall >= 7 && !localStorage.getItem(STORAGE_KEYS.RETENTION_7D)) {
      localStorage.setItem(STORAGE_KEYS.RETENTION_7D, 'true');
      this.track('retention_7d', { daysSinceInstall: Math.floor(daysSinceInstall) });
    }

    if (daysSinceInstall >= 30 && !localStorage.getItem(STORAGE_KEYS.RETENTION_30D)) {
      localStorage.setItem(STORAGE_KEYS.RETENTION_30D, 'true');
      this.track('retention_30d', { daysSinceInstall: Math.floor(daysSinceInstall) });
    }
  }

  /**
   * Main tracking method (Privacy-Guaranteed)
   */
  public track(eventType: AnalyticsEventType, _properties?: Record<string, string | number | boolean | undefined>) {
    // Retain only the allowlisted event name in volatile memory.
    this.eventQueue.push(eventType);
    void this.flush();
  }

  public async flush() {
    if (this.isFlushing || this.eventQueue.length === 0) return;
    this.isFlushing = true;
    const batch = this.eventQueue.splice(0, 100);
    try {
      // Only allowlisted event names leave the client; no IDs, timestamps, or properties.
      const response = await fetch('/api/analytics/track', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ events: batch.map(eventType => ({ eventType })) })
      });
      if (!response.ok) throw new Error('Analytics request failed');
    } catch {
      // Best-effort telemetry: drop failed batches rather than persist identifiers or metadata.
    } finally {
      this.isFlushing = false;
      if (this.eventQueue.length > 0) void this.flush();
    }
  }

  // Specialized High-Leverage Lifecycle Trackers
  public trackOnboardingCompletion(chosenCompanion: string, stepCount: number) {
    if (!localStorage.getItem(STORAGE_KEYS.ONBOARDING_DONE)) {
      localStorage.setItem(STORAGE_KEYS.ONBOARDING_DONE, 'true');
      this.track('onboarding_completion', { chosenCompanion, stepCount });
    }
  }

  public trackAccountCreation(authMethod: 'email' | 'google' | 'guest') {
    this.track('account_creation', { authMethod });
  }

  public trackMessageSent(length: number, isVoice: boolean = false) {
    this.messageCountInSession += 1;
    this.track('message_sent', {
      lengthBucket: length < 50 ? 'short' : length < 200 ? 'medium' : 'long',
      isVoice,
      messagesInCurrentSession: this.messageCountInSession
    });

    if (!localStorage.getItem(STORAGE_KEYS.FIRST_CONV_RECORDED)) {
      localStorage.setItem(STORAGE_KEYS.FIRST_CONV_RECORDED, 'true');
      this.track('first_conversation', { isVoice });
    }
  }

  public trackSuccessfulAiResponse(latencyMs: number, ragExemplarsCount: number, _emotion: string) {
    if (!localStorage.getItem(STORAGE_KEYS.FIRST_AI_RECORDED)) {
      localStorage.setItem(STORAGE_KEYS.FIRST_AI_RECORDED, 'true');
      this.track('first_ai_response', { latencyBucketMs: latencyMs < 1000 ? '<1s' : latencyMs < 3000 ? '1-3s' : '>3s' });
    }
    this.track('feature_usage', {
      feature: 'ai_response_generation',
      latencyBucketMs: latencyMs < 1000 ? '<1s' : latencyMs < 3000 ? '1-3s' : '>3s',
      ragExemplarsCount,
    });
  }

  public trackFeatureUsage(featureName: string, meta?: Record<string, string | number | boolean>) {
    this.track('feature_usage', { feature: featureName, ...(meta || {}) });
  }

  public trackVoiceUsage(mode: 'stt_mic' | 'tts_playback', durationSec: number = 0) {
    this.track('voice_usage', { mode, durationSec });
  }

  public trackMoodFeatureUsage(action: 'log_entry' | 'weather_view' | 'trend_explore', _mood?: string) {
    this.track('mood_feature_usage', { action });
  }

  public trackChatAbandonment(typedChars: number) {
    if (typedChars > 3) {
      this.track('chat_abandonment', { typedCharsBucket: typedChars < 20 ? 'short' : 'long' });
    }
  }

  public trackApiFailure(_endpoint: string, statusCode: number, _reason: string) {
    this.track('api_failure', { statusCode });
  }

  public trackCrash(_errorMsg: string, _file?: string) {
    this.track('crash_rate');
  }

  public trackSubscriptionConversion(tier: 'free_sanctuary' | 'pro_serenity' | 'lifetime_guardian', price: number) {
    this.track('subscription_conversion', { tier, price });
  }

  public endSession() {
    this.track('session_end');
    this.flush();
  }
}

export const analytics = new AnalyticsManager();
