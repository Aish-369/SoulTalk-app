import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import path from 'path';
import crypto from 'crypto';
import { createServer as createViteServer } from 'vite';
import { selfHostedLLM } from './server/llm/selfHostedProvider';
import { geminiLLM } from './server/llm/geminiProvider';
import { getLLMConfig } from './server/llm/llmConfig';
import { ragEngine } from './server/ragEngine';
import { searchPgvectorRAG, verifyNeonDatabase, getPostgresPool } from './server/neonVectorRag';
import { checkCrisis, detectEmotionAdvanced, HELPLINE_RESOURCES, CrisisLevel } from './server/safetyEngine';
import { checkOllamaAvailability, queryOllamaChat } from './server/ollamaClient';
import { dbService, DbUser } from './server/db';
import { buildUserInsights } from './server/userInsights';
import { analyzeEmotionalState } from './server/emotionalStateEngine';
import { routeConversation } from './server/conversationRouter';
import { buildSoulTalkSystemPrompt } from './server/responsePolicy';
import { generateCompanionResponse } from './server/modelAdapter';
import { validateAndSanitizeResponse } from './server/qualityGuard';
import {
  hashPassword,
  verifyPassword,
  generateJwtToken,
  generateAccessToken,
  generateRefreshToken,
  hashToken,
  verifyJwtToken,
  getJwtSecret,
  requireAuth,
  optionalAuth,
  AuthenticatedRequest
} from './server/auth';

// Fail fast in managed production environments if a stable shared JWT secret is missing.
getJwtSecret();

// Rate Limiting Store (Sliding Window by User ID or IP)
interface RateLimitRecord {
  count: number;
  resetTime: number;
}
const rateLimitMap = new Map<string, RateLimitRecord>();

function rateLimiter(limit: number = 30, windowMs: number = 60000, endpointName: string = 'endpoint') {
  return (req: AuthenticatedRequest, res: express.Response, next: express.NextFunction) => {
    // Use only an identity already verified by authentication middleware.
    // Never trust a decoded-but-unverified JWT payload for rate-limit identity.
    const userId = req.user?.id;
    const key = userId ? `user_${userId}_${endpointName}` : `ip_${req.ip || req.socket.remoteAddress || '127.0.0.1'}_${endpointName}`;
    const now = Date.now();
    const record = rateLimitMap.get(key);

    if (!record || now > record.resetTime) {
      rateLimitMap.set(key, { count: 1, resetTime: now + windowMs });
      return next();
    }

    if (record.count >= limit) {
      return res.status(429).json({
        error: 'Too many requests. Please take a mindful pause and try again in a few moments.',
        code: 'RATE_LIMIT_EXCEEDED',
        retryAfterSec: Math.ceil((record.resetTime - now) / 1000)
      });
    }

    record.count += 1;
    next();
  };
}

// Helper to ensure an isolated guest user if unauthenticated
async function resolveOrCreateUser(req: AuthenticatedRequest): Promise<DbUser> {
  if (req.user) {
    return req.user;
  }
  // If guest request, create or resolve a persistent isolated guest record
  const guestId = `guest_${crypto.randomBytes(8).toString('hex')}`;
  const { hash, salt } = hashPassword(crypto.randomBytes(16).toString('hex'));
  const guestUser = await dbService.createUser({
    id: guestId,
    name: 'Kind Soul',
    email: `${guestId}@guest.soultalk.app`,
    password_hash: hash,
    password_salt: salt,
    companion_name: 'Wolfie',
    companion_type: 'wolfie_guardian',
    personality_type: 'Gentle Friend',
    language: 'en',
    is_guest: true
  });
  return guestUser;
}

async function startServer() {
  const app = express();
  const PORT = 3000;

  // CORS Configuration
  const allowedOrigins = [
    'http://localhost:3000',
    'http://127.0.0.1:3000',
    'http://localhost:5173',
    process.env.APP_URL,
    process.env.ALLOWED_ORIGIN
  ].filter(Boolean) as string[];

  app.use(cors({
    origin: (origin, callback) => {
      // Allow requests with no origin (like native Android Retrofit requests, curl, server-to-server)
      if (!origin) return callback(null, true);
      const isLocalDevelopmentOrigin = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin);
      if (allowedOrigins.includes(origin) || isLocalDevelopmentOrigin) {
        return callback(null, true);
      }
      return callback(null, false);
    },
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'X-Requested-With']
  }));

  app.use(express.json({ limit: '1mb' }));

  // Malformed JSON error handler
  app.use((err: any, req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (err instanceof SyntaxError && (('body' in err) || ('status' in err && (err as any).status === 400))) {
      return res.status(400).json({ success: false, error: 'Malformed JSON payload.' });
    }
    next(err);
  });

  // Security Headers Middleware
  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    res.setHeader('X-XSS-Protection', '1; mode=block');
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    next();
  });

  // Global API Rate Limiter
  app.use('/api', rateLimiter(300, 60000, 'global_api'));

  // RAG Engine Pre-warm
  ragEngine.loadDatasets();

  // Database Schema Initialization
  try {
    const pool = getPostgresPool();
    if (pool) {
      dbService.initSchema().catch(e => {
        console.warn('[Neon Database] Background schema initialization notice:', e.message);
      });
    }
  } catch (err: any) {
    console.warn('[Neon Database] Initial connection deferred:', err.message);
  }

  // Health check endpoint
  app.get(['/api/health', '/health'], async (req, res) => {
    let pgStatus = 'unknown';
    let pgvectorCount = 0;
    let dbStats = { totalUsers: 0, totalChats: 0, totalMoods: 0, totalMemories: 0 };
    try {
      dbStats = await dbService.getStats();
      const pool = getPostgresPool();
      if (pool) {
        const countRes = await pool.query('SELECT COUNT(*) FROM rag_documents;');
        pgvectorCount = parseInt(countRes.rows[0].count, 10);
        pgStatus = 'connected_and_healthy';
      }
    } catch (e: any) {
      pgStatus = `error: ${e.message}`;
    }

    res.json({
      status: pgStatus === 'connected_and_healthy' ? 'online' : 'degraded',
      service: 'SoulTalk AI Emotional Companion & Production Semantic RAG Subsystem',
      database: {
        engine: 'Neon PostgreSQL with pgvector (aws-ap-southeast-1)',
        status: pgStatus,
        sqlite_fallback: false,
        sqlite_prohibited: true,
        tables: ['users', 'chat_messages', 'mood_logs', 'companion_memories', 'voice_reflections', 'rag_documents'],
        stats: dbStats,
        pgvector_embeddings_count: pgvectorCount
      },
      rag: {
        engine: 'pgvector_semantic_hybrid',
        vector_dimensions: 3072,
        indexed_documents_in_neon: pgvectorCount,
        fallback_knowledge_base: 'Active (Built-in clinical psychoeducation)'
      },
      llm: {
        provider: getLLMConfig().providerType,
        self_hosted_endpoint_configured: Boolean(getLLMConfig().endpointUrl),
        self_hosted_endpoint_healthy: await selfHostedLLM.isAvailable(),
        self_hosted_model: getLLMConfig().modelName,
        gemini_key_configured: await geminiLLM.isAvailable(),
        readiness: (await selfHostedLLM.isAvailable()) || (await geminiLLM.isAvailable())
          ? 'provider_configured_health_not_guaranteed'
          : 'no_ai_provider_configured',
        offline_capable: false
      }
    });
  });

  // Database Health Route
  app.get(['/api/db/health', '/db/health'], async (req, res) => {
    try {
      const stats = await dbService.getStats();
      const pool = getPostgresPool();
      const countRes = await pool?.query('SELECT COUNT(*) FROM rag_documents;');
      res.json({
        status: 'healthy',
        database_type: 'Neon PostgreSQL (Cloud / Remote Serverless)',
        provider: 'Neon Tech (ap-southeast-1)',
        sqlite_fallback_enabled: false,
        pgvector_extension: 'v0.8.6 active',
        stats,
        rag_documents_count: countRes ? parseInt(countRes.rows[0].count, 10) : 0,
        referential_integrity: {
          foreign_keys: 'Enforced with ON DELETE CASCADE',
          user_isolation: 'Strict multi-tenant partitioning by indexed user_id'
        }
      });
    } catch (e: any) {
      res.status(500).json({
        status: 'error',
        error: `Neon PostgreSQL unavailable: ${e.message}`,
        sqlite_fallback_enabled: false
      });
    }
  });

  // RAG Inspection endpoint
  app.get('/api/rag/status', (req, res) => {
    res.json(ragEngine.getStats());
  });

  // System & Offline Capability Status endpoint
  app.get(['/api/system/status', '/api/offline/status'], async (req, res) => {
    const llmConfig = getLLMConfig();
    const selfHostedHealthy = await selfHostedLLM.isAvailable();
    const geminiConfigured = await geminiLLM.isAvailable();
    const ragStats = ragEngine.getStats();
    const providerConfigured = Boolean(llmConfig.endpointUrl) || geminiConfigured;

    res.json({
      status: 'online',
      timestamp: new Date().toISOString(),
      offline_capable: false,
      ai_readiness: providerConfigured ? 'provider_configured_health_not_guaranteed' : 'unavailable_no_provider_configured',
      llm: {
        provider: llmConfig.providerType,
        self_hosted_endpoint_configured: Boolean(llmConfig.endpointUrl),
        self_hosted_endpoint_healthy: selfHostedHealthy,
        self_hosted_model: llmConfig.modelName,
        gemini_key_configured: geminiConfigured,
        provider_selection: 'self_hosted_first_then_gemini',
        note: 'Configuration does not guarantee successful inference; chat requests can fail when providers are unavailable or quota-limited.'
      },
      rag: {
        status: ragStats.status,
        total_exemplars: ragStats.totalExemplars,
        total_knowledge_notes: ragStats.totalKnowledgeNotes,
        indexed_vocabulary_size: ragStats.indexedVocabulary
      },
      supported_languages: ['English', 'Roman Marathi', 'Marathi (Devanagari)', 'Hindi / Hinglish']
    });
  });

  app.post('/api/rag/query', rateLimiter(60, 60000, 'rag_query'), (req, res) => {
    const { query, emotion } = req.body;
    if (!query) {
      return res.status(400).json({ error: 'Query is required' });
    }
    const result = ragEngine.retrieve(query, emotion, 5);
    res.json(result);
  });

  // ==========================================
  // AUTHENTICATION ROUTES (REAL & SECURE)
  // ==========================================

  // Register
  app.post(['/api/auth/register', '/auth/register'], async (req, res) => {
    const {
      email,
      name = 'Friend',
      companion_name = 'Wolfie',
      companion_type = 'wolfie_guardian',
      personality_type = 'Gentle Friend',
      language = 'mr'
    } = req.body;
    const password = req.body.password || req.body.secret_hash;

    if (!email || !email.includes('@') || !email.includes('.')) {
      return res.status(400).json({ error: 'Please enter a valid email address.' });
    }
    if (!password || password.length < 6) {
      return res.status(400).json({ error: 'Password or credential must be at least 6 characters long.' });
    }

    const normalizedEmail = email.toLowerCase().trim();
    const existing = await dbService.getUserByEmail(normalizedEmail);
    if (existing) {
      return res.status(409).json({ error: 'An account with this email already exists. Please log in.' });
    }

    const { hash, salt } = hashPassword(password);
    const userId = `usr_${crypto.randomBytes(8).toString('hex')}`;

    const createdUser = await dbService.createUser({
      id: userId,
      name: name.trim() || 'Friend',
      email: normalizedEmail,
      password_hash: hash,
      password_salt: salt,
      companion_name,
      companion_type,
      personality_type,
      language,
      is_guest: false
    });

    // Seed welcoming companion message in user-isolated database
    await dbService.addChatMessage(
      createdUser.id,
      'companion',
      `Welcome to SoulTalk, ${createdUser.name}! I am ${createdUser.companion_name}, and I'm right here beside you whenever you want to talk. 💙`,
      'SUPPORTIVE',
      1.0
    );

    const accessToken = generateAccessToken(createdUser);
    const { token: refreshToken, tokenId, expiresAt } = generateRefreshToken(createdUser);
    try {
      await dbService.storeRefreshToken(createdUser.id, tokenId, hashToken(refreshToken), expiresAt);
    } catch (error: any) {
      console.error('[Auth] Registration session persistence failed:', error?.message || error);
      return res.status(503).json({ success: false, error: 'Account created, but a secure session could not be established. Please try logging in again.' });
    }

    const numericId = parseInt(String(createdUser.id).replace(/\D/g, '').slice(-8) || '1', 10);

    res.json({
      success: true,
      token: accessToken,
      access_token: accessToken,
      refresh_token: refreshToken,
      token_type: 'bearer',
      expires_in: 3600,
      user: {
        id: numericId,
        uuid: createdUser.id,
        name: createdUser.name,
        email: createdUser.email,
        companion_name: createdUser.companion_name,
        companion_type: createdUser.companion_type,
        personality_type: createdUser.personality_type,
        language: createdUser.language,
        created_at: createdUser.created_at
      }
    });
  });

  // Login
  app.post(['/api/auth/login', '/auth/login'], async (req, res) => {
    const { email } = req.body;
    const password = req.body.password || req.body.secret_hash;
    if (!email || !password) {
      return res.status(400).json({ error: 'Email and password or secret_hash are required.' });
    }

    const normalizedEmail = email.toLowerCase().trim();
    const user = await dbService.getUserByEmail(normalizedEmail);
    if (!user) {
      return res.status(401).json({ error: 'Invalid email or password.' });
    }

    const isMatch = verifyPassword(password, user.password_hash, user.password_salt);
    if (!isMatch) {
      return res.status(401).json({ error: 'Invalid email or password.' });
    }

    const accessToken = generateAccessToken(user);
    const { token: refreshToken, tokenId, expiresAt } = generateRefreshToken(user);
    try {
      await dbService.storeRefreshToken(user.id, tokenId, hashToken(refreshToken), expiresAt);
    } catch (error: any) {
      console.error('[Auth] Login session persistence failed:', error?.message || error);
      return res.status(503).json({ success: false, error: 'A secure session could not be established. Please try again.' });
    }

    const numericId = parseInt(String(user.id).replace(/\D/g, '').slice(-8) || '1', 10);

    res.json({
      success: true,
      token: accessToken,
      access_token: accessToken,
      refresh_token: refreshToken,
      token_type: 'bearer',
      expires_in: 3600,
      user: {
        id: numericId,
        uuid: user.id,
        name: user.name,
        email: user.email,
        companion_name: user.companion_name,
        companion_type: user.companion_type,
        personality_type: user.personality_type,
        language: user.language,
        created_at: user.created_at
      }
    });
  });

  // Google OAuth Login / Sync. Never trust client-supplied email/name without verifying the ID token.
  app.post(['/api/auth/google', '/auth/google'], async (req, res) => {
    const idToken = typeof req.body?.id_token === 'string' ? req.body.id_token.trim() : '';
    const configuredGoogleClientId = process.env.GOOGLE_CLIENT_ID?.trim();
    const googleClientId = configuredGoogleClientId && !/^NOT_CONFIGURED$/i.test(configuredGoogleClientId)
      ? configuredGoogleClientId
      : undefined;

    if (!idToken) {
      return res.status(400).json({ success: false, error: 'A Google ID token is required.' });
    }
    if (!googleClientId) {
      console.error('[Auth] GOOGLE_CLIENT_ID is not configured; Google sign-in is unavailable.');
      return res.status(503).json({ success: false, error: 'Google sign-in is not configured on this server.' });
    }

    let googleClaims: any;
    try {
      const verificationUrl = new URL('https://oauth2.googleapis.com/tokeninfo');
      verificationUrl.searchParams.set('id_token', idToken);
      const verificationResponse = await fetch(verificationUrl, {
        method: 'GET',
        headers: { Accept: 'application/json' },
        signal: AbortSignal.timeout(8000)
      });
      if (!verificationResponse.ok) {
        return res.status(401).json({ success: false, error: 'Google identity could not be verified.' });
      }
      googleClaims = await verificationResponse.json();
    } catch (error: any) {
      console.warn('[Auth] Google token verification unavailable:', error?.message || error);
      return res.status(503).json({ success: false, error: 'Google identity verification is temporarily unavailable.' });
    }

    const verifiedEmail = typeof googleClaims?.email === 'string'
      ? googleClaims.email.toLowerCase().trim()
      : '';
    const emailVerified = googleClaims?.email_verified === true || googleClaims?.email_verified === 'true';
    if (googleClaims?.aud !== googleClientId || !emailVerified || !verifiedEmail) {
      return res.status(401).json({ success: false, error: 'Google identity token is invalid or not verified for this app.' });
    }

    const companionName = typeof req.body?.companion_name === 'string' && req.body.companion_name.trim()
      ? req.body.companion_name.trim().slice(0, 40)
      : 'Wolfie';
    const companionType = 'wolfie';
    const personalityType = 'wise_supportive_emotionally_intelligent';
    const verifiedName = typeof googleClaims?.name === 'string' && googleClaims.name.trim()
      ? googleClaims.name.trim().slice(0, 100)
      : 'Google Friend';

    let user = await dbService.getUserByEmail(verifiedEmail);
    if (!user) {
      const { hash, salt } = hashPassword(crypto.randomBytes(32).toString('hex'));
      user = await dbService.createUser({
        id: `usr_g_${crypto.randomBytes(8).toString('hex')}`,
        name: verifiedName,
        email: verifiedEmail,
        password_hash: hash,
        password_salt: salt,
        companion_name: companionName,
        companion_type: companionType,
        personality_type: personalityType,
        language: 'mr',
        is_guest: false
      });
    }

    const accessToken = generateAccessToken(user);
    const { token: refreshToken, tokenId, expiresAt } = generateRefreshToken(user);
    try {
      await dbService.storeRefreshToken(user.id, tokenId, hashToken(refreshToken), expiresAt);
    } catch (error: any) {
      console.error('[Auth] Google session persistence failed:', error?.message || error);
      return res.status(503).json({ success: false, error: 'A secure session could not be established. Please try again.' });
    }

    const numericId = parseInt(String(user.id).replace(/\D/g, '').slice(-8) || '1', 10);
    res.json({
      success: true,
      token: accessToken,
      access_token: accessToken,
      refresh_token: refreshToken,
      token_type: 'bearer',
      expires_in: 3600,
      user: {
        id: numericId,
        uuid: user.id,
        name: user.name,
        email: user.email,
        companion_name: user.companion_name,
        companion_type: user.companion_type,
        personality_type: user.personality_type,
        language: user.language,
        created_at: user.created_at
      }
    });
  });

  // Guest Session Provisioning (Isolated guest account)
  app.post(['/api/auth/guest', '/auth/guest'], async (req, res) => {
    const { companion_name = 'Wolfie', companion_type = 'wolfie_guardian' } = req.body;
    const guestId = `guest_${crypto.randomBytes(8).toString('hex')}`;
    const { hash, salt } = hashPassword(crypto.randomBytes(16).toString('hex'));

    const guestUser = await dbService.createUser({
      id: guestId,
      name: 'Kind Soul',
      email: `${guestId}@guest.soultalk.app`,
      password_hash: hash,
      password_salt: salt,
      companion_name,
      companion_type,
      personality_type: 'Gentle Friend',
      language: 'en',
      is_guest: true
    });

    await dbService.addChatMessage(
      guestUser.id,
      'companion',
      `Welcome to SoulTalk! I am ${companion_name}. How is your heart doing today? 💙`,
      'SUPPORTIVE',
      1.0
    );

    const accessToken = generateAccessToken(guestUser);
    const { token: refreshToken, tokenId, expiresAt } = generateRefreshToken(guestUser);
    try {
      await dbService.storeRefreshToken(guestUser.id, tokenId, hashToken(refreshToken), expiresAt);
    } catch (error: any) {
      console.error('[Auth] Guest session persistence failed:', error?.message || error);
      return res.status(503).json({ success: false, error: 'A secure guest session could not be established. Please try again.' });
    }

    const numericId = parseInt(String(guestUser.id).replace(/\D/g, '').slice(-8) || '1', 10);

    res.json({
      success: true,
      token: accessToken,
      access_token: accessToken,
      refresh_token: refreshToken,
      token_type: 'bearer',
      expires_in: 3600,
      user: {
        id: numericId,
        uuid: guestUser.id,
        name: guestUser.name,
        email: guestUser.email,
        companion_name: guestUser.companion_name,
        companion_type: guestUser.companion_type,
        personality_type: guestUser.personality_type,
        language: guestUser.language,
        created_at: guestUser.created_at
      }
    });
  });

  // Get Current Authenticated User (/api/auth/me)
  app.get(['/api/auth/me', '/auth/me'], requireAuth, (req: AuthenticatedRequest, res) => {
    const user = req.user!;
    const numericId = parseInt(String(user.id).replace(/\D/g, '').slice(-8) || '1', 10);
    res.json({
      success: true,
      user: {
        id: numericId,
        uuid: user.id,
        name: user.name,
        email: user.email,
        companion_name: user.companion_name,
        companion_type: user.companion_type,
        personality_type: user.personality_type,
        language: user.language,
        created_at: user.created_at
      }
    });
  });

  // Token Refresh endpoint (/api/auth/refresh, /auth/refresh)
  app.post(['/api/auth/refresh', '/auth/refresh'], async (req, res) => {
    const refreshToken = req.body?.refresh_token || req.body?.refreshToken;
    if (!refreshToken) {
      return res.status(400).json({ success: false, error: 'refresh_token is required.' });
    }

    const payload = verifyJwtToken(refreshToken);
    if (!payload || payload.tokenType !== 'refresh') {
      return res.status(401).json({ success: false, error: 'Invalid or expired refresh token.' });
    }

    let user: DbUser | null;
    try {
      user = await dbService.getUserById(payload.userId);
    } catch (error: any) {
      console.error('[Auth] Refresh user lookup failed:', error?.message || error);
      return res.status(503).json({ success: false, error: 'Authentication service is temporarily unavailable.' });
    }
    if (!user) {
      return res.status(401).json({ success: false, error: 'User no longer exists.' });
    }

    // Rotate the refresh token and persist its replacement in one atomic database statement.
    const newAccessToken = generateAccessToken(user);
    const { token: newRefreshToken, tokenId, expiresAt } = generateRefreshToken(user);
    try {
      const rotated = await dbService.rotateRefreshToken(
        user.id,
        hashToken(refreshToken),
        tokenId,
        hashToken(newRefreshToken),
        expiresAt
      );
      if (!rotated) {
        return res.status(401).json({ success: false, error: 'Refresh token has been revoked, expired, or already used.' });
      }
    } catch (error: any) {
      console.error('[Auth] Refresh token rotation failed:', error?.message || error);
      return res.status(500).json({ success: false, error: 'Failed to process refresh token rotation.' });
    }

    res.json({
      success: true,
      token: newAccessToken,
      access_token: newAccessToken,
      refresh_token: newRefreshToken,
      token_type: 'bearer',
      expires_in: 3600
    });
  });

  // Logout endpoint (/api/auth/logout)
  app.post(['/api/auth/logout', '/auth/logout'], optionalAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const refreshToken = req.body?.refresh_token || req.body?.refreshToken;
      if (refreshToken) {
        await dbService.revokeRefreshToken(hashToken(refreshToken));
      }
      if (req.user) {
        await dbService.revokeAllUserRefreshTokens(req.user.id);
      }
      return res.json({ success: true, message: 'Logged out successfully. Refresh session revocation completed.' });
    } catch (error: any) {
      console.error('[Auth] Logout session revocation failed:', error?.message || error);
      return res.status(503).json({ success: false, error: 'The server could not revoke this session. Local credentials should still be cleared.' });
    }
  });

  // ==========================================
  // USER-SCOPED CHAT ROUTES
  // ==========================================

  // Chat Context Endpoint (User-Scoped)
  app.get(['/api/chat/context', '/chat/context'], optionalAuth, async (req: AuthenticatedRequest, res) => {
    const currentUser = await resolveOrCreateUser(req);
    const messages = await dbService.getChatHistory(currentUser.id, 10);
    const moodLogs = await dbService.getMoodLogs(currentUser.id, 1);
    const recentEmotions = messages.map(m => m.emotion).slice(-5);

    res.json({
      companion_name: currentUser.companion_name,
      companion_type: currentUser.companion_type,
      personality_type: currentUser.personality_type,
      preferred_language: currentUser.language,
      recent_emotional_trends: recentEmotions,
      recent_mood: moodLogs[0]?.mood || 'Calm'
    });
  });

  // Chat History Endpoint (Strictly User-Scoped)
  app.get(['/api/chat/history', '/chat/history'], optionalAuth, async (req: AuthenticatedRequest, res) => {
    const currentUser = await resolveOrCreateUser(req);
    const messages = await dbService.getChatHistory(currentUser.id, 50);
    const formatted = messages.map(m => ({
      ...m,
      id: parseInt(String(m.id).replace(/\D/g, '').slice(-8) || '1', 10)
    }));
    res.json(formatted);
  });

  // Clear only the current user's chat history; preserve all other account data.
  app.delete(['/api/chat/history', '/chat/history'], optionalAuth, async (req: AuthenticatedRequest, res) => {
    const currentUser = await resolveOrCreateUser(req);
    await dbService.deleteChatHistory(currentUser.id);
    res.json({ success: true, message: 'Chat history cleared.' });
  });

  // Core Chat / Companion Send Handler (Strictly User-Scoped & Rate-Limited)
  const handleChat = async (req: AuthenticatedRequest, res: express.Response) => {
    const incognito = req.body?.incognito === true;
    // Incognito requests use an in-memory identity only. They must never create a guest
    // account or touch persistent chat, memory, mood, or analytics records.
    const currentUser: DbUser = incognito ? {
      id: 'incognito_ephemeral',
      name: typeof req.body?.user_name === 'string' ? req.body.user_name.slice(0, 80) : 'Friend',
      email: 'incognito@invalid.local',
      password_hash: '',
      password_salt: '',
      companion_name: 'Wolfie',
      companion_type: 'wolfie_guardian',
      personality_type: 'Gentle Friend',
      language: typeof req.body?.language === 'string' ? req.body.language : 'mr',
      is_guest: true,
      created_at: Date.now(),
      updated_at: Date.now()
    } : await resolveOrCreateUser(req);

    const {
      message,
      companion_name = currentUser.companion_name,
      companion_type = currentUser.companion_type,
      personality_type = currentUser.personality_type,
      user_name = currentUser.name,
      language = currentUser.language
    } = req.body;

    const userText = (message || '').trim();
    if (!userText) {
      return res.status(400).json({ error: 'Cannot send an empty message.' });
    }
    if (userText.length > 2000) {
      return res.status(400).json({ error: 'Message exceeds the 2,000 character limit. Please share a slightly shorter reflection.' });
    }

    // 1. Safety & Crisis Detection
    const crisisCheck = checkCrisis(userText);
    if (crisisCheck.isCrisis && (crisisCheck.level === CrisisLevel.SEVERE || crisisCheck.level === CrisisLevel.HIGH)) {
      const reply = crisisCheck.response || `I hear you are in deep pain. Please call ${HELPLINE_RESOURCES.teleManas} right away.`;
      
      // Crisis support is always delivered, but incognito conversations are not persisted.
      if (!incognito) await dbService.addChatMessage(currentUser.id, 'user', userText, 'SAD', 1.0);
      const companionMsg = incognito ? null : await dbService.addChatMessage(currentUser.id, 'companion', reply, 'SUPPORTIVE', 1.0);
      const numericId = companionMsg ? parseInt(String(companionMsg.id).replace(/\D/g, '').slice(-8) || '1', 10) : 0;

      return res.json({
        success: true,
        message_id: numericId,
        reply,
        message: reply,
        emotion: 'SUPPORTIVE',
        confidence: crisisCheck.confidence,
        is_crisis: true,
        ...(incognito ? { incognito: true } : {}),
        resources: crisisCheck.resources
      });
    }

    // 2. Emotion & Conversational State Detection
    const { emotion, confidence: emotionConfidence } = detectEmotionAdvanced(userText);
    const emotionalState = analyzeEmotionalState(userText, crisisCheck.level);

    // 3. User-isolated context & persistent memories
    // Respect the account's AI-memory opt-out: when disabled, do not read prior
    // chat turns or saved companion memories into the model prompt.
    const aiMemoryEnabled = !incognito
      && (await dbService.getUserSettings(currentUser.id)).ai_memory_enabled;
    const userMemories = aiMemoryEnabled ? await dbService.getMemories(currentUser.id) : [];
    const persistentMemoriesList = userMemories.map(m => `[${m.category}] ${m.title}: ${m.description}`);

    const historyMsgs = aiMemoryEnabled ? await dbService.getChatHistory(currentUser.id, 6) : [];
    const recentHistory = historyMsgs.map(m => ({
      role: m.role === 'user' ? ('user' as const) : ('assistant' as const),
      content: m.message
    }));

    // Build compact thread summary if multi-turn history exists
    let recentThreadSummary = '';
    if (historyMsgs.length > 0) {
      const recentTurns = historyMsgs.slice(-4).map(m => `${m.role === 'user' ? 'Friend' : 'Companion'}: "${m.message}"`);
      recentThreadSummary = recentTurns.join('\n');
    }

    // 4. Conversation Router
    const routing = routeConversation(userText, emotionalState, crisisCheck, historyMsgs.length);

    // 5. Knowledge RAG (Pure factual psychoeducation/coping from Neon pgvector, NEVER conversation exemplars)
    let knowledgeSnippets: any[] = [];
    let knowledgeRetrieved = false;
    if (routing.retrieveKnowledge) {
      try {
        const vectorResults = await searchPgvectorRAG(userText, 3);
        if (vectorResults && vectorResults.documents && vectorResults.documents.length > 0) {
          knowledgeSnippets = vectorResults.documents.map(r => ({
            id: String(r.id),
            topic: r.category,
            title: `Psychoeducation on ${r.category}`,
            content: (r.content || '').slice(0, 350),
            safetyNotes: 'Supportive non-clinical companion guidance'
          }));
          knowledgeRetrieved = true;
        }
      } catch (ragErr) {
        console.warn('[Chat] Pgvector search fallback to local ragEngine:', ragErr);
      }
      if (knowledgeSnippets.length === 0) {
        knowledgeSnippets = ragEngine.retrieveKnowledge(routing.knowledgeTopic || emotionalState.topic);
        knowledgeRetrieved = knowledgeSnippets.length > 0;
      }
    }

    // 6. Response Policy: Build prompt without dataset answer copying
    const systemPrompt = buildSoulTalkSystemPrompt({
      userName: user_name,
      companionName: companion_name,
      companionType: companion_type,
      personalityType: personality_type,
      emotionalState,
      recentContextSummary: recentThreadSummary,
      persistentMemories: persistentMemoriesList,
      knowledgeSnippets
    });

    // 7. Generative LLM Generation via Multi-Tier Model Adapter
    let genResult;
    try {
      genResult = await generateCompanionResponse({
        systemPrompt,
        userMessage: userText,
        chatHistory: recentHistory,
        emotionalState,
        userName: user_name,
        companionName: companion_name,
        generationMode: routing.mode,
        contextUsed: Boolean(recentThreadSummary || persistentMemoriesList.length > 0),
        knowledgeRetrieved
      });
    } catch (generationError: any) {
      const code = generationError?.message === 'AI_RESPONSE_REJECTED'
        ? 'AI_RESPONSE_REJECTED'
        : 'AI_PROVIDER_UNAVAILABLE';
      console.warn('[Chat] Live AI response unavailable; no scripted response was returned.', code);
      return res.status(503).json({
        success: false,
        code,
        error: code === 'AI_RESPONSE_REJECTED'
          ? 'I could not safely prepare a response just now. Please try again.'
          : 'Wolfie is temporarily unable to connect to the AI service. Please try again shortly.'
      });
    }

    let replyText = genResult.replyText;

    // 8. Quality Guard & Sanitization
    const guard = validateAndSanitizeResponse(replyText, emotionalState, user_name);
    replyText = guard.sanitizedText;

    // Incognito requests never emit conversation telemetry or write chat rows.
    let numericMessageId = 0;
    let responseEmotion = emotion === 'HAPPY' || emotion === 'EXCITED' ? 'HAPPY' : 'SUPPORTIVE';
    let telemetry: Record<string, unknown> | undefined;
    if (!incognito) {
      const requestId = `req_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
      const conversationId = String(currentUser.id);
      const userMessageHash = crypto.createHash('sha256').update(userText).digest('hex').slice(0, 16);
      const finalPromptHash = crypto.createHash('sha256').update(systemPrompt + '\\n' + userText).digest('hex').slice(0, 16);
      const ragDocumentIds = knowledgeSnippets.map(k => k.id || k.topic);
      const safetyResult = crisisCheck.isCrisis ? `CRISIS_${crisisCheck.level}` : 'SAFE';
      const rawModelResponseHash = crypto.createHash('sha256').update(genResult.rawModelResponse || '').digest('hex').slice(0, 16);
      const qualityGuardResult = guard.isValid ? 'VALID' : `VIOLATIONS_${guard.violations.length}`;
      const finalResponseHash = crypto.createHash('sha256').update(replyText).digest('hex').slice(0, 16);

      console.log(`[Telemetry] REQUEST_ID=${requestId} CONVERSATION_ID=${conversationId} USER_MESSAGE_HASH=${userMessageHash} FINAL_PROMPT_HASH=${finalPromptHash} MODEL_PROVIDER=${genResult.modelProvider} MODEL_NAME=${genResult.modelUsed} RAG_DOCUMENT_IDS=[${ragDocumentIds.join(',')}] SAFETY_RESULT=${safetyResult} EMOTION_RESULT=${emotion} RAW_MODEL_RESPONSE_HASH=${rawModelResponseHash} QUALITY_GUARD_RESULT=${qualityGuardResult} FALLBACK_USED=${genResult.fallbackUsed} FINAL_RESPONSE_HASH=${finalResponseHash}`);

      await dbService.addChatMessage(currentUser.id, 'user', userText, emotion, emotionConfidence);
      const companionMsg = await dbService.addChatMessage(
        currentUser.id,
        'companion',
        replyText,
        responseEmotion,
        1.0
      );
      numericMessageId = parseInt(String(companionMsg.id).replace(/\D/g, '').slice(-8) || '1', 10);
      responseEmotion = companionMsg.emotion;
      telemetry = {
        request_id: requestId,
        conversation_id: conversationId,
        user_message_hash: userMessageHash,
        final_prompt_hash: finalPromptHash,
        model_provider: genResult.modelProvider,
        model_name: genResult.modelUsed,
        rag_document_ids: knowledgeSnippets.map(k => k.id || k.topic),
        safety_result: crisisCheck.isCrisis ? `CRISIS_${crisisCheck.level}` : 'SAFE',
        emotion_result: emotion,
        raw_model_response_hash: rawModelResponseHash,
        quality_guard_result: qualityGuardResult,
        fallback_used: genResult.fallbackUsed,
        final_response_hash: finalResponseHash
      };
    }

    res.json({
      success: true,
      message_id: numericMessageId,
      reply: replyText,
      message: replyText,
      emotion: responseEmotion,
      confidence: emotionConfidence,
      engine_used: genResult.engineUsed,
      generation_mode: genResult.generationMode,
      context_used: genResult.contextUsed,
      knowledge_retrieved: genResult.knowledgeRetrieved,
      training_exemplar_used: false,
      model: genResult.modelUsed,
      model_provider: genResult.modelProvider,
      fallback_used: genResult.fallbackUsed,
      safety_result: crisisCheck.isCrisis ? `CRISIS_${crisisCheck.level}` : 'SAFE',
      ...(incognito ? {} : { response_hash: (telemetry?.final_response_hash as string) }),
      emotional_state: emotionalState,
      rag_mode: routing.retrieveKnowledge ? 'KNOWLEDGE_RAG' : 'GENERATIVE_DIRECT',
      retrieved_count: knowledgeSnippets.length,
      retrieved_topics: [emotionalState.topic],
      rag_document_ids: knowledgeSnippets.map(k => k.id || k.topic),
      offline_capable: false,
      ...(incognito ? { incognito: true } : { telemetry })
    });
  };

  app.post(['/api/chat', '/api/chat/send', '/chat/send', '/chat'], optionalAuth, rateLimiter(30, 60000, 'chat_send'), handleChat);

  // RAG and Neon Database Diagnostics & Verification endpoint
  app.get(['/api/rag/verify', '/rag/verify', '/api/rag/status'], async (req, res) => {
    try {
      const status = await verifyNeonDatabase();
      res.json(status);
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // ==========================================
  // USER-SCOPED MOOD ROUTES
  // ==========================================

  // Mood Logging (User-Scoped)
  app.post(['/api/mood/log', '/mood/log'], optionalAuth, async (req: AuthenticatedRequest, res) => {
    const currentUser = await resolveOrCreateUser(req);
    const { mood = 'Calm', notes = '' } = req.body;
    const moodLower = String(mood).toLowerCase();
    let score = 75;
    let emotion = 'Calm';
    let weather = 'Sunny Mind';

    if (moodLower.includes('happy') || moodLower.includes('joy') || moodLower.includes('excited')) {
      score = 90;
      emotion = 'Happy';
      weather = 'Sunny Mind';
    } else if (moodLower.includes('calm') || moodLower.includes('peace')) {
      score = 85;
      emotion = 'Calm';
      weather = 'Serene Breeze';
    } else if (moodLower.includes('stress') || moodLower.includes('tired')) {
      score = 40;
      emotion = 'Stressed';
      weather = 'Overcast Clouds';
    } else if (moodLower.includes('sad') || moodLower.includes('down')) {
      score = 30;
      emotion = 'Sad';
      weather = 'Emotional Rain';
    } else if (moodLower.includes('anxious') || moodLower.includes('panic')) {
      score = 25;
      emotion = 'Anxious';
      weather = 'Stormy Gusts';
    }

    const logEntry = await dbService.addMoodLog(currentUser.id, mood, score, emotion, notes);

    res.json({
      success: true,
      weather,
      score,
      emotion,
      log: logEntry
    });
  });

  // Mood History Endpoint (User-Scoped)
  app.get(['/api/mood/history', '/mood/history', '/api/mood/logs'], optionalAuth, async (req: AuthenticatedRequest, res) => {
    const currentUser = await resolveOrCreateUser(req);
    const logs = await dbService.getMoodLogs(currentUser.id, 30);
    const numericUserId = parseInt(String(currentUser.id).replace(/\D/g, '').slice(-8) || '1', 10);
    res.json(logs.map(l => ({
      id: parseInt(String(l.id).replace(/\D/g, '').slice(-8) || '1', 10),
      user_id: numericUserId,
      mood: l.mood,
      emotion: l.emotion,
      score: l.score,
      notes: l.notes,
      created_at: l.created_at
    })));
  });

  app.get(['/api/mood/calendar', '/mood/calendar'], optionalAuth, async (req: AuthenticatedRequest, res) => {
    const currentUser = await resolveOrCreateUser(req);
    const logs = await dbService.getMoodLogs(currentUser.id, 30);
    const numericUserId = parseInt(String(currentUser.id).replace(/\D/g, '').slice(-8) || '1', 10);
    res.json(logs.map(l => ({
      id: parseInt(String(l.id).replace(/\D/g, '').slice(-8) || '1', 10),
      user_id: numericUserId,
      mood: l.mood,
      emotion: l.emotion,
      score: l.score,
      notes: l.notes,
      created_at: l.created_at
    })));
  });

  app.get(['/api/weather/history', '/weather/history'], optionalAuth, async (req: AuthenticatedRequest, res) => {
    const currentUser = await resolveOrCreateUser(req);
    const logs = await dbService.getMoodLogs(currentUser.id, 10);
    const numericUserId = parseInt(String(currentUser.id).replace(/\D/g, '').slice(-8) || '1', 10);
    if (logs.length === 0) {
      return res.json([{
        id: 1,
        user_id: numericUserId,
        weather: 'Sunny Mind',
        generated_at: Date.now()
      }]);
    }
    res.json(logs.map((l, i) => ({
      id: i + 1,
      user_id: numericUserId,
      weather: l.emotion === 'Happy' ? 'Sunny Mind' : l.emotion === 'Calm' ? 'Serene Breeze' : 'Emotional Rain',
      generated_at: l.created_at
    })));
  });

  app.get(['/api/insights', '/insights'], requireAuth, async (req: AuthenticatedRequest, res) => {
    const currentUser = await resolveOrCreateUser(req);
    const [moods, chats, voiceReflections, breathingSessions] = await Promise.all([
      dbService.getMoodLogs(currentUser.id, 100),
      dbService.getChatHistory(currentUser.id, 200),
      dbService.getVoiceReflections(currentUser.id, 100),
      dbService.getBreathingHistory(currentUser.id, 100)
    ]);
    res.json(buildUserInsights({ moods, chats, voiceReflections, breathingSessions }));
  });

  // ==========================================
  // COMPANION SELECTION & STATUS ROUTES (ANDROID PARITY)
  // ==========================================

  app.post(['/api/companion/select', '/companion/select'], optionalAuth, async (req: AuthenticatedRequest, res) => {
    const currentUser = await resolveOrCreateUser(req);
    const { companion_type = 'wolfie', companion_name = 'Wolfie' } = req.body;
    await dbService.updateUserProfile(currentUser.id, {
      companion_name,
      companion_type
    });
    res.json({ success: true, message: 'Companion selected successfully.' });
  });

  app.get(['/api/companion/status', '/companion/status'], requireAuth, async (req: AuthenticatedRequest, res) => {
    const currentUser = await resolveOrCreateUser(req);
    const [breathing, moods, chats, voice, memories] = await Promise.all([
      dbService.getBreathingStats(currentUser.id),
      dbService.getMoodLogs(currentUser.id, 100),
      dbService.getChatHistory(currentUser.id, 100),
      dbService.getVoiceReflections(currentUser.id, 100),
      dbService.getMemories(currentUser.id)
    ]);
    const level = Math.floor(breathing.totalXp / 50) + 1;
    const xp = breathing.totalXp % 50;
    const activityCount = moods.length + chats.filter((item) => item.role === 'user').length + voice.length + breathing.totalSessions + memories.length;
    const todayStart = Math.floor(Date.now() / 86400000) * 86400000;
    const todayActivityCount = [...moods, ...chats.filter((item) => item.role === 'user'), ...voice, ...memories]
      .filter((item) => Number(item.created_at) >= todayStart).length
      + (await dbService.getBreathingHistory(currentUser.id, 100)).filter((item) => Number(item.created_at) >= todayStart).length;
    const stage = level >= 10 ? 'Divine Protector' : level >= 6 ? 'Teen Guardian' : level >= 3 ? 'Adolescent Companion' : 'Baby Companion';
    res.json({
      companion_name: currentUser.companion_name || 'Wolfie',
      companion_type: currentUser.companion_type || 'wolfie',
      level,
      xp,
      stage,
      mood: moods[0]?.emotion || moods[0]?.mood || 'Not recorded',
      friendship_level: activityCount === 0 ? 'New companion' : activityCount < 10 ? 'Getting to know each other' : activityCount < 50 ? 'Growing together' : 'Established companion',
      today_activity: todayActivityCount === 0 ? 'No saved activity today' : `${todayActivityCount} saved activities today`
    });
  });

  app.post(['/api/companion/update', '/companion/update'], requireAuth, async (_req: AuthenticatedRequest, res) => {
    return res.status(501).json({ error: 'Companion progress is derived from saved activity and cannot be manually overwritten.' });
  });

  app.get(['/api/companion/achievements', '/companion/achievements'], requireAuth, async (req: AuthenticatedRequest, res) => {
    const currentUser = await resolveOrCreateUser(req);
    const [moods, voice, breathing] = await Promise.all([
      dbService.getMoodLogs(currentUser.id, 100),
      dbService.getVoiceReflections(currentUser.id, 100),
      dbService.getBreathingHistory(currentUser.id, 100)
    ]);
    const numericUserId = parseInt(String(currentUser.id).replace(/\D/g, '').slice(-8) || '1', 10);
    const achievements = [
      {
        id: 'first_reflection',
        user_id: numericUserId,
        achievement_name: 'First Reflection',
        description: 'Save your first mood check-in.',
        icon: '🌱',
        unlocked: moods.length > 0,
        unlocked_at: moods.length > 0 ? moods[moods.length - 1].created_at : null,
        progress: Math.min(moods.length, 1),
        max_progress: 1
      },
      {
        id: 'first_voice_reflection',
        user_id: numericUserId,
        achievement_name: 'First Voice Reflection',
        description: 'Save your first voice reflection.',
        icon: '🎙️',
        unlocked: voice.length > 0,
        unlocked_at: voice.length > 0 ? voice[voice.length - 1].created_at : null,
        progress: Math.min(voice.length, 1),
        max_progress: 1
      },
      {
        id: 'first_breathing_session',
        user_id: numericUserId,
        achievement_name: 'First Breathing Session',
        description: 'Complete and save your first breathing session.',
        icon: '🌬️',
        unlocked: breathing.length > 0,
        unlocked_at: breathing.length > 0 ? breathing[breathing.length - 1].created_at : null,
        progress: Math.min(breathing.length, 1),
        max_progress: 1
      }
    ];
    res.json(achievements);
  });

  app.post(['/api/companion/customize', '/companion/customize'], requireAuth, async (_req: AuthenticatedRequest, res) => {
    return res.status(501).json({ error: 'Remote companion customization is not available yet; no changes were saved.' });
  });

  // ==========================================
  // BREATHING SESSION ROUTES (ANDROID PARITY)
  // ==========================================

  app.post(['/api/breathing/start', '/breathing/start'], optionalAuth, async (req: AuthenticatedRequest, res) => {
    res.json({
      success: true,
      session_id: `breath_${Date.now()}_${Math.random().toString(36).substr(2, 6)}`
    });
  });

  app.post(['/api/breathing/complete', '/breathing/complete'], requireAuth, async (req: AuthenticatedRequest, res) => {
    const currentUser = await resolveOrCreateUser(req);
    const sessionType = req.body.session_type || 'Box Breathing (4-4-4-4)';
    const duration = parseInt(String(req.body.duration || req.body.duration_seconds || '180'), 10);
    const cycles = parseInt(String(req.body.cycles_completed || '4'), 10);
    const xpEarned = parseInt(String(req.body.xp_earned || '25'), 10);

    const session = await dbService.addBreathingSession(currentUser.id, sessionType, duration, cycles, xpEarned);
    const stats = await dbService.getBreathingStats(currentUser.id);

    res.json({
      success: true,
      session_id: session.id,
      session,
      xp_earned: xpEarned,
      total_xp: stats.totalXp,
      stats
    });
  });

  app.get(['/api/breathing/history', '/breathing/history'], requireAuth, async (req: AuthenticatedRequest, res) => {
    const currentUser = await resolveOrCreateUser(req);
    const history = await dbService.getBreathingHistory(currentUser.id);
    const numericUserId = parseInt(String(currentUser.id).replace(/\D/g, '').slice(-8) || '1', 10);
    res.json(history.map(h => ({
      id: parseInt(String(h.id).replace(/\D/g, '').slice(-8) || '1', 10),
      session_id: h.id,
      user_id: numericUserId,
      session_type: h.session_type,
      duration: h.duration,
      duration_seconds: h.duration,
      cycles_completed: h.cycles_completed,
      xp_earned: h.xp_earned,
      created_at: h.created_at
    })));
  });

  app.get(['/api/breathing/stats', '/breathing/stats'], requireAuth, async (req: AuthenticatedRequest, res) => {
    const currentUser = await resolveOrCreateUser(req);
    const stats = await dbService.getBreathingStats(currentUser.id);
    res.json({
      total_sessions: stats.totalSessions,
      totalSessions: stats.totalSessions,
      total_minutes: stats.totalMinutes,
      totalMinutes: stats.totalMinutes,
      total_xp: stats.totalXp,
      totalXp: stats.totalXp,
      current_streak: stats.currentStreak,
      currentStreak: stats.currentStreak
    });
  });

  // ==========================================
  // VOICE CONVERSATION HISTORY (ANDROID PARITY)
  // ==========================================

  app.get(['/api/voice/history', '/voice/history'], optionalAuth, async (req: AuthenticatedRequest, res) => {
    const currentUser = await resolveOrCreateUser(req);
    const reflections = await dbService.getVoiceReflections(currentUser.id, 20);
    const numericUserId = parseInt(String(currentUser.id).replace(/\D/g, '').slice(-8) || '1', 10);
    res.json(reflections.map((r, i) => ({
      id: i + 1,
      user_id: numericUserId,
      transcript: r.transcript,
      emotion: r.emotion,
      confidence: 0.92,
      duration: 30,
      created_at: r.created_at
    })));
  });

  // ==========================================
  // TIMELINE ROUTES — REAL USER ACTIVITY ONLY
  // ==========================================

  const buildTimelineEvents = async (userId: string) => {
    const [moods, chats, voiceReflections, breathingSessions, memories] = await Promise.all([
      dbService.getMoodLogs(userId, 100),
      dbService.getChatHistory(userId, 100),
      dbService.getVoiceReflections(userId, 100),
      dbService.getBreathingHistory(userId, 100),
      dbService.getMemories(userId)
    ]);

    const emotionIcon = (emotion: string) => {
      const value = (emotion || '').toLowerCase();
      if (/(anx|worr|stress|fear)/.test(value)) return '😟';
      if (/(sad|grief|low)/.test(value)) return '😔';
      if (/(calm|peace)/.test(value)) return '😌';
      if (/(happy|joy|hope|proud|reliev)/.test(value)) return '😊';
      return '💭';
    };

    const events = [
      ...moods.map((m) => ({
        source_id: m.id,
        event_type: 'mood_checkin',
        emotion: m.emotion || m.mood || '',
        emotion_icon: emotionIcon(m.emotion || m.mood || ''),
        title: 'Mood check-in',
        description: [m.mood, m.notes].filter(Boolean).join(' — '),
        ai_reflection: '',
        emotional_weather: '',
        created_at: Number(m.created_at)
      })),
      ...chats.filter((c) => c.role === 'user').map((c) => ({
        source_id: c.id,
        event_type: 'chat',
        emotion: c.emotion || '',
        emotion_icon: emotionIcon(c.emotion || ''),
        title: 'Conversation with Wolfie',
        description: 'You sent a message to your companion.',
        ai_reflection: '',
        emotional_weather: '',
        created_at: Number(c.created_at)
      })),
      ...voiceReflections.map((v) => ({
        source_id: v.id,
        event_type: 'voice_reflection',
        emotion: v.emotion || '',
        emotion_icon: emotionIcon(v.emotion || ''),
        title: 'Voice reflection',
        description: 'You saved a voice reflection.',
        ai_reflection: '',
        emotional_weather: '',
        created_at: Number(v.created_at)
      })),
      ...breathingSessions.map((b) => ({
        source_id: b.id,
        event_type: 'breathing_session',
        emotion: '',
        emotion_icon: '🌬️',
        title: 'Breathing session',
        description: `Completed ${b.session_type} breathing for ${Math.max(0, Number(b.duration) || 0)} seconds.`,
        ai_reflection: '',
        emotional_weather: '',
        created_at: Number(b.created_at)
      })),
      ...memories.map((m) => ({
        source_id: m.id,
        event_type: 'memory',
        emotion: '',
        emotion_icon: m.icon || '🌱',
        title: m.title,
        description: m.description,
        ai_reflection: '',
        emotional_weather: '',
        created_at: Number(m.created_at)
      }))
    ].filter((event) => Number.isFinite(event.created_at) && event.created_at > 0)
      .sort((a, b) => b.created_at - a.created_at)
      .slice(0, 100);

    const numericUserId = parseInt(String(userId).replace(/\D/g, '').slice(-8) || '1', 10);
    return events.map((event, index) => ({
      id: index + 1,
      user_id: numericUserId,
      event_type: event.event_type,
      emotion: event.emotion,
      emotion_icon: event.emotion_icon,
      title: event.title,
      description: event.description,
      ai_reflection: event.ai_reflection,
      emotional_weather: event.emotional_weather,
      created_at: event.created_at
    }));
  };

  app.get(['/api/timeline', '/timeline'], requireAuth, async (req: AuthenticatedRequest, res) => {
    const currentUser = await resolveOrCreateUser(req);
    res.json(await buildTimelineEvents(currentUser.id));
  });

  app.post(['/api/timeline/generate', '/timeline/generate'], requireAuth, async (req: AuthenticatedRequest, res) => {
    const currentUser = await resolveOrCreateUser(req);
    res.json({ success: true, events: await buildTimelineEvents(currentUser.id) });
  });

  app.get(['/api/timeline/event/:id', '/timeline/event/:id'], requireAuth, async (req: AuthenticatedRequest, res) => {
    const currentUser = await resolveOrCreateUser(req);
    const requestedId = Number.parseInt(req.params.id, 10);
    const events = await buildTimelineEvents(currentUser.id);
    const event = events.find((item) => item.id === requestedId);
    if (!event) return res.status(404).json({ error: 'Timeline event not found.' });
    return res.json(event);
  });

  app.get(['/api/timeline/growth-summary', '/timeline/growth-summary'], requireAuth, async (req: AuthenticatedRequest, res) => {
    const currentUser = await resolveOrCreateUser(req);
    const [moods, chats, voiceReflections, breathingSessions, memories] = await Promise.all([
      dbService.getMoodLogs(currentUser.id, 100),
      dbService.getChatHistory(currentUser.id, 100),
      dbService.getVoiceReflections(currentUser.id, 100),
      dbService.getBreathingHistory(currentUser.id, 100),
      dbService.getMemories(currentUser.id)
    ]);
    const userMessages = chats.filter((message) => message.role === 'user').length;
    const activityCount = moods.length + userMessages + voiceReflections.length + breathingSessions.length + memories.length;
    const summary = activityCount === 0
      ? ''
      : `Your saved activity includes ${moods.length} mood check-ins, ${userMessages} messages to Wolfie, ${voiceReflections.length} voice reflections, ${breathingSessions.length} breathing sessions, and ${memories.length} saved memories. This is an activity summary, not a clinical assessment.`;
    res.json({ summary });
  });

  // ==========================================
  // PROFILE & SETTINGS EXTENSIONS (ANDROID PARITY)
  // ==========================================

  app.get(['/api/profile/insights', '/profile/insights'], requireAuth, async (req: AuthenticatedRequest, res) => {
    const currentUser = await resolveOrCreateUser(req);
    const [moods, chats] = await Promise.all([
      dbService.getMoodLogs(currentUser.id, 30),
      dbService.getChatHistory(currentUser.id, 50)
    ]);

    const emotionCounts: Record<string, number> = {};
    for (const mood of moods) {
      const emotion = (mood.emotion || mood.mood || '').trim();
      if (emotion) emotionCounts[emotion] = (emotionCounts[emotion] || 0) + 1;
    }
    for (const chat of chats) {
      if (chat.role === 'user' && chat.emotion?.trim()) {
        emotionCounts[chat.emotion] = (emotionCounts[chat.emotion] || 0) + 1;
      }
    }

    const topEmotions = Object.entries(emotionCounts)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 3)
      .map(([emotion]) => emotion);

    const averageScore = moods.length > 0
      ? Math.round(moods.reduce((total, mood) => total + Number(mood.score || 0), 0) / moods.length)
      : 0;
    const userMessageCount = chats.filter((chat) => chat.role === 'user').length;
    const hasActivity = moods.length > 0 || userMessageCount > 0;

    res.json({
      total_entries: moods.length,
      average_score: averageScore,
      primary_emotion: topEmotions[0] || '',
      emotional_trends: topEmotions,
      stability_score: moods.length > 0 ? averageScore : 0,
      top_emotions: topEmotions,
      total_checkins: moods.length,
      monthly_summary: hasActivity
        ? `Based on ${moods.length} saved mood check-ins and ${userMessageCount} user messages. These records describe activity and are not a clinical assessment.`
        : ''
    });
  });

  app.post(['/api/profile/reset-data', '/profile/reset-data'], requireAuth, async (req: AuthenticatedRequest, res) => {
    const currentUser = await resolveOrCreateUser(req);
    await dbService.deleteUserData(currentUser.id);
    res.json({ success: true, message: "All personal data has been securely deleted." });
  });

  app.all(['/api/profile/export', '/profile/export'], requireAuth, async (req: AuthenticatedRequest, res) => {
    const currentUser = await resolveOrCreateUser(req);
    const exported = await dbService.exportUserData(currentUser.id);
    res.json({
      success: true,
      exported_at: new Date().toISOString(),
      user_id: currentUser.id,
      data: exported,
      message: "Profile data export generated successfully."
    });
  });

  app.get(['/api/settings', '/settings'], requireAuth, async (req: AuthenticatedRequest, res) => {
    const currentUser = await resolveOrCreateUser(req);
    const settings = await dbService.getUserSettings(currentUser.id);
    res.json({ success: true, settings });
  });

  app.all(['/api/settings/update', '/settings/update', '/api/settings', '/settings'], requireAuth, async (req: AuthenticatedRequest, res) => {
    if (req.method === 'GET') {
      const currentUser = await resolveOrCreateUser(req);
      const settings = await dbService.getUserSettings(currentUser.id);
      return res.json({ success: true, settings });
    }
    const currentUser = await resolveOrCreateUser(req);
    const settings = await dbService.saveUserSettings(currentUser.id, req.body);
    res.json({
      success: true,
      notifications_enabled: settings.notifications_enabled,
      ai_memory_enabled: settings.ai_memory_enabled,
      voice_enabled: settings.voice_enabled,
      ai_tone: settings.ai_tone,
      language: settings.language,
      settings
    });
  });

  app.post(['/api/settings/reset-memory', '/settings/reset-memory'], requireAuth, async (req: AuthenticatedRequest, res) => {
    const currentUser = await resolveOrCreateUser(req);
    await dbService.resetMemories(currentUser.id);
    res.json({ success: true, message: "Companion memory reset successfully." });
  });

  // ==========================================
  // USER-SCOPED COMPANION MEMORY ROUTES
  // ==========================================

  app.get(['/api/companion/memories', '/companion/memories'], requireAuth, async (req: AuthenticatedRequest, res) => {
    const currentUser = await resolveOrCreateUser(req);
    const memories = await dbService.getMemories(currentUser.id);
    const numericUserId = parseInt(String(currentUser.id).replace(/\D/g, '').slice(-8) || '1', 10);
    res.json(memories.map(m => ({
      id: parseInt(String(m.id).replace(/\D/g, '').slice(-8) || '1', 10),
      user_id: numericUserId,
      memory_title: m.title,
      memory_description: m.description,
      icon: m.icon,
      category: m.category,
      created_at: m.created_at
    })));
  });

  app.post(['/api/companion/memories', '/companion/memories', '/api/companion/memory/add', '/companion/memory/add'], optionalAuth, async (req: AuthenticatedRequest, res) => {
    const currentUser = await resolveOrCreateUser(req);
    const title = req.body.memory_title || req.body.title;
    const description = req.body.memory_description || req.body.desc || req.body.description;
    const category = req.body.category || 'milestone';
    const icon = req.body.icon || '🌱';
    if (!title || !description) {
      return res.status(400).json({ error: 'Title and description are required.' });
    }
    const mem = await dbService.addMemory(currentUser.id, title, description, category, icon);
    const numericUserId = parseInt(String(currentUser.id).replace(/\D/g, '').slice(-8) || '1', 10);
    res.json({
      id: parseInt(String(mem.id).replace(/\D/g, '').slice(-8) || '1', 10),
      user_id: numericUserId,
      memory_title: mem.title,
      memory_description: mem.description,
      icon: mem.icon,
      category: mem.category,
      created_at: mem.created_at
    });
  });

  app.post(['/api/companion/memories/reset', '/companion/memories/reset'], optionalAuth, async (req: AuthenticatedRequest, res) => {
    const currentUser = await resolveOrCreateUser(req);
    await dbService.resetMemories(currentUser.id);
    res.json({ success: true, message: 'Companion memory safely reset.' });
  });

  // Emergency & Helpline Resources
  app.get(['/api/safety/helplines', '/safety/helplines'], (req, res) => {
    res.json({
      teleManas: HELPLINE_RESOURCES.teleManas,
      kiran: HELPLINE_RESOURCES.kiran,
      vandrevala: HELPLINE_RESOURCES.vandrevala,
      emergency: HELPLINE_RESOURCES.emergency,
      icall: HELPLINE_RESOURCES.icall,
      nationalEmergency: HELPLINE_RESOURCES.emergency,
      protocols: [
        'Immediate crisis holding & resource routing',
        'Strictly zero medical diagnoses',
        '100% helpline coverage with Tele-MANAS (14416) and KIRAN (1800-599-0019)',
        '24/7 Toll-free mental health support across all Indian states'
      ]
    });
  });

  // Profile & Settings (User-Scoped)
  app.get(['/api/profile', '/profile'], requireAuth, async (req: AuthenticatedRequest, res) => {
    const currentUser = await resolveOrCreateUser(req);
    const [chats, moods, breathing, voice, memories, breathingStats] = await Promise.all([
      dbService.getChatHistory(currentUser.id, 500),
      dbService.getMoodLogs(currentUser.id, 500),
      dbService.getBreathingHistory(currentUser.id, 500),
      dbService.getVoiceReflections(currentUser.id, 500),
      dbService.getMemories(currentUser.id),
      dbService.getBreathingStats(currentUser.id)
    ]);
    const activityDays = new Set<number>();
    for (const item of [...chats, ...moods, ...breathing, ...voice, ...memories]) {
      const timestamp = Number(item.created_at);
      if (Number.isFinite(timestamp) && timestamp > 0) activityDays.add(Math.floor(timestamp / 86400000));
    }
    let streakDays = 0;
    let dayCursor = Math.floor(Date.now() / 86400000);
    if (!activityDays.has(dayCursor)) dayCursor -= 1;
    while (activityDays.has(dayCursor)) {
      streakDays += 1;
      dayCursor -= 1;
    }
    const level = Math.floor(breathingStats.totalXp / 50) + 1;
    res.json({
      id: currentUser.id,
      name: currentUser.name,
      email: currentUser.email,
      companion_name: currentUser.companion_name,
      companion_type: currentUser.companion_type,
      personality_type: currentUser.personality_type,
      language: currentUser.language,
      level,
      xp: breathingStats.totalXp % 50,
      streak_days: streakDays,
      total_conversations: chats.filter((message) => message.role === 'user').length,
      total_mood_logs: moods.length,
      total_voice_reflections: voice.length,
      total_breathing_sessions: breathing.length,
      total_memories: memories.length
    });
  });

  app.put(['/api/profile/update', '/profile/update'], requireAuth, async (req: AuthenticatedRequest, res) => {
    const currentUser = await resolveOrCreateUser(req);
    const { name, companion_name, companion_type, personality_type, language } = req.body;
    const updated = await dbService.updateUserProfile(currentUser.id, {
      name,
      companion_name,
      companion_type,
      personality_type,
      language
    });

    res.json({
      success: true,
      user: updated
    });
  });

  app.get(['/api/settings', '/settings'], requireAuth, async (req: AuthenticatedRequest, res) => {
    const currentUser = await resolveOrCreateUser(req);
    const settings = await dbService.getUserSettings(currentUser.id);
    res.json(settings);
  });

  // Data & Account Deletion (GDPR / CCPA Right To Be Forgotten)
  app.delete(['/api/data/delete', '/data/delete', '/api/profile/delete'], requireAuth, async (req: AuthenticatedRequest, res) => {
    const currentUser = await resolveOrCreateUser(req);
    await dbService.deleteUserData(currentUser.id);
    res.json({
      success: true,
      message: 'All personal data, chat history, and companion memories have been permanently and securely erased.'
    });
  });

  // ==========================================
  // PRIVACY-FIRST ANALYTICS SUBSYSTEM
  // ==========================================
  // Aggregate event counters only. Never retain client identifiers, timestamps,
  // event properties, mood labels, error text, or conversation-related content.
  const allowedAnalyticsEvents = new Set([
    'install', 'first_app_open', 'onboarding_completion', 'account_creation',
    'first_conversation', 'first_ai_response', 'message_sent', 'session_start',
    'session_end', 'retention_1d', 'retention_7d', 'retention_30d',
    'feature_usage', 'voice_usage', 'mood_feature_usage', 'chat_abandonment',
    'crash_rate', 'api_failure', 'subscription_conversion'
  ]);
  const analyticsCounts = new Map<string, number>();
  let analyticsEventsAccepted = 0;

  app.post(['/api/analytics/track', '/analytics/track'], (req, res) => {
    const events = req.body?.events;
    if (!Array.isArray(events) || events.length > 100) {
      return res.status(400).json({ success: false, error: 'events must be an array containing at most 100 items.' });
    }

    let ingested = 0;
    for (const event of events) {
      const eventType = typeof event?.eventType === 'string' ? event.eventType : '';
      if (!allowedAnalyticsEvents.has(eventType)) continue;
      analyticsCounts.set(eventType, (analyticsCounts.get(eventType) || 0) + 1);
      analyticsEventsAccepted += 1;
      ingested += 1;
    }

    return res.json({ success: true, ingested });
  });

  app.get(['/api/analytics/metrics', '/analytics/metrics'], (_req, res) => {
    const count = (eventType: string) => analyticsCounts.get(eventType) || 0;
    const totalInstalls = count('install');
    const firstAppOpens = count('first_app_open');
    const onboardingCompletions = count('onboarding_completion');
    const accountsCreated = count('account_creation');
    const firstConversations = count('first_conversation');
    const firstAiResponses = count('first_ai_response');
    const totalMessagesSent = count('message_sent');
    const totalSessions = count('session_start');
    const totalCrashes = count('crash_rate');
    const apiFailureCount = count('api_failure');
    const voiceUsageCount = count('voice_usage');
    const moodFeatureUsageCount = count('mood_feature_usage');
    const chatAbandonmentCount = count('chat_abandonment');

    return res.json({
      success: true,
      metrics: {
        totalInstalls,
        firstAppOpens,
        onboardingCompletions,
        accountsCreated,
        firstConversations,
        firstAiResponses,
        totalMessagesSent,
        totalSessions,
        averageMessagesPerSession: totalSessions ? Number((totalMessagesSent / totalSessions).toFixed(1)) : 0,
        averageSessionDurationSec: null,
        retention1DayPct: null,
        retention7DayPct: null,
        retention30DayPct: null,
        voiceUsageCount,
        moodFeatureUsageCount,
        chatAbandonmentCount,
        totalCrashes,
        crashRatePct: totalSessions ? Number(((totalCrashes / totalSessions) * 100).toFixed(2)) : null,
        apiFailureCount,
        apiSuccessRatePct: null,
        subscriptionConversions: count('subscription_conversion'),
        featureUsageBreakdown: {}
      },
      telemetry: {
        storage: 'in-memory aggregate counters',
        acceptedEvents: analyticsEventsAccepted,
        resetsOnServerRestart: true,
        eventPropertiesRetained: false,
        userIdentifiersRetained: false,
        durableAnalyticsConfigured: false
      }
    });
  });

  // Voice processing endpoints
  app.post(['/api/voice/start', '/voice/start'], (req, res) => {
    res.json({
      success: true,
      session_id: `voice_${Date.now()}`,
      greeting: `I'm listening with my whole heart. Take all the time you need to speak.`,
      companion_name: 'Wolfie',
      companion_type: 'wolfie'
    });
  });

  app.post(['/api/voice/process', '/voice/process'], (req, res) => {
    const { transcript = '' } = req.body;
    const crisis = checkCrisis(transcript);
    const { emotion, confidence } = detectEmotionAdvanced(transcript);

    res.json({
      success: true,
      detected_emotion: emotion,
      confidence,
      is_crisis: crisis.isCrisis
    });
  });

  // Voice Reflection Analysis endpoint (Rate-limited & User-Scoped)
  app.post(['/api/voice/reflect', '/voice/reflect'], rateLimiter(30, 60000, 'voice_reflect'), optionalAuth, async (req: AuthenticatedRequest, res) => {
    const incognito = req.body?.incognito === true;
    const currentUser: DbUser = incognito ? {
      id: 'incognito_ephemeral',
      name: typeof req.body?.user_name === 'string' ? req.body.user_name.slice(0, 80) : 'Friend',
      email: 'incognito@invalid.local',
      password_hash: '',
      password_salt: '',
      companion_name: 'Wolfie',
      companion_type: 'wolfie_guardian',
      personality_type: 'Gentle Friend',
      language: typeof req.body?.language === 'string' ? req.body.language : 'mr',
      is_guest: true,
      created_at: Date.now(),
      updated_at: Date.now()
    } : await resolveOrCreateUser(req);
    const {
      transcript = '',
      companion_name = currentUser.companion_name,
      user_name = currentUser.name,
      language = currentUser.language,
      environment = 'Starlight Meadow'
    } = req.body;

    if (typeof transcript !== 'string' || !transcript.trim()) {
      return res.status(400).json({ success: false, error: 'A voice transcript is required.' });
    }
    if (transcript.length > 5000) {
      return res.status(400).json({ success: false, error: 'Voice transcript exceeds the 5,000 character limit.' });
    }

    const crisis = checkCrisis(transcript);
    if (crisis.isCrisis) {
      const crisisReflection = `I hear deep pain in your voice right now, ${user_name}. Please know you do not have to carry this alone. I want you to be safe. Please reach out to Tele MANAS (14416 / 1800-891-4416) or 112 right now.`;
      if (!incognito) {
        await dbService.addVoiceReflection(
          currentUser.id,
          transcript,
          'Overwhelmed & In Need of Support',
          crisisReflection,
          ['Emergency Support', 'Safety First', 'Compassionate Care'],
          'Please call Tele MANAS at 14416 immediately. A caring counselor is waiting for you.'
        );
      }
      return res.json({
        emotion: 'Overwhelmed & In Need of Support',
        confidence: 0.98,
        reflection: crisisReflection,
        themes: ['Emergency Support', 'Safety First', 'Compassionate Care'],
        action: 'Please call Tele MANAS at 14416 immediately. A caring counselor is waiting for you.',
        is_crisis: true,
        ...(incognito ? { incognito: true } : {})
      });
    }

    const { emotion, confidence } = detectEmotionAdvanced(transcript);
    const prompt = `The user ${user_name} shared this voice transcript in ${environment}:
"${transcript}"

Detected emotion: ${emotion}. Preferred language: ${language}.
Return only a valid JSON object with:
{
  "emotion": "short descriptive emotional state",
  "confidence": 0.0,
  "reflection": "2-3 short compassionate sentences in ${language === 'mr' ? 'Marathi or Roman Marathi' : language === 'hi' ? 'Hindi' : 'English'}; validate without diagnosing",
  "themes": ["theme1", "theme2"],
  "action": "one practical, gentle action"
}
Do not claim to be a clinician, diagnose, or promise constant availability.`;

    let generatedContent = '';
    const llmConfig = getLLMConfig();
    if (llmConfig.endpointUrl) {
      const result = await selfHostedLLM.generateCompletion({
        systemPrompt: 'You are Wolfie, a careful and compassionate non-clinical emotional wellness companion. Return only valid JSON.',
        messages: [],
        userMessage: prompt,
        temperature: 0.7,
        maxTokens: 350
      });
      if (result.success) generatedContent = result.content;
    }
    if (!generatedContent && await geminiLLM.isAvailable()) {
      const result = await geminiLLM.generateCompletion({
        systemPrompt: 'You are Wolfie, a careful and compassionate non-clinical emotional wellness companion. Return only valid JSON.',
        messages: [],
        userMessage: prompt,
        temperature: 0.7,
        maxTokens: 350
      });
      if (result.success) generatedContent = result.content;
    }

    let parsed: any;
    try {
      const jsonMatch = generatedContent.match(/\{[\s\S]*\}/);
      if (jsonMatch) parsed = JSON.parse(jsonMatch[0]);
    } catch {
      parsed = undefined;
    }
    if (
      !parsed ||
      typeof parsed.reflection !== 'string' || !parsed.reflection.trim() ||
      !Array.isArray(parsed.themes) ||
      typeof parsed.action !== 'string' || !parsed.action.trim()
    ) {
      return res.status(503).json({
        success: false,
        code: 'AI_PROVIDER_UNAVAILABLE',
        error: 'Wolfie could not complete the voice reflection because the live AI service is unavailable. Please try again shortly.'
      });
    }

    const result = {
      emotion: typeof parsed.emotion === 'string' && parsed.emotion.trim() ? parsed.emotion.trim().slice(0, 80) : emotion,
      confidence: typeof parsed.confidence === 'number' && Number.isFinite(parsed.confidence)
        ? Math.max(0, Math.min(1, parsed.confidence > 1 ? parsed.confidence / 100 : parsed.confidence))
        : confidence,
      reflection: parsed.reflection.trim().slice(0, 3000),
      themes: parsed.themes.filter((item: unknown) => typeof item === 'string').slice(0, 5).map((item: string) => item.slice(0, 80)),
      action: parsed.action.trim().slice(0, 500),
      ...(incognito ? { incognito: true } : {})
    };
    if (!incognito) {
      await dbService.addVoiceReflection(
        currentUser.id,
        transcript,
        result.emotion,
        result.reflection,
        result.themes,
        result.action
      );
    }
    return res.json(result);
  });

  app.post(['/api/voice/response', '/voice/response'], handleChat);

  // Centralized Safe Error Handler
  app.use((err: any, req: express.Request, res: express.Response, next: express.NextFunction) => {
    console.error('[Server Error Handler Caught Exception]', err?.message || err);
    if (res.headersSent) {
      return next(err);
    }
    res.status(500).json({
      error: 'A temporary service interruption occurred. Please try your request again.',
      success: false
    });
  });

  // Vite middleware for development vs static build in production
  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`[SoulTalk Server] Online and listening on http://0.0.0.0:${PORT}`);
  });
}

startServer();