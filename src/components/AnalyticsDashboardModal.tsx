import React, { useEffect, useState } from 'react';
import {
  BarChart3,
  Users,
  Activity,
  ShieldCheck,
  TrendingUp,
  Flame,
  RefreshCw,
  X,
  Layers,
  Clock,
  Mic,
  Zap,
  Lock
} from 'lucide-react';
import { AnalyticsAggregateMetrics } from '../utils/analytics';

interface AnalyticsDashboardModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export const AnalyticsDashboardModal: React.FC<AnalyticsDashboardModalProps> = ({ isOpen, onClose }) => {
  const [metrics, setMetrics] = useState<AnalyticsAggregateMetrics | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [activeTab, setActiveTab] = useState<'funnel' | 'retention' | 'features' | 'reliability'>('funnel');

  const fetchMetrics = async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/analytics/metrics');
      if (!res.ok) throw new Error('Analytics metrics request failed');
      const data = await res.json();
      setMetrics(data.metrics ?? null);
    } catch (e) {
      console.error('Failed to fetch analytics metrics:', e);
      setMetrics(null);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (isOpen) void fetchMetrics();
  }, [isOpen]);

  if (!isOpen) return null;

  const installs = metrics?.totalInstalls ?? 0;
  const funnelSteps = [
    { label: '1. App Install', count: installs, rate: installs ? '100%' : 'N/A' },
    { label: '2. First App Open', count: metrics?.firstAppOpens ?? 0, rate: installs ? `${Math.round(((metrics?.firstAppOpens ?? 0) / installs) * 100)}%` : 'N/A' },
    { label: '3. Onboarding Done', count: metrics?.onboardingCompletions ?? 0, rate: installs ? `${Math.round(((metrics?.onboardingCompletions ?? 0) / installs) * 100)}%` : 'N/A' },
    { label: '4. Account Created', count: metrics?.accountsCreated ?? 0, rate: installs ? `${Math.round(((metrics?.accountsCreated ?? 0) / installs) * 100)}%` : 'N/A' },
    { label: '5. First Conversation', count: metrics?.firstConversations ?? 0, rate: installs ? `${Math.round(((metrics?.firstConversations ?? 0) / installs) * 100)}%` : 'N/A' },
    { label: '6. First AI Response', count: metrics?.firstAiResponses ?? 0, rate: installs ? `${Math.round(((metrics?.firstAiResponses ?? 0) / installs) * 100)}%` : 'N/A' }
  ];
  const voiceCount = metrics?.voiceUsageCount ?? 0;
  const messageCount = metrics?.totalMessagesSent ?? 0;
  const voiceShareDenominator = voiceCount + messageCount;
  const averageDuration = metrics?.averageSessionDurationSec;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-sm animate-fade-in">
      <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-4xl max-h-[90vh] flex flex-col overflow-hidden">
        <div className="px-6 py-5 border-b border-slate-100 flex items-center justify-between bg-gradient-to-r from-teal-50/50 via-sky-50/30 to-white">
          <div className="flex items-center gap-3">
            <div className="p-2.5 rounded-xl bg-teal-500 text-white shadow-sm shadow-teal-500/20"><BarChart3 className="w-5 h-5" /></div>
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-lg font-bold text-slate-800 tracking-tight">SoulTalk Product & Growth Analytics</h2>
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-100 text-emerald-800">Process-local Telemetry</span>
              </div>
              <p className="text-xs text-slate-500">Aggregate counters only • Reset when the server restarts</p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button onClick={fetchMetrics} disabled={loading} className="p-2 text-slate-500 hover:text-teal-600 hover:bg-slate-100 rounded-lg transition-colors" title="Refresh Telemetry">
              <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
            </button>
            <button onClick={onClose} className="p-2 text-slate-400 hover:text-slate-600 hover:bg-slate-100 rounded-lg transition-colors"><X className="w-5 h-5" /></button>
          </div>
        </div>

        <div className="px-6 border-b border-slate-100 bg-slate-50/50 flex gap-4 overflow-x-auto text-xs font-medium">
          {[
            { id: 'funnel', label: 'Activation Funnel', icon: TrendingUp },
            { id: 'retention', label: 'Retention & Sessions', icon: Flame },
            { id: 'features', label: 'Feature & Voice Usage', icon: Layers },
            { id: 'reliability', label: 'System Health & Errors', icon: ShieldCheck }
          ].map((tab) => {
            const Icon = tab.icon;
            const isActive = activeTab === tab.id;
            return (
              <button key={tab.id} onClick={() => setActiveTab(tab.id as typeof activeTab)}
                className={`py-3 px-2 border-b-2 flex items-center gap-2 transition-all whitespace-nowrap ${isActive ? 'border-teal-600 text-teal-700 font-semibold' : 'border-transparent text-slate-500 hover:text-slate-700 hover:border-slate-300'}`}>
                <Icon className="w-4 h-4" /><span>{tab.label}</span>
              </button>
            );
          })}
        </div>

        <div className="p-6 overflow-y-auto space-y-6">
          {loading && !metrics ? (
            <div className="py-20 text-center space-y-3"><RefreshCw className="w-8 h-8 text-teal-500 animate-spin mx-auto" /><p className="text-sm text-slate-500">Loading available telemetry...</p></div>
          ) : !metrics ? (
            <div className="py-16 text-center text-sm text-slate-500">Analytics data is currently unavailable. Please try refreshing.</div>
          ) : (
            <>
              {activeTab === 'funnel' && (
                <div className="space-y-6 animate-fade-in">
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                    <div className="p-4 rounded-xl bg-slate-50 border border-slate-200"><span className="text-[11px] font-semibold text-slate-500 uppercase">Total Installs</span><p className="text-2xl font-bold text-slate-800 mt-1">{metrics.totalInstalls}</p><span className="text-[11px] text-slate-500">Observed since server start</span></div>
                    <div className="p-4 rounded-xl bg-slate-50 border border-slate-200"><span className="text-[11px] font-semibold text-slate-500 uppercase">Onboarding Rate</span><p className="text-2xl font-bold text-teal-700 mt-1">{installs ? `${Math.round(((metrics.onboardingCompletions / installs) * 100))}%` : 'N/A'}</p><span className="text-[11px] text-slate-500">Based on observed install events</span></div>
                    <div className="p-4 rounded-xl bg-slate-50 border border-slate-200"><span className="text-[11px] font-semibold text-slate-500 uppercase">First Conversation Rate</span><p className="text-2xl font-bold text-sky-700 mt-1">{installs ? `${Math.round(((metrics.firstConversations / installs) * 100))}%` : 'N/A'}</p><span className="text-[11px] text-slate-500">Based on observed install events</span></div>
                    <div className="p-4 rounded-xl bg-slate-50 border border-slate-200"><span className="text-[11px] font-semibold text-slate-500 uppercase">Subscription Events</span><p className="text-2xl font-bold text-indigo-700 mt-1">{metrics.subscriptionConversions}</p><span className="text-[11px] text-slate-500">Observed since server start</span></div>
                  </div>
                  <div className="p-5 rounded-2xl bg-white border border-slate-200 shadow-sm space-y-4">
                    <h3 className="text-sm font-bold text-slate-800 flex items-center justify-between"><span>User Activation Funnel</span><span className="text-xs font-normal text-slate-500">Observed event counts</span></h3>
                    <div className="space-y-3">
                      {funnelSteps.map((step, idx) => {
                        const pct = step.rate === 'N/A' ? 0 : Number.parseInt(step.rate, 10);
                        return <div key={idx} className="space-y-1"><div className="flex justify-between text-xs font-medium text-slate-700"><span>{step.label}</span><span>{step.count} events ({step.rate})</span></div><div className="w-full h-3 rounded-full bg-slate-100 overflow-hidden"><div className="h-full rounded-full bg-gradient-to-r from-teal-500 to-sky-500 transition-all duration-500" style={{ width: `${Math.min(100, pct)}%` }} /></div></div>;
                      })}
                    </div>
                  </div>
                </div>
              )}

              {activeTab === 'retention' && (
                <div className="space-y-6 animate-fade-in">
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                    {[
                      { label: '1-Day Retention', value: metrics.retention1DayPct },
                      { label: '7-Day Retention', value: metrics.retention7DayPct },
                      { label: '30-Day Retention', value: metrics.retention30DayPct }
                    ].map((item) => <div key={item.label} className="p-5 rounded-2xl bg-slate-50 border border-slate-200"><span className="text-xs font-bold text-slate-700 uppercase">{item.label}</span><p className="text-3xl font-extrabold text-slate-900 mt-2">{item.value ?? 'N/A'}{item.value == null ? '' : '%'}</p><p className="text-xs text-slate-600 mt-1">Requires durable cohort tracking</p></div>)}
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-4">
                    <div className="p-4 rounded-xl bg-slate-50 border border-slate-200"><div className="flex items-center gap-2 text-slate-500 text-xs font-semibold"><Users className="w-4 h-4 text-teal-600" /><span>Total Sessions</span></div><p className="text-2xl font-bold text-slate-800 mt-1">{metrics.totalSessions}</p></div>
                    <div className="p-4 rounded-xl bg-slate-50 border border-slate-200"><div className="flex items-center gap-2 text-slate-500 text-xs font-semibold"><Activity className="w-4 h-4 text-sky-600" /><span>Messages / Session</span></div><p className="text-2xl font-bold text-slate-800 mt-1">{metrics.totalSessions ? metrics.averageMessagesPerSession : 'N/A'}{metrics.totalSessions ? ' msgs' : ''}</p></div>
                    <div className="p-4 rounded-xl bg-slate-50 border border-slate-200"><div className="flex items-center gap-2 text-slate-500 text-xs font-semibold"><Clock className="w-4 h-4 text-amber-600" /><span>Avg Session Duration</span></div><p className="text-2xl font-bold text-slate-800 mt-1">{averageDuration == null ? 'N/A' : `${Math.floor(averageDuration / 60)}m ${averageDuration % 60}s`}</p></div>
                  </div>
                </div>
              )}

              {activeTab === 'features' && (
                <div className="space-y-6 animate-fade-in">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div className="p-5 rounded-2xl bg-white border border-slate-200 shadow-sm space-y-4">
                      <h4 className="text-xs font-bold text-slate-800 uppercase flex items-center gap-2"><Mic className="w-4 h-4 text-teal-600" /><span>Voice vs. Text Events</span></h4>
                      <div className="space-y-3">
                        <div className="flex justify-between text-xs text-slate-600"><span>Voice Interactions</span><span className="font-bold text-teal-700">{voiceCount}</span></div>
                        <div className="w-full h-2.5 rounded-full bg-slate-100 overflow-hidden"><div className="h-full rounded-full bg-teal-500" style={{ width: `${voiceShareDenominator ? Math.round((voiceCount / voiceShareDenominator) * 100) : 0}%` }} /></div>
                        <div className="flex justify-between text-xs text-slate-600"><span>Mood Feature Events</span><span className="font-bold text-sky-700">{metrics.moodFeatureUsageCount}</span></div>
                      </div>
                    </div>
                    <div className="p-5 rounded-2xl bg-white border border-slate-200 shadow-sm space-y-3">
                      <h4 className="text-xs font-bold text-slate-800 uppercase flex items-center gap-2"><Zap className="w-4 h-4 text-amber-600" /><span>Feature Breakdown</span></h4>
                      <div className="space-y-2 max-h-44 overflow-y-auto pr-1">
                        {Object.keys(metrics.featureUsageBreakdown).length ? Object.entries(metrics.featureUsageBreakdown).map(([name, count]) => <div key={name} className="flex items-center justify-between text-xs py-1.5 px-2.5 rounded-lg bg-slate-50"><span className="text-slate-700 font-medium">{name}</span><span className="text-slate-900 font-bold">{count}</span></div>) : <p className="text-xs text-slate-500">No feature breakdown data is currently collected.</p>}
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {activeTab === 'reliability' && (
                <div className="space-y-6 animate-fade-in">
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                    <div className="p-4 rounded-xl bg-slate-50 border border-slate-200"><span className="text-[11px] font-semibold text-slate-600 uppercase">API Success Rate</span><p className="text-2xl font-bold text-slate-900 mt-1">{metrics.apiSuccessRatePct == null ? 'N/A' : `${metrics.apiSuccessRatePct}%`}</p></div>
                    <div className="p-4 rounded-xl bg-slate-50 border border-slate-200"><span className="text-[11px] font-semibold text-slate-600 uppercase">Crash Rate</span><p className="text-2xl font-bold text-slate-900 mt-1">{metrics.crashRatePct == null ? 'N/A' : `${metrics.crashRatePct}%`}</p><span className="text-[11px] text-slate-600">Counted error events only</span></div>
                    <div className="p-4 rounded-xl bg-slate-50 border border-slate-200"><span className="text-[11px] font-semibold text-slate-600 uppercase">Chat Abandonment Events</span><p className="text-2xl font-bold text-slate-900 mt-1">{metrics.chatAbandonmentCount}</p></div>
                    <div className="p-4 rounded-xl bg-slate-50 border border-slate-200"><span className="text-[11px] font-semibold text-slate-600 uppercase">Total Message Events</span><p className="text-2xl font-bold text-slate-900 mt-1">{metrics.totalMessagesSent}</p></div>
                  </div>
                  <div className="p-5 rounded-2xl bg-slate-900 text-white space-y-3">
                    <div className="flex items-center gap-2 text-teal-400 font-bold text-xs uppercase tracking-wider"><Lock className="w-4 h-4" /><span>Telemetry data handling</span></div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs text-slate-300">
                      <div className="flex items-center gap-2"><span className="w-2 h-2 rounded-full bg-teal-400" /><span>Conversation text is not accepted by the analytics endpoint</span></div>
                      <div className="flex items-center gap-2"><span className="w-2 h-2 rounded-full bg-teal-400" /><span>Server stores aggregate event counters only</span></div>
                      <div className="flex items-center gap-2"><span className="w-2 h-2 rounded-full bg-teal-400" /><span>No compliance certification is implied by this dashboard</span></div>
                      <div className="flex items-center gap-2"><span className="w-2 h-2 rounded-full bg-teal-400" /><span>Telemetry counters reset when the server restarts</span></div>
                    </div>
                  </div>
                </div>
              )}
            </>
          )}
        </div>

        <div className="px-6 py-4 border-t border-slate-100 bg-slate-50 flex items-center justify-between">
          <div className="flex items-center gap-2 text-xs text-slate-500"><ShieldCheck className="w-4 h-4 text-teal-600" /><span>Aggregate telemetry • Process memory only</span></div>
          <button onClick={onClose} className="px-4 py-2 text-xs font-semibold rounded-xl bg-slate-800 hover:bg-slate-900 text-white transition-colors">Close Dashboard</button>
        </div>
      </div>
    </div>
  );
};
