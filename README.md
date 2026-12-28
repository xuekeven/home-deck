# HomeDeck

自研的轻量级个人服务器导航仪表盘与服务控制面板，用于替代需要手工维护的服务导航页。

基于 **FastAPI + React + Vite + Tailwind CSS** 构建，支持**自动发现服务**、**启停/重启控制**、**实时日志流**、**多主机切换（本地 + SSH）**、**硬件与三层网络延迟监控**，以及**定时任务调度启停**。

> 设计定位：面向 **Tailscale / 内网** 自托管使用，不建议直接暴露在公网。

---

## 核心特性

- **8 类来源自动发现（每 10 分钟自动同步 + 手动重扫）**
  - Docker 容器（直连 `/var/run/docker.sock`）
  - PM2 托管进程（含子进程端口与累计重启次数）
  - Systemd 系统级服务（`/etc/systemd/system/` 与基础设施白名单）
  - Systemd 用户级服务（`~/.config/systemd/user/`）
  - Systemd Timer 与 Crontab 定时任务
  - Nginx 反向代理路由（自动绑定访问地址，并在 Nginx 详情抽屉展示完整反代规则）
  - `~/repos` 下存在配置但尚未启动的项目
  - 已安装软件 / CLI 工具只读盘点（独立 Tab，不混入「全部服务」）
- **实时遥测与真实网络探测（SSE 每 3 秒推送）**
  - 硬件监控：`CPU`（占用率 / 温度 / 曲线）、`GPU`（显存 / 温度 / 驱动版本）、`RAM`（物理与虚拟内存）、`HDD / 云盘`
  - 三层网络：`Network`、`Network（Tailscale）`、`Network（Clash）` 实时上下行曲线
  - **每 30 秒后端缓存探测**真实连通性与延迟（公网 DNS / Tailscale 对端 / Clash 代理）
- **服务与定时任务控制**
  - 业务应用 / 基础设施：支持 `详情`、`启动`、`重启`、`停止`（受保护服务与核心基础设施强制二次确认）
  - 停止服务后自动保留其已知端口与反代路径，不会变空
  - 定时任务（User Timer / System Timer / Crontab）：支持 `详情`、`执行`、`展开/收起规则`、`停止/启动调度计划`
  - 右侧详情抽屉：展示参数、Nginx 反代规则，并通过 SSE 追踪实时日志（PM2 支持 `stdout` / `stderr` 切换）
- **可自定义与跨端同步**
  - 桌面端表格支持拖拽调整列宽（双击分隔线恢复默认），移动端自动切换为卡片布局
  - 四个区块（「业务应用」「基础设施」「定时任务」「安装软件」）统一标题栏模板，支持拖拽排序与折叠收起
  - 支持编辑服务/任务/软件的显示名称、标签、分类、地址、说明与隐藏状态
  - 主题（默认日间模式 / 暗黑模式）、列宽、折叠状态、软件分类均持久化在服务端 `preferences.json`；当前选中主机保存在浏览器 `localStorage`

---

## 目录结构

```text
home-deck/
├── backend/
│   ├── app/
│   │   ├── main.py          # FastAPI 入口、API 路由与静态资源托管
│   │   ├── config.py        # 配置、主机列表、overrides.yaml 与 preferences.json 读写
│   │   ├── discovery.py     # 本地服务 / 定时任务 / Nginx 路由自动发现引擎
│   │   ├── actions.py       # 服务启停重启、定时任务执行/启停、SSE 日志流
│   │   ├── telemetry.py     # 本地硬件、GPU、三层网络速率与 30s 连通性探测
│   │   ├── remote.py        # 远程 SSH 主机（ControlMaster 复用）扫描与控制
│   │   └── software.py      # 本地与远程安装软件清单扫描
│   └── requirements.txt
├── frontend/
│   ├── index.html           # 默认 data-theme="light"
│   ├── package.json
│   ├── vite.config.ts
│   └── src/
│       ├── App.tsx          # 主页面布局、Tab 筛选、多主机切换与弹窗编排
│       ├── api.ts           # API 请求封装与格式化工具
│       ├── types.ts         # TypeScript 类型定义
│       ├── index.css        # 日间 / 暗黑 CSS 变量主题
│       └── components/      # ServiceTable / JobsTable / SoftwareView / TelemetrySection / DetailDrawer 等
├── ecosystem.config.cjs     # PM2 部署配置
├── nginx-home-deck.conf     # Nginx 反代参考片段（支持 SSE 关闭缓冲）
├── overrides.example.yaml   # 配置示例模板
├── .gitignore
└── README.md
```

---

## 技术栈

- **后端**：Python 3.12+、FastAPI、Uvicorn、psutil、httpx、PyYAML
- **前端**：React 18、TypeScript、Vite 6、Tailwind CSS 4、lucide-react
- **部署**：PM2 + Nginx（`proxy_buffering off` 以支持 SSE 实时推送）

---

## 快速开始

### 1. 准备配置文件

```bash
cp overrides.example.yaml overrides.yaml
```

按你的实际环境编辑 `overrides.yaml`（该文件已被 `.gitignore` 忽略）。

### 2. 安装并启动后端

```bash
cd backend
python3 -m venv .venv
.venv/bin/pip install -r requirements.txt
.venv/bin/uvicorn app.main:app --host 127.0.0.1 --port 7576 --proxy-headers
```

### 3. 构建前端

```bash
cd frontend
npm install
npm run build
```

构建产物输出至 `frontend/dist/`，FastAPI 会自动托管静态文件与 SPA 路由。

### 4. 使用 PM2 常驻 + Nginx 反代

```bash
pm2 start ecosystem.config.cjs
pm2 save
```

将 `nginx-home-deck.conf` 引入你的 Nginx 站点配置（注意保留 `proxy_buffering off;` 和 `proxy_read_timeout 86400;`，确保 SSE 遥测与实时日志不断流），然后重载 Nginx：

```bash
sudo nginx -t && sudo systemctl reload nginx
```

---

## 常用 API

| 方法与路径 | 说明 |
| --- | --- |
| `GET /api/hosts` | 获取已配置的主机列表 |
| `GET /api/telemetry?host=...` | 获取单次硬件、网络速率与连通性延迟快照 |
| `GET /api/telemetry/stream?host=...` | SSE 实时遥测流（每 3 秒推送） |
| `GET /api/discovery?host=...&force=...` | 自动发现服务、定时任务、Nginx 路由与排序 |
| `POST /api/services/{id}/{start\|stop\|restart}` | 服务启停与重启（受保护服务支持 `confirmed` 二次确认） |
| `PATCH /api/services/{id}` | 编辑服务覆盖配置（名称、分组、地址、标签、隐藏等） |
| `POST /api/jobs/{id}/run` | 手动立即执行定时任务 |
| `POST /api/jobs/{id}/{start\|stop}` | 启用 / 停用 Timer 或 Crontab 任务计划 |
| `PATCH /api/jobs/{id}` | 编辑定时任务覆盖配置 |
| `GET /api/software?host=...&force=...` | 获取已安装软件清单 |
| `PATCH /api/software/{id}` | 编辑软件信息或隐藏 |
| `PUT /api/order?host=...&group=...` | 保存列表排序（`app` / `infra` / `jobs` / `software`） |
| `GET / PATCH /api/preferences` | 读写服务端 UI 偏好（`preferences.json`） |
| `GET /api/logs/stream?host=...&kind=...&id=...` | SSE 实时日志流 |
| `GET / PUT /api/overrides` | 在线查看或保存 `overrides.yaml` |

---

## 上传 GitHub 前的安全说明

- `.gitignore` 已自动排除 `overrides.yaml`、`preferences.json`、`backend/.venv/`、`frontend/node_modules/`、`frontend/dist/` 和 `__pycache__/`。
- `Mihomo`（Clash）的 API secret 在运行时从本机配置文件读取，不会返回给前端，也不会写入仓库。
- 首次初始化提交：

```bash
cd /path/to/home-deck
git init
git add .
git status   # 确认没有 overrides.yaml、preferences.json 等个人文件
git commit -m "feat: initial commit of HomeDeck"
```
