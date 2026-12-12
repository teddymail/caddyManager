# Caddy Manager · Caddy 转发配置管理

> 在云主机上**快速配置反向代理转发**、并让 Caddy **秒级生效重启**的 Web 管理服务（默认 8888 端口）。
> 单文件二进制部署，目标机无需安装 Node。

[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
![Language: JavaScript](https://img.shields.io/badge/language-JavaScript-yellow.svg)
![Platform: Linux / macOS](https://img.shields.io/badge/platform-Linux%20%7C%20macOS-lightgrey.svg)
![Node >= 18](https://img.shields.io/badge/Node-%3E%3D%2018-339933.svg)
[![GitHub stars](https://img.shields.io/github/stars/teddymail/caddyManager)](https://github.com/teddymail/caddyManager/stargazers)
[![GitHub last commit](https://img.shields.io/github/last-commit/teddymail/caddyManager)](https://github.com/teddymail/caddyManager)

---

## 解决什么痛点

运维云主机上的 Caddy 转发，传统方式是：`ssh 上云主机 → 手改 Caddyfile → 重启 Caddy → 祈祷没写错`。
每次新增/变更一个后端服务都要重复这套流程，而且：

- ❌ **改配置慢**：手写 Caddyfile 语法容易错，改错一个括号，Caddy 直接起不来，线上全挂
- ❌ **生效慢**：改完要手动 reload / restart，还要担心重启瞬间连接中断
- ❌ **服务多难管**：几十个域名/上游堆在一个文件里，改哪条都不放心，没有清单、没有开关
- ❌ **IP 变了连不上**：后端是动态域名，IP 已变但 Caddy 上游还指向旧 IP，用户直接 502

**Caddy Manager 就是为这几个痛点而生。**

---

## 两大核心能力

### ⚡ 快速生效重启 —— 改完即生效，秒级、零中断、防写挂

在面板或 API 上点「**应用配置**」，服务端自动执行完整流水线，**无需 ssh、无需手动 reload**：

```
生成 Caddyfile → caddy fmt 规范化 → caddy validate 校验（不合格绝不写盘）
→ 原子写盘 → 自动热重载生效
```

- **秒级生效**：优先走 Caddy admin API 热加载（`POST /load`），不重启进程、不丢现有连接；失败自动降级 `caddy reload` / `caddy start`，或执行你配置的 `CADDY_RELOAD_CMD`（如 `systemctl reload caddy`）
- **防写挂**：`caddy validate` 校验不过就中止，**绝不覆盖线上配置**；原子写盘（tmp + rename）保证文件永远完整
- **可回看**：每次应用有步骤反馈（校验→写盘→重载），出问题马上知道卡在哪一步

### 🚀 快速代理转发配置 —— 网页/API 建规则，不用碰 Caddyfile

> 架构与完整生效流程见下方 [架构与生效流程](#架构与生效流程)。

中文 Web 面板（或 REST API）里填一张表，就是一条转发规则：

| 字段 | 示例 | 说明 |
| --- | --- | --- |
| 名称 | 商城 API | 备注 |
| 域名 | `api.shop.com` | 支持多个、支持通配 `*.shop.com` |
| 上游服务 | `http://127.0.0.1:8080` | 支持多地址自动负载均衡 |
| TLS | 自动 HTTPS / 内网自签 / 仅 HTTP | 自动生成对应 Caddy 指令 |
| 路径 | `/api` | **子路径转发**：同域名可按路径分流到不同上游（如 `resume.ykcode.top` → 主站、`resume.ykcode.top/api` → 另一个 IP:端口），自动生成 `handle /api` + `handle /api/*`，可配 `uri strip_prefix` |
| 健康检查 | `/healthz` | 自动生成 health 指令 |
| 启停 | 开/关 | 关掉立即从配置中移除，不用删 |

所有规则存 `data/rules.json`，**一键生成规范 Caddyfile**，还支持：
- **动态域名 IP 自动跟随**：规则选 `dynamic a`，Caddy 定时刷新 A 记录，IP 变了自动切到新后端，无需重载（已用真实 Caddy 端到端验证）；或选「看门狗」模式由管理器定时解析并热重载
- **负载均衡**：多上游自动生成 `lb_policy round_robin`
- **批量/幂等部署**：Ansible playbook 拷一个二进制 + systemd 即完成

---

## 架构与生效流程

```mermaid
flowchart LR
  U["浏览器 / 运维人员"] -->|"配置·启停·应用"| CM["Caddy Manager :8888<br/>Web 面板 + REST API"]
  CM <--> DB["(data/rules.json<br/>转发规则)"]
  CM -->|"应用配置"| GEN["生成 Caddyfile<br/>fmt → validate → 原子写盘"]
  GEN -->|"替换配置"| CF["/etc/caddy/Caddyfile"]
  CF -->|"热加载生效"| CD["Caddy :80/:443"]
  CD --> BE1["后端服务 A<br/>http://127.0.0.1:8080"]
  CD --> BE2["后端服务 B<br/>http://10.0.0.2:9000"]
```

**应用配置 → 秒级生效链路：**

```mermaid
flowchart TD
  A["点击「🚀 应用配置」"] --> B["生成 Caddyfile"]
  B --> C["caddy fmt 规范化"]
  C --> D{"caddy validate 校验"}
  D -- "失败" --> X["⛔ 中止，绝不写盘<br/>线上配置保持不变"]
  D -- "通过" --> E["原子写盘（tmp + rename）"]
  E --> F["自动生效"]
  F --> F1["CADDY_RELOAD_CMD<br/>自定义生效命令"]
  F --> F2["admin API 热加载<br/>POST /load · 秒级 · 不重启"]
  F --> F3["caddy reload"]
  F --> F4["caddy start"]
  F1 & F2 & F3 & F4 --> G["✅ 新配置立即生效<br/>不中断现有连接"]
```

## 30 秒上手

```bash
# 方式一：源码运行（开发，需 Node >= 18）
node src/server.js
# 方式二：单文件二进制（Linux 云主机，无需 Node）
node scripts/build.mjs bun-linux-x64 && scp dist/caddymanager-linux-x64 root@云主机:/usr/local/bin/caddymanager
# 然后打开 http://localhost:8888 或 http://云主机IP:8888
```

1. 点「＋ 新增规则」→ 填域名、上游地址 → 保存
2. 点「👁 预览配置」确认生成的 Caddyfile
3. 点「🚀 应用配置」→ **Caddy 立即重新加载生效** ✅

---

## 界面预览

![Caddy Manager 管理面板](docs/screenshot-main.png)

## 日志查看（转发匹配 + 错误日志）

「应用配置」生成的 Caddyfile 会自动注入日志配置：每个站点写**转发匹配日志**（access），全局写**错误日志**（error）。面板点「📄 日志」即可查看：

- **转发匹配日志**：时间 / 状态码（2xx 绿、3xx 蓝、4xx 橙、5xx 红）/ 方法 / URI / **用户 IP（含 X-Forwarded-For）** / 域名 / 响应大小 / 耗时 —— 完整记录"哪个用户、哪个请求、转发到了哪里、是否成功"
- **错误日志**：WARN / ERROR 级别，含上游连接失败等详细错误
- 支持：类型切换、关键词过滤、行数选择（50~1000）、2 秒自动刷新

日志文件路径按 **环境变量 > 面板手动指定（⚙ 设置，持久化到 `data/settings.json`）> 自动定位** 三级解析：`/var/log/caddy` 可写则用系统路径，否则 `data/`。`CADDY_LOGS=0` 可关闭日志注入。

## 核心能力总览

| 能力 | 说明 |
| --- | --- |
| ⚡ 快速生效 | `fmt → validate → 原子写盘 → admin API 热加载`，秒级生效、零中断、校验不过绝不写盘 |
| 🚀 快速转发配置 | 中文面板 / REST API 建规则，自动生成规范 Caddyfile，支持启停、路径、TLS、健康检查 |
| 🔄 动态域名跟随 | Caddy 原生 `dynamic a` 定时刷新（无需重载）+ 管理器看门狗自动改 IP 并热重载 |
| 🌐 负载均衡 | 多上游自动 `lb_policy round_robin` |
| 🛟 默认兜底 | 未匹配任何路由的请求自动转到 Caddy Manager 错误页（CF 风格），显示用户 IP + 网络→代理→服务主机链路 + 503 |
| 🧯 配置回收站 | 每次应用前**自动备份**线上配置（保留 10 份）；**生效失败自动回滚** + 面板一键恢复，杜绝“瞎写挂全站” |
| 📄 日志查看 | 面板直接看 Caddy **转发匹配日志**（方法/URI/状态/耗时）与**错误日志**（上游连接失败等），支持过滤/自动刷新 |
| 📦 单文件二进制 | Bun 交叉编译 Linux x64/arm64 自包含 ELF，目标机零依赖 |
| 📦 Ansible 部署 | 拷一个二进制 + systemd + 健康检查，幂等可重复执行 |
| 🚀 高性能 | 响应缓存、Gzip、状态缓存、写盘合并；实测 ~1.2 万 QPS / 0.08ms |
| 🔐 鉴权 | **默认强制开启**本地账号密码登录；默认 `admin / nicaicaikan`，首次登录强制改密，会话使用 HttpOnly Cookie |

---

## 动态域名机制（重点场景）

后端大规模使用动态域名、IP 随时变化时，任选其一（推荐第 1 种，可叠加）：

### 1) Caddy 原生 `dynamic a`（推荐）

规则「动态 DNS 机制」选 `caddy`，生成如下配置 —— **Caddy 按 `refresh` 周期自行重新解析 A/AAAA 记录并替换上游池，无需任何重载，IP 一变立即跟随**：

```caddy
shop.example.com {
    reverse_proxy {
        dynamic a dyn-shop.example.com 8080 {
            refresh 30s
            versions ipv4 ipv6
        }
        health_uri /healthz
    }
}
```

> ✅ 已用真实 Caddy v2.11.4 + 本地可控 DNS 端到端验证：翻转 A 记录后，一个 refresh 周期内上游池自动切到新 IP（旧后端 0 流量），翻回后自动恢复。`dynamic a` 是标准 Caddy 内置模块，无需 xcaddy 定制编译。

### 2) 管理器看门狗（`manager` 模式）

规则「动态 DNS 机制」选 `manager`：后台守护进程按 `dnsInterval` 定时解析监听域名，**IP 变化时自动改写规则 upstream（同端口）并触发热重载**，同时记录 `resolvedIps / lastChangedAt / lastError` 便于审计。也可随时点面板「🔄 刷新 DNS」立即执行。

---

## 快速开始与配置

### 本地运行

```bash
node src/server.js          # 默认 8888 端口
```

首次运行自动创建 `data/rules.json`。默认登录账号为 `admin`，初始密码为 `nicaicaikan`；首次登录后会强制修改密码。

### 本地账号密码与 `.env`

首次安装时可在项目根目录创建 `.env`，自定义初始账号密码：

```bash
cp .env.example .env
chmod 600 .env
```

```dotenv
ADMIN_USERNAME=admin
ADMIN_PASSWORD=nicaicaikan
```

`server.js` 启动时会自动读取 `.env`，也可以通过 `ENV_FILE=/absolute/path/.env` 指定路径。首次登录成功后，新密码只以 `scrypt` 哈希保存在 `data/settings.json`，不会保存明文；此后 `.env` 中的初始密码不再覆盖已修改密码。

浏览器登录态保存在 `cm_session` HttpOnly Cookie 中，页面不使用 `localStorage` 保存密码或会话凭据。服务重启后需要重新登录，但新密码会继续生效。

如果忘记密码，需要备份 `data/settings.json` 后仅删除其中的 `auth` 字段（不要删除整个 `data/`），再重启服务并按 `.env` 重新初始化密码。

### 默认兜底（未匹配路由）

生成配置自动附带 HTTP/HTTPS 兜底站点：**未匹配任何规则（包括请求 Host 不存在）的请求 → 转发到 Caddy Manager 的 `/__fallback`，返回 CF 风格错误页**（默认 503），页面显示：

```
🌐 网络(用户IP)  →  🖥 代理(主机名)  →  📦 服务主机(未匹配)
```

同时展示请求方法/路径/域名/时间，提示"没有匹配到任何转发规则"。可在 ⚙ 设置里**开关兜底**和**修改状态码**（400~599）；`FALLBACK_ENABLED` / `FALLBACK_STATUS` / `FALLBACK_TARGET` 环境变量可覆盖。

### 零信任网关错误页（后端异常链路追踪）

所有站点（每个被网关命中的网站）自动注入零信任网关错误页：**仅在无法连接上游或上游连接中断时，才重写到 Caddy Manager 渲染的三节点链路诊断页**，上游正常返回的任何 HTTP 状态码（包括 404、500）都会原样返回给用户：

```
你      ✓ 已正常（用户 IP + 主机名）
网关    ✓ 正常（Caddy Manager）
服务    ✗ 上游连接失败（不展示后端内网地址）
```

页面同时展示请求路径、目标域名、**日志追踪 ID**、时间；管理员可凭日志追踪 ID 在「📄 Caddy 日志」里定位对应请求。页面展示的日志追踪 ID 是完整请求 ID 的 **SHA-256 摘要（前 12 位十六进制）**，简短高效；完整 ID 保留在 Caddy access log 的 `uuid` 字段与下发给后端的 `X-Request-ID` 头中，Manager 控制台会打印 `[gateway-trace] 追踪ID=… 完整ID=…` 一行用于对账。出于安全考虑，**后端内网地址不会展示给终端用户**（仅经内部管道携带 `upstream` 供日志定位）。链路信息全程向下游传递：

- **向下游（后端）**：`X-Real-IP`（用户 IP）、`X-Request-ID`（请求日志 ID）、`X-Gateway-ID`（网关 ID）
- **回传（错误页）**：网关仅经 `handle_errors` 处理上游连接失败，重写到 `/__gateway-error`，以查询参数携带 `status` / `host` / `path` / `ip` / `log_id` / `gateway_id`

网关 ID 默认 `caddymanager`，多网关实例可用环境变量 `GATEWAY_ID` 区分；`forwardHeaders=false` 的规则不注入追踪头。

### Caddyfile 目标路径（自动定位 + 手动指定）

生成的目标 Caddyfile 路径按优先级自动定位：

1. 环境变量 `CADDYFILE_PATH`（最高优先，面板不可改）
2. 面板 ⚙ 设置里手动指定的绝对路径（持久化到 `data/settings.json`）
3. 自动定位：正在运行的 Caddy 进程 `--config` 参数 → `/etc/caddy/Caddyfile` → `~/.config/caddy/Caddyfile` → `data/Caddyfile`

面板「⚙ 设置」里可查看当前路径、来源（环境变量/手动/自动/默认）和全部候选，**点击候选即可切换，或手动输入绝对路径**；留空保存即恢复自动定位。接口：`GET /api/config`、`PUT /api/config/caddyfile-path`。

### 环境变量

| 变量 | 默认 | 说明 |
| --- | --- | --- |
| `PORT` | `8888` | 监听端口 |
| `HOST` | `0.0.0.0` | 监听地址 |
| `DATA_DIR` | `./data` | 数据目录 |
| `RULES_FILE` | `<DATA_DIR>/rules.json` | 规则存储文件 |
| `CADDY_BIN` | `caddy` | caddy 可执行文件 |
| `CADDYFILE_PATH` | 自动定位 | 生成的目标 Caddyfile；**留空自动定位**：`/etc/caddy/Caddyfile` → `~/.config/caddy/Caddyfile` → `data/Caddyfile`，也可在面板 ⚙ 设置里手动指定 |
| `CADDY_RELOAD_CMD` | 空 | 自定义生效命令，如 `systemctl reload caddy`（优先于 admin API / caddy reload） |
| `CADDY_START_CMD` | 空 | 自定义启动命令，如 `systemctl restart caddy` |
| `GATEWAY_ID` | `caddymanager` | 零信任网关 ID：写入 `X-Gateway-ID` 头下发给后端，并显示在网关错误页（多网关实例时用于区分） |
| `ENV_FILE` | `<cwd>/.env` | 本地初始凭据文件路径；文件不存在时不影响启动 |
| `ADMIN_USERNAME` | `admin` | 首次登录账号；仅在 `data/settings.json` 尚无密码哈希时生效 |
| `ADMIN_PASSWORD` | `nicaicaikan` | 首次登录密码；首次登录强制修改，修改后只保存哈希到 `data/settings.json` |
| `AUTH_DISABLED` | 空 | 设为 `1` 时关闭账号密码鉴权，仅建议本地测试 |
| `GLOBAL_TLS_EMAIL` | 空 | 全局 ACME 邮箱 |
| `DNS_WATCH_INTERVAL_MS` | `5000` | 看门狗扫描间隔 |
| `CADDY_ACCESS_LOG` | 自动定位 | Caddy 转发匹配日志文件（默认 `/var/log/caddy/access.log`，不可写则 `data/access.log`）；**也可在面板 ⚙ 设置手动指定** |
| `CADDY_ERROR_LOG` | 自动定位 | Caddy 错误日志文件（默认 `/var/log/caddy/error.log`，不可写则 `data/error.log`）；**也可在面板 ⚙ 设置手动指定** |
| `CADDY_LOGS` | `1` | `0` 时不在生成的 Caddyfile 中注入日志配置 |
| `FALLBACK_ENABLED` | `1` | 未匹配路由时启用默认兜底（转到 Caddy Manager 错误页） |
| `FALLBACK_STATUS` | `503` | 兜底错误页状态码 |
| `FALLBACK_TARGET` | `http://127.0.0.1:<PORT>` | 兜底转发目标（默认 Caddy Manager 自身） |
| `SELF_DOMAIN` | 空 | 面板自身域名（系统保护规则，始终代理到本服务，防删除/覆盖；也可在 ⚙ 设置配置） |
| `QUIET` | 空 | `1` 时关闭请求日志，提升吞吐 |

### REST API

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/api/health` | 公开健康检查，无需登录 |
| GET | `/api/auth/session` | 查询当前 Cookie 会话 |
| POST | `/api/auth/login` | 账号密码登录：`{username,password}` |
| POST | `/api/auth/logout` | 注销当前会话并清除 Cookie |
| POST | `/api/auth/change-password` | 修改密码：`{currentPassword,newPassword}` |
| GET | `/api/status` | Caddy 状态、配置路径、动态规则数 |
| GET/POST | `/api/rules` | 规则列表 / 新建 |
| GET/PUT/DELETE | `/api/rules/:id` | 详情 / 更新 / 删除 |
| POST | `/api/rules/:id/toggle` | 启用/停用 |
| GET | `/api/preview` | 预览生成的 Caddyfile |
| POST | `/api/apply` | 应用配置：`{dryRun:true}` 仅校验；`{writeOnly:true}` 仅写盘；默认完整生效 |
| POST | `/api/refresh-dns` | 立即解析动态域名 + 自动更新 + 热重载 |
| POST | `/api/examples` | 载入示例规则 |

除 `/api/health`、登录、注销和会话查询外，API 均要求登录 Cookie。首次登录尚未改密时，业务 API 返回 `428 PASSWORD_CHANGE_REQUIRED`。

规则字段：`name`、`domains`、`upstream`（支持多地址）、`path`、`stripPrefix`、`tls`（auto/internal/off）、`healthPath`、`extra`、`enabled`、`forwardHeaders`、`trustProxy`、`dnsMode`（off/caddy/manager）、`dnsHost`、`lookupInterval`、`dnsInterval`、`dnsResolvers`。

**转发头（用户 IP 携带）**：规则默认开启「携带转发头」，上游会收到 `X-Real-IP`、`X-Forwarded-Proto`、`X-Forwarded-Host`；`X-Forwarded-For` 由 Caddy 自动追加用户 IP 链（如 `9.9.9.9, 127.0.0.1`）。前置有云负载均衡/Nginx 时，开启「信任前置代理」（`trustProxy`）生成 `trusted_proxies private_ranges`，Caddy 据此解析真实用户 IP。

**域名匹配优先级**：支持通配符 `*.example.com`；请求按 **精确域名 → 通配符** 匹配（如同时配置 `api.example.com` 和 `*.example.com`，访问 `api.example.com` 走精确规则，其他 `*.example.com` 子域走通配规则）。生成 Caddyfile 时精确规则自动排在通配规则之前。

**冲突检测**：新增/编辑/启用规则时自动检测——同域名 + 同路径的「已启用」规则会被**拒绝并明确提示冲突来源**（精确域名与通配符 `*.xxx.com` 可共存，不算冲突；同域名不同路径可共存）。

---

## 发布 Release（自动编译）

### 方式一：GitHub Actions 自动构建（推荐）

仓库已配置 [`.github/workflows/release.yml`](.github/workflows/release.yml)：

```bash
git tag v1.0.0          # 打版本标签
git push origin v1.0.0  # 推送标签
```

Actions 自动执行：**跑测试 → 交叉编译 4 个平台单文件二进制（Linux x64/arm64 + macOS x64/arm64）→ 生成 SHA256 校验和 → 创建 GitHub Release 并上传**。
也可在 Actions 页面手动触发（`workflow_dispatch`）。发布产物在 GitHub Releases 页可直接下载，目标机 `scp` 过去即可运行，无需 Node。

### 方式二：本地手动编译

```bash
node scripts/build.mjs bun-linux-x64      # Linux x86_64
node scripts/build.mjs bun-linux-arm64    # Linux ARM64
node scripts/build.mjs bun-darwin-x64     # macOS Intel
node scripts/build.mjs bun-darwin-arm64   # macOS Apple Silicon
# 产物在 dist/，自行上传/分发
```

日常 push/PR 还会自动跑测试（`.github/workflows/ci.yml`）。

---

## 部署（Linux 云主机）

**方式 A：单文件二进制（推荐，无需 Node）**
```bash
node scripts/build.mjs bun-linux-x64        # 或 bun-linux-arm64（产物在 dist/）
scp dist/caddymanager-linux-x64 root@云主机:/usr/local/bin/caddymanager
ssh root@云主机 "caddymanager"              # 生产请用 systemd 托管（deploy/caddymanager.service）
```

**方式 B：源码运行（开发/调试，需 Node >= 18）**
```bash
sudo bash deploy/install.sh
```

**方式 C：Ansible 一键部署（批量/幂等）**
```bash
node scripts/build.mjs bun-linux-x64
vim deploy/ansible/inventory/production/hosts       # 改成你的云主机
vim deploy/ansible/inventory/production/group_vars/all.yml   # 设置初始密码等
ansible-playbook -i deploy/ansible/inventory/production/hosts deploy/ansible/playbook.yml
```

> **初始账号密码**：Ansible 会在目标机首次创建 `/opt/caddymanager/.env`，权限 `0600`，已有文件不会覆盖。默认账号为 `admin`，默认密码为 `nicaicaikan`；可修改 `caddymanager_admin_username` / `caddymanager_admin_password` 后重新部署。首次登录会强制改密，修改后的哈希保存到 `data/settings.json`，后续 `.env` 不会覆盖它。

生产建议：更新部署时保留 `.env` 与 `data/`；将 `CADDY_RELOAD_CMD=systemctl reload caddy` 交给 systemd 管理 Caddy。

---

## 测试与验证

```bash
npm test                          # 全部单元/API 测试
node scripts/e2e-dynamic-dns.mjs  # 端到端验证 Caddy dynamic a 自动跟随 A 记录变化
```

应用配置流水线（`POST /api/apply`）：
1. 生成 Caddyfile
2. `caddy fmt` 规范化
3. `caddy validate` 校验（**不合格绝不写盘**）
4. 原子写盘（tmp + rename）
5. 生效：自定义命令 → admin API 热加载 → `caddy reload` → `caddy start`

## 安全与可靠性

- **鉴权默认强制开启**：本地账号密码登录，默认初始账号 `admin / nicaicaikan`，首次登录必须修改；密码只保存 `scrypt` 哈希，会话 Cookie 为 HttpOnly / SameSite=Strict，HTTPS 请求自动加 Secure。建议仅在内网/VPN 内暴露 8888 端口。
- **初始凭据只用于初始化**：`.env` 保存首次安装账号密码，应设置权限 `0600` 并加入 `.gitignore`；`data/settings.json` 一旦存在 `auth` 哈希，服务就不再使用 `.env` 覆盖密码。
- **配置回收站 / 自动回滚**：每次「应用配置」写盘前自动备份当前线上 Caddyfile 到 `data/backups/`（保留 10 份）；**新配置生效失败时自动恢复旧配置并重载**，不会因写坏配置导致全站挂掉。面板 ⚙ 设置可查看备份并一键恢复；接口 `GET /api/backups`、`POST /api/backups/:id/restore`。
- **权限预防**：启动时自检 Caddyfile 目标路径可写性并警告；`/api/status` 返回 `caddyfilePathWritable`；写盘失败会明确提示“请检查目标路径权限，或调整 CADDYFILE_PATH”。生产建议以 root 运行（Ansible/systemd 默认）。
- **系统保护规则（防自锁死）**：在 ⚙ 设置里配置「面板自身域名」（如 `dns.ykcode.top`，或环境变量 `SELF_DOMAIN`）后，生成的 Caddyfile **始终注入**一条「该域名 → 本服务」的规则——不存规则库、用户删除/覆盖不了，保证管理面板的访问链路永远在。规则可标记 🔒 受保护（不可删除/停用）。
- **数据落盘可靠性**：规则/设置写盘采用原子写（tmp+rename），**每次写盘前自动备份**旧版本到 `data/backups/`（rules/settings 各保留 10 份）；**写盘失败不再静默**——会明确报「数据落盘失败」并回滚内存，杜绝“看似成功实则丢失”。

## 部署注意事项（防丢数据）

- **`data/` 目录是唯一的持久数据目录**（规则、密码哈希、备份都在这），**不在 git 中**。
- **更新部署时只替换二进制**（或 `git pull` 源码），**必须保留 `.env` 和 `data/` 目录**；切勿用「覆盖整个项目目录 / 重新 clone 到新目录」的方式更新，否则规则、密码和配置会丢失。
- 更新前建议备份整个 `data/`（含 `backups/`）：`tar czf data-backup.tgz data/`。
