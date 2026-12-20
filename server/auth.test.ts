import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { test } from 'node:test';

process.env.JWT_SECRET = 'soultalk-auth-test-secret-which-is-at-least-32-characters';

import { generateAccessToken, generateRefreshToken, verifyJwtToken } from './auth';

function base64Url(value: string): string {
  return Buffer.from(value)
    .toString('base64')
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');
}

function sign(header: object, payload: object): string {
  const encodedHeader = base64Url(JSON.stringify(header));
  const encodedPayload = base64Url(JSON.stringify(payload));
  const input = `${encodedHeader}.${encodedPayload}`;
  const signature = crypto
    .createHmac('sha256', process.env.JWT_SECRET!)
    .update(input)
    .digest('base64')
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');
  return `${input}.${signature}`;
}

test('accepts a valid access token with required claims', () => {
  const token = generateAccessToken({
    id: 'user-123',
    email: 'person@example.test',
    is_guest: false
  });

  const payload = verifyJwtToken(token);
  assert.ok(payload);
  assert.equal(payload.userId, 'user-123');
  assert.equal(payload.tokenType, 'access');
  assert.equal(payload.isGuest, false);
});

test('accepts a valid refresh token and its token identifier', () => {
  const generated = generateRefreshToken({
    id: 'user-456',
    email: 'guest@example.test',
    is_guest: true
  });

  const payload = verifyJwtToken(generated.token);
  assert.ok(payload);
  assert.equal(payload.tokenType, 'refresh');
  assert.equal(payload.tokenId, generated.tokenId);
});

test('rejects tampered token payloads', () => {
  const token = generateAccessToken({
    id: 'user-789',
    email: 'person@example.test',
    is_guest: false
  });
  const [header, payload, signature] = token.split('.');
  const changedPayload = base64Url(JSON.stringify({
    userId: 'other-user',
    email: 'person@example.test',
    isGuest: false,
    tokenType: 'access',
    iat: Math.floor(Date.now() / 1000),
    exp: Math.floor(Date.now() / 1000) + 3600
  }));

  assert.equal(verifyJwtToken(`${header}.${changedPayload}.${signature}`), null);
});

test('rejects tokens signed with an unsupported algorithm header', () => {
  const now = Math.floor(Date.now() / 1000);
  const token = sign(
    { alg: 'none', typ: 'JWT' },
    {
      userId: 'user-123',
      email: 'person@example.test',
      isGuest: false,
      tokenType: 'access',
      iat: now,
      exp: now + 3600
    }
  );

  assert.equal(verifyJwtToken(token), null);
});

test('rejects expired tokens and payloads without expiry', () => {
  const now = Math.floor(Date.now() / 1000);
  const base = {
    userId: 'user-123',
    email: 'person@example.test',
    isGuest: false,
    tokenType: 'access',
    iat: now - 7200
  };

  assert.equal(verifyJwtToken(sign({ alg: 'HS256', typ: 'JWT' }, { ...base, exp: now - 1 })), null);
  assert.equal(verifyJwtToken(sign({ alg: 'HS256', typ: 'JWT' }, base)), null);
});
