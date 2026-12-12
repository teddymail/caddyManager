#!/usr/bin/env node
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { loadConfig } from './config.js';
import { loadEnvFile } from './env.js';
import { createApp } from './app.js';

const envFile = loadEnvFile();
const config = loadConfig();
const handler = createApp(config);

const server = http.createServer(handler);

server.listen(config.port, config.host, () => {
  console.log(`==============================================`);
  console.log(`  Caddy Manager 已启动`);
  console.log(`  面板/API: http://${config.host}:${config.port}`);
  console.log(`  规则文件: ${config.rulesFile}`);
  console.log(`  Caddyfile: ${config.caddyfilePath}`);
  console.log(`  Caddy 可执行: ${config.caddyBin}`);
  console.log(`  动态 DNS 看门狗: ${config.dnsWatchIntervalMs ? `每 ${config.dnsWatchIntervalMs}ms 扫描` : '关闭'}`);
  if (envFile) console.log(`  本地配置: ${envFile}`);
  // 权限/依赖自检
  try {
    fs.accessSync(path.dirname(config.caddyfilePath), fs.constants.W_OK);
  } catch {
    console.log(`  ⚠ 警告: Caddyfile 目标路径不可写: ${config.caddyfilePath}`);
    console.log(`    应用配置将无法写盘，请用 root 运行或设置 CADDYFILE_PATH 到可写目录`);
  }
  if (config.authEnabled) {
    const authSource = config.authSource === 'settings'
      ? '本地已验证密码'
      : config.authSource === 'env'
        ? '本地 .env / 环境变量初始凭据'
        : '首次安装默认凭据';
    console.log(`  鉴权: 账号密码登录（账号 ${config.adminUsername} · ${authSource}）`);
    if (config.mustChangePassword && config.authSource === 'default') {
      console.log('  首次登录: 必须修改密码；未配置 .env 时默认密码为 nicaicaikan');
    } else if (config.mustChangePassword) {
      console.log('  首次登录: 必须修改密码；初始密码来自本地 .env / 环境变量');
    }
  } else {
    console.log('  ⚠ 鉴权: 已关闭（AUTH_DISABLED）');
  }
  console.log(`==============================================`);
  handler.startDnsWatcher();
});

function shutdown(signal) {
  console.log(`\n收到 ${signal}，正在退出...`);
  handler.stop();
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 3000).unref();
}
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
