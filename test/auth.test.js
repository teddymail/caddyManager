import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadConfig } from '../src/config.js';
import { createApp } from '../src/app.js';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'caddymanager-auth-test-'));
const fakeCaddy = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'fake-caddy');

function appConfig(env = {}) {
  return {
    ...loadConfig({
      DATA_DIR: tmp,
      ADMIN_USERNAME: 'admin',
      ADMIN_PASSWORD: 'nicaicaikan',
      AUTH_DISABLED: '0',
      ...env,
    }),
    host: '127.0.0.1',
    port: 0,
    dataDir: tmp,
    rulesFile: path.join(tmp, 'rules.json'),
    caddyfilePath: path.join(tmp, 'Caddyfile'),
    caddyBin: fakeCaddy,
    caddyReloadCmd: '',
    caddyStartCmd: '',
    globalTlsEmail: '',
  };
}

async function startServer(config) {
  const handler = createApp(config);
  const server = http.createServer(handler);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return {
    base: `http://127.0.0.1:${server.address().port}`,
    handler,
    server,
  };
}

async function closeServer(server) {
  if (!server) return;
  await new Promise((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
}

async function request(base, method, route, { body, cookie } = {}) {
  const headers = {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (cookie) headers.Cookie = cookie;
  const res = await fetch(base + route, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => null);
  return { res, data };
}

function sessionCookie(res) {
  const raw = res.headers.get('set-cookie') || '';
  const match = raw.match(/cm_session=[^;]+/);
  assert.ok(match, `应返回 cm_session Cookie: ${raw}`);
  return match[0];
}

async function login(base, password, username = 'admin') {
  return request(base, 'POST', '/api/auth/login', { body: { username, password } });
}

test('账号密码认证：首次强制改密、Cookie 会话、哈希持久化与重启后登录', async () => {
  let running;
  try {
    fs.writeFileSync(path.join(tmp, 'settings.json'), JSON.stringify({
      authToken: 'legacy-token-that-must-be-removed',
      fallbackStatus: 503,
    }), 'utf8');
    running = await startServer(appConfig());
    const { base } = running;

    const health = await request(base, 'GET', '/api/health');
    assert.equal(health.res.status, 200);
    assert.equal(health.data.ok, true);

    const denied = await request(base, 'GET', '/api/rules');
    assert.equal(denied.res.status, 401);
    assert.equal(denied.data.code, 'AUTH_REQUIRED');

    const wrong = await login(base, 'wrong-password');
    assert.equal(wrong.res.status, 401);
    assert.equal(wrong.data.code, 'INVALID_CREDENTIALS');
    assert.equal(wrong.res.headers.get('set-cookie'), null);

    const firstLogin = await login(base, 'nicaicaikan');
    assert.equal(firstLogin.res.status, 200);
    assert.equal(firstLogin.data.authenticated, true);
    assert.equal(firstLogin.data.mustChangePassword, true);
    const firstCookie = sessionCookie(firstLogin.res);
    assert.match(firstLogin.res.headers.get('set-cookie'), /HttpOnly/);
    assert.match(firstLogin.res.headers.get('set-cookie'), /SameSite=Strict/);
    assert.match(firstLogin.res.headers.get('set-cookie'), /Max-Age=604800/);

    const session = await request(base, 'GET', '/api/auth/session', { cookie: firstCookie });
    assert.equal(session.data.authenticated, true);
    assert.equal(session.data.mustChangePassword, true);

    const blocked = await request(base, 'GET', '/api/rules', { cookie: firstCookie });
    assert.equal(blocked.res.status, 428);
    assert.equal(blocked.data.code, 'PASSWORD_CHANGE_REQUIRED');

    const shortPassword = await request(base, 'POST', '/api/auth/change-password', {
      cookie: firstCookie,
      body: { currentPassword: 'nicaicaikan', newPassword: 'short' },
    });
    assert.equal(shortPassword.res.status, 400);

    const samePassword = await request(base, 'POST', '/api/auth/change-password', {
      cookie: firstCookie,
      body: { currentPassword: 'nicaicaikan', newPassword: 'nicaicaikan' },
    });
    assert.equal(samePassword.res.status, 400);

    const newPassword = 'Caddy-Strong-Pass-2026!';
    const changed = await request(base, 'POST', '/api/auth/change-password', {
      cookie: firstCookie,
      body: { currentPassword: 'nicaicaikan', newPassword },
    });
    assert.equal(changed.res.status, 200);
    assert.equal(changed.data.mustChangePassword, false);
    const changedCookie = sessionCookie(changed.res);
    assert.notEqual(changedCookie, firstCookie);

    const oldSession = await request(base, 'GET', '/api/auth/session', { cookie: firstCookie });
    assert.equal(oldSession.data.authenticated, false);
    const changedSession = await request(base, 'GET', '/api/rules', { cookie: changedCookie });
    assert.equal(changedSession.res.status, 200);

    const persisted = fs.readFileSync(path.join(tmp, 'settings.json'), 'utf8');
    const settings = JSON.parse(persisted);
    assert.equal(settings.auth.username, 'admin');
    assert.equal(settings.auth.mustChangePassword, false);
    assert.match(settings.auth.passwordHash, /^[a-f0-9]{128}$/);
    assert.equal(settings.fallbackStatus, 503);
    assert.ok(!Object.hasOwn(settings, 'authToken'));
    assert.ok(!Object.hasOwn(settings.auth, 'password'));
    assert.ok(!persisted.includes(newPassword));
    assert.ok(!persisted.includes('nicaicaikan'));
    assert.ok(!persisted.includes('legacy-token-that-must-be-removed'));
    assert.equal(fs.statSync(path.join(tmp, 'settings.json')).mode & 0o777, 0o600);

    const oldPassword = await login(base, 'nicaicaikan');
    assert.equal(oldPassword.res.status, 401);
    const newLogin = await login(base, newPassword);
    assert.equal(newLogin.res.status, 200);
    assert.equal(newLogin.data.mustChangePassword, false);
    const newCookie = sessionCookie(newLogin.res);

    await closeServer(running.server);
    running = null;

    const restartedConfig = appConfig();
    assert.equal(restartedConfig.authSource, 'settings');
    assert.equal(restartedConfig.adminUsername, 'admin');
    assert.equal(restartedConfig.mustChangePassword, false);
    running = await startServer(restartedConfig);

    const restartOld = await login(running.base, 'nicaicaikan');
    assert.equal(restartOld.res.status, 401);
    const restartNew = await login(running.base, newPassword);
    assert.equal(restartNew.res.status, 200);
    assert.equal(restartNew.data.mustChangePassword, false);
    const restartCookie = sessionCookie(restartNew.res);

    const rulesAfterRestart = await request(running.base, 'GET', '/api/rules', { cookie: restartCookie });
    assert.equal(rulesAfterRestart.res.status, 200);

    const logout = await request(running.base, 'POST', '/api/auth/logout', { cookie: restartCookie });
    assert.equal(logout.res.status, 200);
    assert.match(logout.res.headers.get('set-cookie'), /Max-Age=0/);

    const afterLogout = await request(running.base, 'GET', '/api/rules', { cookie: restartCookie });
    assert.equal(afterLogout.res.status, 401);

    assert.notEqual(newCookie, restartCookie);
  } finally {
    if (running) await closeServer(running.server);
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
