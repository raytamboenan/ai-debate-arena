import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { generateKeyPair, exportJWK, SignJWT } from 'jose';
import { buildApp } from '../src/app.js';
import type { AppConfig } from '../src/config.js';
import type { StudioService } from '../src/services.js';
import type { AIDebateService } from '../src/services/ai-debate.js';

test('OIDC mode verifies issuer, audience, signature, and subject using remote JWKS', async () => {
  const { publicKey, privateKey } = await generateKeyPair('RS256');
  const jwk = await exportJWK(publicKey);
  Object.assign(jwk, { kid: 'ada-oidc-test-key', alg: 'RS256', use: 'sig' });
  const jwksServer = createServer((_request, response) => {
    response.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'public, max-age=300' });
    response.end(JSON.stringify({ keys: [jwk] }));
  });
  await new Promise<void>((resolve) => jwksServer.listen(0, '127.0.0.1', resolve));
  const address = jwksServer.address();
  if (!address || typeof address === 'string') throw new Error('Test JWKS server did not bind a TCP port.');

  const issuer = 'https://identity.example.test/';
  const audience = 'ai-debate-arena-web';
  const config = {
    logLevel: 'silent',
    trustProxy: false,
    corsOrigins: ['http://localhost:5500'],
    jwtSecret: 'unit-test-secret-that-is-at-least-thirty-two-characters',
    jwtIssuer: 'ada-test-issuer',
    jwtAudience: 'ada-test-audience',
    authMode: 'oidc',
    authJwksUrl: 'http://127.0.0.1:' + address.port + '/.well-known/jwks.json',
    authIssuer: issuer,
    authAudience: audience,
    authAllowedAlgorithms: ['RS256'],
    opsMetricsToken: undefined
  } as unknown as AppConfig;

  const fakeDebate = {
    getConfiguration() { return { enabled: true, minRounds: 5, maxRounds: 10 }; }
  } as unknown as AIDebateService;
  const app = await buildApp({
    config,
    service: { checkDependencies: async () => ({ status: 'ready' }) } as unknown as StudioService,
    aiDebateService: fakeDebate
  });

  try {
    const validToken = await new SignJWT({ role: 'authenticated' })
      .setProtectedHeader({ alg: 'RS256', kid: 'ada-oidc-test-key' })
      .setIssuer(issuer)
      .setAudience(audience)
      .setSubject('oidc-user-123')
      .setExpirationTime('5m')
      .sign(privateKey);
    const valid = await app.inject({
      method: 'GET',
      url: '/api/v1/ai-debate-providers/status',
      headers: { authorization: 'Bearer ' + validToken }
    });
    assert.equal(valid.statusCode, 200);

    const wrongIssuer = await new SignJWT({})
      .setProtectedHeader({ alg: 'RS256', kid: 'ada-oidc-test-key' })
      .setIssuer('https://attacker.example/')
      .setAudience(audience)
      .setSubject('oidc-user-123')
      .setExpirationTime('5m')
      .sign(privateKey);
    const denied = await app.inject({
      method: 'GET',
      url: '/api/v1/ai-debate-providers/status',
      headers: { authorization: 'Bearer ' + wrongIssuer }
    });
    assert.equal(denied.statusCode, 401);
  } finally {
    await app.close();
    await new Promise<void>((resolve, reject) => jwksServer.close((error) => error ? reject(error) : resolve()));
  }
});
