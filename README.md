# SoulTalk — Android Mental-Wellness Companion

SoulTalk is an Android companion app built with Kotlin and Jetpack Compose. It is designed for supportive conversation, emotional reflection, and privacy-conscious personal wellness features. It is not a medical device or a replacement for qualified mental-health care.

## Current architecture

The active backend is the **Node.js / TypeScript Express server** in `server.ts`. The Python FastAPI code under `backend/` is a legacy prototype and must not be used for production traffic.

```text
Android app (Kotlin + Jetpack Compose)
        |
        | HTTPS / REST
        v
Node.js + TypeScript + Express (server.ts)
        |
        +-- Authentication and user isolation
        +-- Conversation and safety processing
        +-- RAG / retrieval modules
        +-- Optional LLM provider adapters
        |
        v
Neon PostgreSQL + pgvector
```

### Main technologies

| Area | Technology |
|---|---|
| Android | Kotlin, Jetpack Compose, Material 3 |
| Networking | Retrofit, OkHttp, Moshi |
| Local persistence | Room |
| Backend | Node.js, TypeScript, Express |
| Build tooling | Bun, Vite, esbuild |
| Database | Neon PostgreSQL, pgvector |
| AI providers | Optional Gemini API or self-hosted OpenAI-compatible provider |
| Companion rendering | Android WebView with bundled Three.js assets |
| CI | GitHub Actions; Android builds, unit/instrumentation tests, backend checks |

## Repository map

- `app/` — Android application source, resources, local assets and tests.
- `server.ts` — canonical Express server entry point.
- `server/` — authentication, database, AI provider, RAG, safety and user-insight modules.
- `backend/` — legacy FastAPI prototype; historical reference only.
- `.github/workflows/soultalk-ci.yml` — CI for Android and backend/web validation.

## Local development

### Requirements

- Android Studio and Android SDK
- JDK 17 for the CI-compatible Android build
- Bun (use the version declared by the project/workflow)
- A configured Neon PostgreSQL database for backend integration
- Optional AI provider credentials if you want live model inference

### Backend

1. Install dependencies from the repository root:

   ```bash
   bun install --frozen-lockfile
   ```

2. Copy `.env.example` to `.env` and replace only the values you have configured. Do not commit `.env` or share credentials in chat.

3. Start the development server:

   ```bash
   bun run dev
   ```

   The Express server listens on port `3000`.

4. For a production-style local build:

   ```bash
   bun run lint
   bun test
   bun run build
   bun run start
   ```

The server requires a valid JWT secret and a working database configuration for authenticated, persistent production behavior. A provider key being configured does not guarantee successful inference; provider availability and quotas still apply.

### Android

1. Open the repository in Android Studio.
2. Allow Gradle sync to complete.
3. Check `app/src/main/java/com/example/core/ApiConfig.kt` and ensure the configured HTTPS backend endpoint is the intended environment. Do not point a release build at a development server.
4. Run the app on an emulator or Android device.

CI-compatible build and test commands:

```bash
./gradlew --no-daemon :app:assembleDebug :app:assembleRelease :app:testDebugUnitTest
./gradlew --no-daemon :app:connectedDebugAndroidTest
```

The instrumentation suite includes a WebView test for the bundled Three.js Wolfie scene.

## Configuration and secrets

The tracked `.env.example` documents the backend configuration names, including:

- `DATABASE_URL` and `SECRET_KEY`
- `GOOGLE_CLIENT_ID` for backend Google ID-token audience validation
- `GEMINI_API_KEY` and `GEMINI_MODEL` for the optional Gemini provider
- `SELF_HOSTED_LLM_URL`, `SELF_HOSTED_LLM_API_KEY`, and `SELF_HOSTED_LLM_MODEL` for an optional self-hosted provider

Values in `.env.example` are placeholders, not working credentials. Gemini free-tier eligibility and quota depend on the Google project. Do not enable billing or paid usage without explicit approval. Never commit API keys, database URLs, signing files, or passwords.

## Android release signing

A release build can be compiled unsigned for CI. To produce an installable signed release, configure all four environment variables and provide a private keystore file:

- `KEYSTORE_PATH`
- `STORE_PASSWORD`
- `KEY_ALIAS`
- `KEY_PASSWORD`

Keep the keystore and passwords outside the repository and store them in an appropriate secure secret manager. Do not send them through chat.

**Play Store publication is not ready until the owner chooses a permanent globally unique Android `applicationId`.** The current project value is `com.example`; changing it changes the app identity. Google Sign-In also requires the owner's real OAuth client ID and matching provider configuration.

## Privacy and safety notes

- The app contains privacy-sensitive wellness data; Android backup is disabled in the manifest.
- Incognito behavior is intended not to persist the session's messages, memories, or mood logs.
- Timeline and profile insights should be derived from saved user activity, not fabricated sample events or default statistics.
- Crisis detection is a software safety aid, not a clinical assessment or emergency service.
- Users in immediate danger should contact local emergency services or qualified crisis support.

## Verification status

GitHub Actions CI validates TypeScript, backend regression tests, web/server builds, Android debug/release compilation, Android unit tests, and Android WebView instrumentation. A passing CI run verifies the tested commit; it does **not** by itself prove that a Cloud Run deployment is current or that production credentials and third-party integrations are configured.

Check the repository's **Actions** tab and pull requests for the latest results before release.
