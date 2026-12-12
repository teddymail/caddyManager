#!/bin/sh
# Caddy Manager 安装脚本（Linux 云主机）
# 用法: sudo bash deploy/install.sh
set -e

SCRIPT_DIR=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
PROJECT_DIR=$(CDPATH= cd -- "$SCRIPT_DIR/.." && pwd)
APP_DIR=/opt/caddymanager
SERVICE=caddymanager

echo "==> 1/5 安装依赖"
if ! command -v node >/dev/null 2>&1; then
  echo "需要 Node.js >= 18，请先安装（https://nodejs.org）" >&2
  exit 1
fi
if ! command -v caddy >/dev/null 2>&1; then
  echo "需要 Caddy，请先安装（https://caddyserver.com/download）" >&2
  exit 1
fi
node -e "if(Number(process.versions.node.split('.')[0])<18){console.error('Node >= 18 必需');process.exit(1)}"

echo "==> 2/5 拷贝应用到 $APP_DIR"
mkdir -p "$APP_DIR"
cp -R src public package.json "$APP_DIR/"
mkdir -p "$APP_DIR/data"

echo "==> 3/5 初始化本地登录凭据"
if [ ! -f "$APP_DIR/.env" ]; then
  cp "$PROJECT_DIR/.env.example" "$APP_DIR/.env"
  chmod 600 "$APP_DIR/.env"
  echo "已创建 $APP_DIR/.env（默认账号 admin，首次登录密码 nicaicaikan）"
else
  chmod 600 "$APP_DIR/.env"
  echo "保留已有 $APP_DIR/.env，不覆盖账号密码"
fi

echo "==> 4/5 安装 systemd 服务"
cp "$PROJECT_DIR/deploy/caddymanager.service" /etc/systemd/system/$SERVICE.service
systemctl daemon-reload

echo "==> 5/5 启动"
systemctl enable --now $SERVICE
systemctl status $SERVICE --no-pager || true

cat <<'MSG'

安装完成。
首次登录账号: admin
首次登录密码: nicaicaikan（首次登录后会强制修改）

如需在首次登录前自定义初始账号密码，请编辑:
  /opt/caddymanager/.env
然后执行:
  sudo systemctl restart caddymanager

修改后的密码只以哈希形式保存在 /opt/caddymanager/data/settings.json。
.env 只用于首次初始化，后续更新不会覆盖已修改密码。

面板地址: http://<云主机IP>:8888
MSG
