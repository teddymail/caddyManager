import fs from 'node:fs';
import path from 'node:path';

/**
 * 读取本地 .env 文件。已存在的进程环境变量优先，便于 systemd/Ansible 覆盖文件配置。
 */
export function loadEnvFile(file = process.env.ENV_FILE || path.resolve(process.cwd(), '.env'), env = process.env) {
  const envFile = path.resolve(file);
  if (!fs.existsSync(envFile)) return null;

  const raw = fs.readFileSync(envFile, 'utf8').replace(/^\uFEFF/, '');
  for (const sourceLine of raw.split(/\r?\n/)) {
    let line = sourceLine.trim();
    if (!line || line.startsWith('#')) continue;
    if (line.startsWith('export ')) line = line.slice(7).trim();

    const eq = line.indexOf('=');
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key) || Object.hasOwn(env, key)) continue;

    let value = line.slice(eq + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    env[key] = value;
  }
  return envFile;
}
