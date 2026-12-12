import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loadConfig } from '../src/config.js';
import { loadEnvFile } from '../src/env.js';

const roots = [];

function tempDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cm-config-test-'));
  roots.push(dir);
  return dir;
}

after(() => {
  for (const dir of roots) fs.rmSync(dir, { recursive: true, force: true });
});

test('默认账号密码：admin / nicaicaikan，首次登录必须修改', () => {
  const config = loadConfig({ DATA_DIR: tempDir() });
  assert.equal(config.authEnabled, true);
  assert.equal(config.authRecord, null);
  assert.equal(config.adminUsername, 'admin');
  assert.equal(config.initialAdminPassword, 'nicaicaikan');
  assert.equal(config.authSource, 'default');
  assert.equal(config.mustChangePassword, true);
});

test('ADMIN_USERNAME / ADMIN_PASSWORD 覆盖首次登录凭据', () => {
  const config = loadConfig({
    DATA_DIR: tempDir(),
    ADMIN_USERNAME: 'ops',
    ADMIN_PASSWORD: 'initial-secret',
  });
  assert.equal(config.adminUsername, 'ops');
  assert.equal(config.initialAdminPassword, 'initial-secret');
  assert.equal(config.authSource, 'env');
  assert.equal(config.mustChangePassword, true);
});

test('settings.auth 优先于 .env，已修改密码不会被环境变量覆盖', () => {
  const dataDir = tempDir();
  fs.mkdirSync(dataDir, { recursive: true });
  fs.writeFileSync(path.join(dataDir, 'settings.json'), JSON.stringify({
    auth: {
      username: 'admin',
      salt: '0123456789abcdef',
      passwordHash: 'ab'.repeat(64),
      mustChangePassword: false,
      updatedAt: '2026-01-01T00:00:00.000Z',
    },
    fallbackStatus: 503,
  }), 'utf8');

  const config = loadConfig({
    DATA_DIR: dataDir,
    ADMIN_USERNAME: 'ignored-user',
    ADMIN_PASSWORD: 'ignored-password',
  });
  assert.equal(config.authSource, 'settings');
  assert.equal(config.adminUsername, 'admin');
  assert.equal(config.initialAdminPassword, '');
  assert.equal(config.mustChangePassword, false);
  assert.equal(config.authRecord.passwordHash, 'ab'.repeat(64));
});

test('AUTH_DISABLED=1 关闭账号密码鉴权', () => {
  const config = loadConfig({ DATA_DIR: tempDir(), AUTH_DISABLED: '1' });
  assert.equal(config.authEnabled, false);
});

test('loadEnvFile 读取 .env，且已有进程环境变量优先', () => {
  const dir = tempDir();
  const envFile = path.join(dir, '.env');
  fs.writeFileSync(envFile, [
    '\uFEFF# 本地初始凭据',
    'ADMIN_USERNAME=file-admin',
    'export ADMIN_PASSWORD="file-secret"',
    'PORT=9988',
    '',
  ].join('\n'), 'utf8');

  const env = { ADMIN_USERNAME: 'process-admin' };
  const loaded = loadEnvFile(envFile, env);
  assert.equal(loaded, envFile);
  assert.equal(env.ADMIN_USERNAME, 'process-admin');
  assert.equal(env.ADMIN_PASSWORD, 'file-secret');
  assert.equal(env.PORT, '9988');

  env.DATA_DIR = dir;
  const config = loadConfig(env);
  assert.equal(config.adminUsername, 'process-admin');
  assert.equal(config.initialAdminPassword, 'file-secret');
  assert.equal(config.authSource, 'env');
});

test('GATEWAY_ID 环境变量设置零信任网关 ID（默认 caddymanager，非法字符归一化）', () => {
  const c1 = loadConfig({ DATA_DIR: tempDir() });
  assert.equal(c1.gatewayId, 'caddymanager');
  const c2 = loadConfig({ DATA_DIR: tempDir(), GATEWAY_ID: 'GW Shanghai-1' });
  assert.equal(c2.gatewayId, 'gw-shanghai-1');
});
