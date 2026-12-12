import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';

/**
 * 服务配置加载。所有配置项均可通过环境变量覆盖。
 *
 * 环境变量：
 *   PORT            监听端口（默认 8888）
 *   HOST            监听地址（默认 0.0.0.0）
 *   DATA_DIR        数据目录（默认 <cwd>/data）
 *   RULES_FILE      规则存储文件（默认 <DATA_DIR>/rules.json）
 *   CADDY_BIN       caddy 可执行文件（默认 caddy）
 *   CADDYFILE_PATH  生成的 Caddyfile 目标路径（默认：/etc/caddy/Caddyfile 可写则用之，否则 <DATA_DIR>/Caddyfile）
 *   CADDY_RELOAD_CMD 自定义重载命令（例如 "systemctl reload caddy"），设置后优先于 caddy reload
 *   CADDY_START_CMD  自定义启动命令（例如 "systemctl restart caddy"），caddy 未运行时使用
 *   ADMIN_USERNAME  首次登录用户名（默认 admin）
 *   ADMIN_PASSWORD  首次登录密码（默认 nicaicaikan，首次登录后强制修改）
 *   AUTH_DISABLED   设为 1 时关闭账号密码鉴权（仅建议本地测试）
 *   GLOBAL_TLS_EMAIL 全局 ACME 邮箱（写入 Caddyfile 全局块）
 *   GATEWAY_ID       零信任网关 ID（写入 X-Gateway-ID 头与错误页，默认 caddymanager）
 *   SEED_EXAMPLES   首次启动时写入示例规则（1=是）
 *   DNS_WATCH_INTERVAL_MS 动态 DNS 看门狗扫描间隔（毫秒，默认 5000；manager 模式规则按各自 dnsInterval 节流）
 */
/** 读取运行时设置（面板手动指定的配置），损坏时忽略。 */
export function loadSettings(dataDir) {
  try {
    const f = path.join(dataDir, 'settings.json');
    if (fs.existsSync(f)) {
      const parsed = JSON.parse(fs.readFileSync(f, 'utf8'));
      return parsed && typeof parsed === 'object' ? parsed : {};
    }
  } catch { /* 忽略损坏文件 */ }
  return {};
}

/** 持久化运行时设置（原子写盘；写前自动备份旧版本到 data/backups/，保留 10 份）。 */
export function saveSettings(dataDir, settings) {
  fs.mkdirSync(dataDir, { recursive: true });
  const file = path.join(dataDir, 'settings.json');
  if (fs.existsSync(file)) {
    try {
      const backupDir = path.join(dataDir, 'backups');
      fs.mkdirSync(backupDir, { recursive: true });
      const snap = path.join(backupDir, `settings-${Date.now()}.json`);
      fs.copyFileSync(file, snap);
      try { fs.chmodSync(snap, 0o600); } catch { /* 权限收紧失败不影响备份 */ }
      const snaps = fs.readdirSync(backupDir).filter((f) => f.startsWith('settings-')).sort();
      while (snaps.length > 10) fs.unlinkSync(path.join(backupDir, snaps.shift()));
    } catch { /* 备份失败不影响写盘 */ }
  }
  const tmp = `${file}.tmp-${process.pid}-${Date.now()}`;
  fs.writeFileSync(tmp, JSON.stringify(settings, null, 2) + '\n', 'utf8');
  fs.renameSync(tmp, file);
  try { fs.chmodSync(file, 0o600); } catch { /* 文件系统不支持时忽略 */ }
}

function writableDir(dir) {
  try { fs.accessSync(dir, fs.constants.W_OK); return true; } catch { return false; }
}

/** 自动定位 Caddyfile 候选（按优先级）。 */
export function detectCaddyfileCandidates(dataDir) {
  const out = [];
  if (process.platform !== 'win32') {
    if (fs.existsSync('/etc/caddy/Caddyfile') || (fs.existsSync('/etc/caddy') && writableDir('/etc/caddy'))) {
      out.push({ path: '/etc/caddy/Caddyfile', source: 'auto' });
    }
  }
  try {
    const user = path.join(os.homedir(), '.config', 'caddy', 'Caddyfile');
    if (fs.existsSync(user)) out.push({ path: user, source: 'auto' });
  } catch { /* 跳过 */ }
  out.push({ path: path.join(dataDir, 'Caddyfile'), source: 'default' });
  return out;
}

export function loadConfig(env = process.env) {
  const cwd = process.cwd();
  const dataDir = path.resolve(env.DATA_DIR || path.join(cwd, 'data'));
  const settings = loadSettings(dataDir);
  const candidates = detectCaddyfileCandidates(dataDir);

  // Caddy 日志路径（自动定位）：/var/log/caddy 可写则用系统路径，否则回退数据目录
  const logDir = (() => {
    try { fs.accessSync('/var/log/caddy', fs.constants.W_OK); return '/var/log/caddy'; } catch { return dataDir; }
  })();
  const caddyAccessLog = env.CADDY_ACCESS_LOG
    ? path.resolve(env.CADDY_ACCESS_LOG)
    : settings.caddyAccessLog
      ? path.resolve(settings.caddyAccessLog)
      : path.join(logDir, 'access.log');
  const caddyErrorLog = env.CADDY_ERROR_LOG
    ? path.resolve(env.CADDY_ERROR_LOG)
    : settings.caddyErrorLog
      ? path.resolve(settings.caddyErrorLog)
      : path.join(logDir, 'error.log');
  const accessLogSource = env.CADDY_ACCESS_LOG ? 'env' : settings.caddyAccessLog ? 'manual' : 'auto';
  const errorLogSource = env.CADDY_ERROR_LOG ? 'env' : settings.caddyErrorLog ? 'manual' : 'auto';

  // 默认兜底（未匹配路由 -> 转发到 Caddy Manager 自身，返回 503 错误页）
  const fallbackEnabled = env.FALLBACK_ENABLED !== undefined
    ? env.FALLBACK_ENABLED !== '0' && env.FALLBACK_ENABLED !== 'false'
    : settings.fallbackEnabled !== undefined ? settings.fallbackEnabled : true;
  const fallbackStatus = Number(env.FALLBACK_STATUS || settings.fallbackStatus || 503);
  const fallbackTarget = env.FALLBACK_TARGET || `http://127.0.0.1:${Number.parseInt(env.PORT, 10) || 8888}`;

  // 面板自身域名（系统保护规则：该域名始终代理到本服务，不可被删除/覆盖）
  const selfDomain = (settings.selfDomain || env.SELF_DOMAIN || '').trim().toLowerCase();

  // 零信任网关 ID：多网关实例时用于链路区分，经 X-Gateway-ID 头下发给后端与错误页
  const gatewayId = String(env.GATEWAY_ID || 'caddymanager').trim().toLowerCase().replace(/[^a-z0-9._-]+/g, '-') || 'caddymanager';

  // 账号密码鉴权：首次凭据来自环境变量/默认值；改密后以 data/settings.json 中的哈希为准。
  const authRecord = validAuthRecord(settings.auth)
    ? { ...settings.auth, username: settings.auth.username.trim() }
    : null;
  const adminUsername = authRecord
    ? authRecord.username
    : String(env.ADMIN_USERNAME || 'admin').trim() || 'admin';
  const initialAdminPassword = authRecord
    ? ''
    : String(env.ADMIN_PASSWORD || 'nicaicaikan');
  const authSource = authRecord
    ? 'settings'
    : (env.ADMIN_USERNAME || env.ADMIN_PASSWORD ? 'env' : 'default');
  const mustChangePassword = authRecord ? authRecord.mustChangePassword !== false : true;
  const authEnabled = env.AUTH_DISABLED !== '1' && env.AUTH_DISABLED !== 'true';

  // 优先级：环境变量 > 面板手动设置 > 自动定位
  let caddyfilePath;
  let caddyfilePathSource;
  if (env.CADDYFILE_PATH) {
    caddyfilePath = path.resolve(env.CADDYFILE_PATH);
    caddyfilePathSource = 'env';
  } else if (settings.caddyfilePath) {
    caddyfilePath = path.resolve(settings.caddyfilePath);
    caddyfilePathSource = 'manual';
  } else {
    caddyfilePath = candidates[0].path;
    caddyfilePathSource = candidates[0].source;
  }

  return {
    host: env.HOST || '0.0.0.0',
    port: parsePort(env.PORT) || 8888,
    dataDir,
    rulesFile: path.resolve(env.RULES_FILE || path.join(dataDir, 'rules.json')),
    caddyBin: env.CADDY_BIN || 'caddy',
    caddyfilePath,
    caddyReloadCmd: env.CADDY_RELOAD_CMD || '',
    caddyStartCmd: env.CADDY_START_CMD || '',
    authEnabled,
    authRecord,
    adminUsername,
    initialAdminPassword,
    authSource,
    mustChangePassword,
    globalTlsEmail: env.GLOBAL_TLS_EMAIL || '',
    seedExamples: env.SEED_EXAMPLES === '1' || env.SEED_EXAMPLES === 'true',
    dnsWatchIntervalMs: Number.parseInt(env.DNS_WATCH_INTERVAL_MS, 10) || 5000,
    quiet: env.QUIET === '1' || env.QUIET === 'true',
    logsEnabled: env.CADDY_LOGS !== '0' && env.CADDY_LOGS !== 'false',
    caddyAccessLog,
    caddyErrorLog,
    accessLogSource,
    errorLogSource,
    caddyLogDir: logDir,
    fallbackEnabled,
    fallbackStatus,
    fallbackTarget,
    selfDomain,
    gatewayId,
    selfUpstream: `http://127.0.0.1:${Number.parseInt(env.PORT, 10) || 8888}`,
    settings,
    caddyfilePathSource,
    caddyfilePathCandidates: candidates,
  };
}

function validAuthRecord(auth) {
  return Boolean(
    auth
    && typeof auth === 'object'
    && typeof auth.username === 'string'
    && auth.username.trim()
    && typeof auth.salt === 'string'
    && auth.salt
    && typeof auth.passwordHash === 'string'
    && /^[a-f0-9]+$/i.test(auth.passwordHash)
  );
}

function parsePort(v) {
  const n = Number.parseInt(v, 10);
  return Number.isInteger(n) && n > 0 && n < 65536 ? n : null;
}
