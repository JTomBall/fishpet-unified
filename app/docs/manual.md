# ✨ 本次最新功能速览（顶置 · v1.4 统合版）

- **云端组件自由装卸更丝滑（v1.4 新增）**：在「设置 → 云端功能模块」或老用户迁移向导中，均可自由勾选安装或取消勾选卸载任意扩展组件；卸载硬件传感前会自动清理残留传感进程防占用，且完整保留所有个人数据。
- **国内加速镜像加固与 Zero-API 抗限流回退（v1.3）**：默认优先腾讯 EdgeOne 节点（`edgeone.gh-proxy.com`）+ `ghfast.top` 文件兜底，遇 GitHub API 限流自动走免 API 校验直下通道。
- **暴露统一免费 GLM 智能接口（v1.2）**：GLM 模式全线智能直连免费 GLM API，并向主进程、渲染端及本机 `/api/ai/*` 统一开放。
- **三模合一 & 持久化提醒中心**：支持 GLM 内置 / DSH 桥接 / 自定义 API 随时互切，提醒重启不丢。

---

# 大肥鱼桌宠 · 统合版（Unified v1.4）

整合原 **GLM 本地版** 与 **PUB 公共版** 的全新统一发布分支；今后不再单独更新旧 GLM 与 PUB 仓库，所有新功能与修复均在此仓库持续迭代。

双击 `FishPet-Unified-Setup-1.4.exe`，在安装向导里选择你喜欢的模式与云端扩展功能，点「安装」即可开箱即用。

## 核心亮点（v1.4 · 2026-12-07）

- **三模合一，安装选型 + 设置随时切换**：
  - **GLM 免费内置（默认推荐）**：沿用现有智谱 GLM 免费接口（`glm-4.5-flash` + 自动备用链 + `glm-4v-flash` 视觉），无需注册 Key 装完即聊；填写个人 Key 时自动优先使用个人密钥。
  - **DSH 桥接模式**：自动发现本机 DeepSeek Harness，联动工作区与情绪记忆插件。
  - **自定义 API 直连**：支持 DeepSeek / OpenAI / 智谱等任意 OpenAI 兼容接口（密钥仅存本机）。
- **云端功能模块（按需下载 / 随时卸载）**：
  - 安装向导勾选，或在 **设置 → 云端功能模块** 一键在线拉取（走加速镜像 + SHA-256 校验）：
    | 模块 | 体积 | 说明 |
    | :--- | :---: | :--- |
    | **DSH 深度桥接插件** | ~0.3 MB | DSH 自动配置、托盘无感收纳与情绪记忆插件（选 DSH 模式时默认勾选） |
    | **Telegram / Bark 手机推送** | ~0.03 MB | Telegram `/work` & `/chat` 严格单侧接收 + 补发队列、`/voice` 朗读开关与 Bark 推送 |
    | **硬件温度传感监控** | ~1.3 MB | `.NET 4.8` 无头按需温度传感桥（CPU / 显卡 / 主板温度，5 分钟空闲自动退出） |
    | **MEGA 云备份 & Apple 日历** | ~0.4 MB | MEGA 加密云备份、本地保险箱与 Apple CalDAV / ICS 日历订阅 |
- **极致瘦身**：裁减 Electron 冗余多语包与未使用的 D3D12 WebGPU 编译器并拆分重型可选模块，大幅降低安装包与硬盘占用，热更新核心补丁仅约 **1.4 MB**。
- **开箱体验完备**：预置 BreezeBlue 在线音色、持久化提醒中心（今日卡片一键确认/取消/自然语言修改）、模糊意图编号消歧、自定义昵称与全球天气。

## 安装与老用户升级

- **全新安装**：下载最新 Release 中的 `FishPet-Unified-Setup-1.4.exe` 双击安装，无需 Python / Node.js / FFmpeg。
- **原 GLM 版 / 原 PUB 版老用户**：直接在现有桌宠的 **设置 → 检查更新 → 一键更新** 即可无缝迁移至统合版（自动保留你原有的 GLM 或 DSH/API 模式、提醒记录、语音与本地配置），之后统一接收本仓库的增量热更新。
- **外部账号零预置**：除默认语音音源与 GLM 免费内置接口外，不预置任何 Telegram / Bark / MEGA / Apple 账号，均由你按需自行填写。

## 公共免费 GLM 智能接口（供扩展与新组件调用）

统合版将已实测可用的内置免费 GLM 接口（文本 `glm-4.5-flash` 自动降级链 + 视觉 `glm-4v-flash`；用户若填写个人智谱 Key 则优先使用个人 Key）封装为统一服务 `app/ai_service.js`，方便所有后续新功能与云端扩展一行调用：

- **主进程 / 云端扩展**：`global.fishPetAi.complete({ prompt, systemPrompt })` / `completeJson(...)` / `vision({ imageBase64, prompt })`
- **前端界面 / 面板**：`window.pet.aiComplete(...)` / `window.pet.aiCompleteJson(...)` / `window.pet.aiVision(...)` / `window.pet.aiStatus()`
- **本机回环 HTTP（仅 `127.0.0.1`）**：`GET /api/ai/status`、`POST /api/ai/complete`、`POST /api/ai/vision`

## 素材与声明

「大肥鱼」Live2D 模型、贴图和原角色形象版权归原作者及角色权利人所有，详见包内 `素材来源与授权说明.md`。

## 更新记录

### 2026.12.07（v1.4）
- 云端组件卸载前按目录自动清理残留传感进程并重试删除，彻底防占用报错；卸载绝不删除个人数据与配置
- 迁移向导放开云端组件自由勾选/取消勾选，支持向导内一站式安装与卸载组件

### 2026.12.07（v1.3）
- 国内加速镜像升级为 **`edgeone.gh-proxy.com`（腾讯 EdgeOne 首位）+ `ghfast.top` 文件兜底**，单节点 10 秒快速故障切换
- 新增 **Zero-API 抗限流回退**（`release-manifest.json` 更新兜底 + `releases/latest/download` 云端模块直下）与 ZIP 头 + SHA-256 双重校验

### 2026.12.07（v1.2）
- 迁移向导新增**可选云端组件勾选安装**（向导内一站式完成模式确认 + 扩展模块下载校验）
- 封装并暴露统一免费 GLM 智能服务 `ai_service.js`（支持主进程 `global.fishPetAi`、渲染进程 `window.pet.aiComplete/aiVision` 及本机回环 `POST /api/ai/complete` 与 `/api/ai/vision`，方便未来所有新组件直接调用）

### 2026.12.07（v1.1）
- 新增老 GLM / PUB 用户迁移重启后的**首次启动模式选择向导**：支持一键继续沿用原模式或切换为 GLM 内置 / DSH 桥接 / 自定义 API，并醒目提醒随时可在「设置 → 连接与更新」自由切换

### 2026.12.07（v1.0）
- 统合原 GLM 版与 PUB 版，新增三模安装分歧与设置页自由切换
- 新增「云端功能模块」按需下载/卸载体系（DSH 桥接 / 手机推送 / 硬件传感 / MEGA & Apple 日历）
- 深度瘦身 Electron 运行时与核心包体，支持老 GLM / PUB 用户设置内平滑迁移

