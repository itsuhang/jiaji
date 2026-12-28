# 家记 · 家庭会议纪要

> 把家里的话，认真记下来。

一个**本地优先、免登录、纯前端**的家庭会议纪要 PWA。把手机放在桌上录音（或上传一段已有音频），调用阿里云百炼的大模型完成转写与整理，生成多种形式的会议纪要。所有录音、逐字稿、纪要和 API Key 都只保存在这台设备的浏览器里。

它参考了开源项目 [anarlog](https://github.com/fastrepl/anarlog)（原 Hyprnote）的核心理念——**转录与 LLM 分离、模板化纪要、本地优先**——但针对“家人各自用手机、不想折腾 App 商店和服务器”的场景，重写成了一个纯前端 PWA，不需要 Rust / GPUI / Expo 工具链，也不需要自建后端。

---

## 功能

- **录音**：手机上直接录（长录音每 4 分钟自动分段，不怕中断；支持暂停/继续；录音时尽量保持屏幕常亮）
- **上传音频**：支持 MP3 / M4A / WAV / WebM / OGG 等常见格式，自动解码、重采样、切成 3 分钟片段依次转写
- **多种纪要形式**：通用纪要、行动项、家庭会议、成长记录、学习笔记、聊天记录，另可自定义模板；每条记录可多选、可事后追加、可单独重新生成。**重新生成时可以选填「调整方向」**（如“更简洁，只保留结论和待办”“多留具体细节和原话”），AI 会在不违背逐字稿的前提下优先按你的方向调整；不填则按原模板重新生成
- **自动起标题**：没填标题时，根据内容生成一个简洁的中文标题（可随时手动改）
- **历史记录**：按月份分组、全文搜索（标题 / 纪要 / 逐字稿）、音频回放（多段自动连播）、重新转写
- **多格式导出**：单条纪要可导出 **Markdown / Word（.docx，可编辑）/ PDF（A4）**，并可导出原始录音；设置里可一键导出全部纪要（Markdown / Word）
- **长期保存与迁移**：设置里「完整备份（ZIP，含全部纪要和原始录音）」一键打包，换手机后用「从完整备份恢复」把录音、逐字稿、纪要全部带回；另有只含文字的轻量 JSON 备份；会记录上次完整备份时间并在超过 30 天时提醒
- **模型下拉列表自动同步套餐**：填好 Key 后自动读取当前套餐支持的全部模型（`GET /models`），过滤掉图像/视频/语音等非对话模型后放进下拉框：Token Plan 目前是 16 个对话模型 + 1 个转写模型（`qwen-audio-3.0-asr-flash`），并保留「自定义模型…」入口
- **免登录、无服务器**：没有账号、没有计费、没有云同步；每个家庭成员在自己的手机上各自保存，互不影响
- **可安装到主屏幕**：iOS Safari「添加到主屏幕」、Android Chrome「安装应用」，体验接近原生 App，离线也能打开外壳

---

## 快速开始

需要 Node.js 22+。

```bash
cd family-notes
npm install
npm run dev        # 打开终端提示的地址，默认 http://localhost:5173
```

首次使用：

1. 打开「设置」→ 选择模型服务（见下一节）→ 填入 API Key → 点「测试连接」。
2. 回到「记录」：点大按钮开始录音，或切到「上传音频」选择已有音频文件。
3. 停止录音/选好文件后会自动跳到详情页，依次完成：转写 → 自动标题 → 生成所选纪要（过程会实时显示，可返回列表稍后再看）。

> 本地开发时，Vite 已内置 `/tp-proxy` 代理（见 `vite.config.ts`），Token Plan 的「接口代理地址」可以留空直接调试。
>
> ⚠️ **不要把 `npm run dev` 的地址（`localhost:5173` 或 `192.168.x.x:5173`）当成日常使用的家记**：它只在这台电脑开机且开发服务运行时可用，电脑关机、断网或离开局域网就无法访问，记录也只存在这个地址的浏览器里（首页会显示黄色提示条）。给家人长期使用请打开公网地址 **<https://www.itsuhang.cloud>**（托管在腾讯 EdgeOne，不依赖任何人的电脑）；如果已经在 localhost 上记过内容，在「设置」里导出完整备份（ZIP），再到正式地址恢复即可。

### 没有真实 Key 也想先看效果？

仓库自带一个假模型服务，会返回固定的转写文本和示例纪要：

```bash
npm run mock-ai                      # 终端 A：监听 127.0.0.1:8787
npm run dev                          # 终端 B：启动前端
```

在「设置」里选择「阿里云百炼 · 按量计费」→ API Key 随便填（如 `sk-test`）→「接口代理地址（可选）」填 `/mock-ai`→ 测试连接 / 上传音频，就能看到完整流程。

---

## 模型服务配置

支持三种服务商：

| 服务商 | Key 前缀 | 说明 | 浏览器能否直连 |
| --- | --- | --- | --- |
| 阿里云百炼 · Token Plan | `sk-sp-` | 已购 Token Plan 套餐 | ❌ 需代理地址（见下） |
| 阿里云百炼 · 按量计费 | `sk-` | 按量计费，推荐省事 | ✅ 直连 `dashscope.aliyuncs.com` |
| 自定义 OpenAI 兼容接口 | 任意 | 仅支持把逐字稿整理成纪要，不含转写 | ✅（看服务商 CORS） |

默认模型（都可以在设置里改成别的，输入框带推荐下拉）：

| 用途 | 百炼按量计费 | Token Plan |
| --- | --- | --- |
| 纪要 / 标题 | `qwen3.8-max` | **`deepseek-v4.1-flash-1214`**（最新快模型，推荐；也可换成 `qwen3.8-max` 等） |
| 转写 | `qwen-audio-3.1-asr-flash`（支持开启「区分说话人」） | `qwen-audio-3.0-asr-flash` |

几点说明：

- **为什么 Token Plan 默认用 `deepseek-v4.1-flash-1214` 写纪要？** 实测同一条 16 秒录音的测试纪要：`qwen3.8-max` 默认思考模式约 29 秒，`qwen3.8-max` 关闭思考约 7 秒，而 `deepseek-v4.1-flash` 系列约 3–4 秒，质量可用；起标题也从 10 秒降到约 3 秒。`deepseek-v4.1-flash-1214` 是该系列最新的快照版本，排在推荐位第一位（旧的 `deepseek-v4.1-flash`、`deepseek-v4.1-flash-1017` 等也在下拉列表里）。DeepSeek 是纯文本模型，**语音转写仍由 `qwen-audio-3.0-asr-flash` 完成**。
- **Token Plan 套餐里的 Key 只能用于 Token Plan 的专用域名**，百炼按量计费的 Key 也只能用于普通百炼域名；填错时应用会提示。
- **为什么 Token Plan 需要代理？** 阿里云 Token Plan 的接口（`token-plan.cn-beijing.maas.aliyuncs.com`）不返回 CORS 响应头，浏览器出于同源策略会拦截请求；而普通的百炼接口（`dashscope.aliyuncs.com`）允许跨域。这是服务端的限制，纯前端无法绕过。
- **转写模型**：应用统一用 DashScope 多模态协议调用（`qwen-audio-*` 系列），每次提交一个 3 分钟以内的 16kHz 单声道 WAV 分片；`qwen3-asr-flash` 走 OpenAI 兼容协议也能用（限 5 分钟 / 10MB）。单次接口的 5 分钟限制已被自动分段规避，录音时长没有硬限制（只受手机内存和存储空间影响）。
- **区分说话人**：仅 `qwen-audio-3.1-asr-flash` 支持；由于每 3 分钟分片独立识别，不同分片之间的“说话人 1/2”编号不连续，只适合单段内参考。
- **长会议**：逐字稿超过约 12 万字时，会先分段提炼详细要点再汇总，避免超出上下文或遗漏细节。
- **网络波动自动重试 + 备用上游**：EdgeOne 代理函数对“边缘节点到阿里云”的网络错误：直连最多重试 3 次（退避 300/600ms，等响应头最多 15s），仍失败时自动改走**备用上游 Cloudflare Worker**（`https://jiaji-proxy.itsuhang-jiaji.workers.dev`，它对阿里云再重试 3 次）；全部失败才返回可读提示“代理暂时无法连接阿里云（网络波动），请稍后重试”；4xx/5xx HTTP 响应不重试、原样返回。App 的纪要/标题请求在**尚未输出任何正文**时，遇到网络错误或 502/503/504 会自动重试 2 次（退避 600/1200ms）；已经输出部分正文后中断不会重试，避免重复内容；语音转写分片自带 3 次重试（网络类/5xx）。
- **模型下拉自动读取套餐**：设置页在填好 Key 与代理后自动请求 `GET {base}/models`（带防抖与竞态取消）：Token Plan 实测返回 25 个模型，过滤掉图像/视频/TTS/实时语音/决策模型后为 **16 个对话模型**（排序第一的是 `deepseek-v4.1-flash-1214`，其后是 `deepseek-v4.1-flash`、`qwen3.8-max`、`qwen3.8-flash`、`deepseek-v4-pro`、`qwen3.7-plus`、`glm-5.4` 等）和 **1 个转写模型**（`qwen-audio-3.0-asr-flash`）；拉取失败时回退到内置常用列表并显示原因与「重试」。

### Token Plan 代理（部署一次，一劳永逸）

> 当前站点（`www.itsuhang.cloud`）已内置**同域代理**：`/tp-proxy/*` 由 EdgeOne Node Function 转发到 Token Plan（见 `edgeone/cloud-functions/tp-proxy/[[default]].js`），设置里直接填 `https://www.itsuhang.cloud/tp-proxy` 即可，不需要下面的 Worker。以下方案适合自建或迁移到别的托管时使用。

任选其一：

**方案 A：Cloudflare Worker（免费，最省事）**

1. 安装 [Wrangler](https://developers.cloudflare.com/workers/wrangler/) 并登录，或直接在 Cloudflare 控制台新建一个 Worker 粘贴代码。
2. 使用仓库里的 [`proxy/cloudflare-worker.js`](proxy/cloudflare-worker.js)（它只是把请求转发到 Token Plan 域名并补上 CORS 响应头，不保存任何数据）。
3. 部署后得到一个地址，例如 `https://jiaji-proxy.你的名字.workers.dev`。
4. 在「家记 → 设置 → 接口代理地址」填入这个地址，点「测试连接」。

命令行版本（项目已自带 `wrangler@3`，不需要全局安装）：

```bash
npx wrangler login
npx wrangler deploy proxy/cloudflare-worker.js --name jiaji-proxy --compatibility-date 2026-01-01
```

> 注意：`*.workers.dev` 在部分网络环境可能不稳定或无法访问。如果家人打不开，可以给 Worker 绑定一个自定义域名，或改用方案 B。

**方案 B：自己的服务器 / 云函数 / Nginx**

任何能把请求转发到 `https://token-plan.cn-beijing.maas.aliyuncs.com` 并补上 CORS 头的反向代理都可以。要求：

- 保留路径：`/api/...` 和 `/compatible-mode/...` 原样转发；
- 允许 `Authorization`、`Content-Type` 请求头，并处理浏览器发出的 `OPTIONS` 预检，返回 `Access-Control-Allow-Origin`（建议直接回显请求的 `Origin`）；
- 流式响应（`text/event-stream`）不要缓冲，原样透传。

Nginx 示例（假设同域部署在 `/tp` 路径下，就无需额外 CORS 配置）：

```nginx
location /tp/ {
    proxy_pass https://token-plan.cn-beijing.maas.aliyuncs.com/;
    proxy_ssl_server_name on;
    proxy_set_header Host token-plan.cn-beijing.maas.aliyuncs.com;
    proxy_buffering off;
    proxy_cache off;
    proxy_read_timeout 600s;
    proxy_pass_request_headers on;
}
```

然后把「接口代理地址」填成 `https://你的域名/tp`。该站点必须是 HTTPS。

---

## 部署（让家人用上）

### 当前已部署的实例（主用：腾讯云 EdgeOne Makers）

- **访问地址**：**<https://www.itsuhang.cloud>**（腾讯 EdgeOne Makers，海外加速区域，免 ICP 备案；自定义域名 `www.itsuhang.cloud`，DNS 在腾讯云 DNSPod）
- **Token Plan 同域代理**：`https://www.itsuhang.cloud/tp-proxy`（EdgeOne Node Function，源码 `edgeone/cloud-functions/tp-proxy/[[default]].js`，与站点同域，不依赖 `workers.dev`）
- **EdgeOne 项目**：`jiaji-site`（项目 ID `makers-rzcoh77rhgjf`），部署脚本 `scripts/deploy-edgeone.sh`
- **源码仓库**：<https://github.com/itsuhang/jiaji>（公开，不含任何 Key 或用户数据）

手机打开 <https://www.itsuhang.cloud> → 添加到主屏幕 → 「设置」→ 模型服务选「阿里云百炼 · Token Plan」→ 粘贴 `sk-sp-` 开头的 API Key → 「接口代理地址」填 `https://www.itsuhang.cloud/tp-proxy` → 「测试连接」。家人各自在自己的手机上做同样的事即可。

以后更新部署（主用）：

```bash
npm run deploy            # = bash scripts/deploy-edgeone.sh：构建 dist/ + /tp-proxy 函数，发布到 EdgeOne
```

> 说明：
> - 首次使用 EdgeOne CLI 需要登录一次：`npx edgeone login --site china`（浏览器里用腾讯云账号确认）。
> - EdgeOne Makers 的**默认域名**在中国大陆网络下只有 3 小时有效的预览链接（需自定义域名才能长期访问）；**国内节点加速**需要域名完成 ICP 备案（当前未备案，跑的是海外加速区域，免备案）。
> - `edgeone/edgeone.json` 把 Node Function 的 `maxDuration` 设为平台允许的最大值 120 秒。默认的 `deepseek-v4.1-flash-1214` 很快，正常家庭会议远低于上限；如果手动换回 `qwen3.8-max` 生成超长纪要而超时，可以换回 `deepseek-v4.1-flash-1214` 或 `qwen3.8-flash` 再试。
> - 敏感内容只经腾讯 EdgeOne 边缘节点转发到阿里云 Token Plan，代理函数不保存、不打印请求内容。

### 备用部署（GitHub Pages + Cloudflare Worker）

- 前端（GitHub Pages）：<https://itsuhang.github.io/jiaji/>
- Token Plan 代理（Cloudflare Worker）：`https://jiaji-proxy.itsuhang-jiaji.workers.dev`（代码：`proxy/cloudflare-worker.js`）

国内网络下 `*.workers.dev` 与 `*.github.io` 可能被 DNS 污染或访问不稳定，所以只作为备用。更新命令：

```bash
npm run deploy:pages     # 重新构建并发布前端到 GitHub Pages
npm run deploy:worker    # 更新 Cloudflare Worker
```

> `wrangler@3` 固定在 devDependencies（兼容 Node 22.12；wrangler 4 要求 Node ≥ 22.19）。

### 一般部署方式

`npm run build` 会把整个应用输出到 `dist/`，是**纯静态文件**，放到任何 HTTPS 静态托管即可：

- GitHub Pages、Cloudflare Pages、腾讯云 EdgeOne Pages、Vercel、Netlify、阿里云 OSS + CDN、自己的服务器……
- 已配置 `base: './'` 和 hash 路由，放在子路径（例如 `https://name.github.io/jiaji/`）也能正常工作。
- 麦克风 API 要求 **HTTPS**（`localhost` 除外），所以不要用 `http://192.168.x.x` 的地址在手机上录音。

部署后让家人：

- **iPhone / iPad**：用 Safari 打开网址 → 底部「分享」→「添加到主屏幕」。
- **Android**：用 Chrome 打开网址 → 右上角菜单 →「安装应用」（或「添加到主屏幕」）。

之后从主屏幕图标打开就是全屏 App 的体验。**每人各自独立**：每个人的记录都保存在自己手机的浏览器里（IndexedDB），不需要账号，也不用做任何同步。换手机或清除浏览器数据前，请先在「设置 → 导出备份」保存一份 JSON（音频需要单独导出）。

> 同一个域名下，每个人的 API Key 也是各自在设置里填自己的。如果全家共用同一个 Key，直接把 Key 和代理地址告诉家人即可。

---

## 数据与隐私

| 数据 | 位置 |
| --- | --- |
| 录音分片（Blob） | 本机 IndexedDB（`jiaji` 数据库的 `audio` 表） |
| 标题、逐字稿、纪要、处理状态 | 本机 IndexedDB（`notes` 表） |
| API Key、服务商、模型、模板等设置 | 本机 `localStorage` |
| 导出文件 | 通过浏览器下载，保存到设备文件系统 |

会离开设备的数据只有发给你所选阿里云服务商的请求内容：音频分片（转写时）和逐字稿（生成纪要/标题时）。应用没有自建后端，没有统计埋点，没有第三方脚本，也不加载外部字体。

### 长期保存录音和记录（重要）

记录默认只存在这台手机的浏览器（IndexedDB）里。浏览器数据可能因为清除站点数据、卸载、无痕模式或系统回收存储而丢失，所以**长期保存请依赖导出的备份文件**：

| 方式 | 内容 | 适用场景 |
| --- | --- | --- |
| **完整备份（ZIP）**（设置 → 数据与隐私） | `jiaji-backup.json`（全部标题/逐字稿/纪要）+ `audio/<记录ID>/00.webm…`（原始录音分片） | **长期归档、换手机迁移**；建议每 1–3 个月导出一次，保存到电脑、iCloud、网盘或移动硬盘 |
| 从完整备份恢复 | 选择之前导出的 ZIP | 新手机/新浏览器上把全部记录和录音导回来；同一条记录（相同 ID）已存在时自动跳过，不覆盖现有数据 |
| 文字备份（JSON） | 只有标题/逐字稿/纪要，不含音频与 API Key | 文件小，适合经常导出；文本备份导入仅支持这种 JSON |
| 单条导出 | Markdown / Word（.docx）/ PDF / 录音原文件 | 分享、打印、放进其他笔记软件 |

- 首次保存录音后会尝试向浏览器申请**持久化存储**（`navigator.storage.persist()`），也可以在「设置 → 数据与隐私」手动开启；开启后浏览器不会主动清理，但**仍然建议定期导出完整备份**。
- 完整备份导出成功后会记录「上次完整备份」时间，超过 30 天会在设置里提醒。
- 所有导出文件都通过浏览器下载到设备；**API Key 永远不会被导出**。
- 使用无痕模式或清除站点数据会导致本地记录丢失。

---

## 使用说明

**录音页（记录）**

- 大圆按钮开始录音 → 中间是停止（保存并生成纪要），左边暂停/继续，右边放弃。
- 录音过程中如果从底部导航或浏览器返回离开页面，会弹窗确认或自动停止并保存，不会在后台偷偷继续录。
- 「标题（可选）」不填就会按内容自动起标题；「生成哪些纪要」可多选（默认在设置里配置，默认是「通用纪要」）。
- 「上传音频」支持点击选择和拖拽；单个文件 > 500MB 会被拒绝，> 150MB 会提示耗时较长。

**详情页**

- 顶部标题可以直接点进去改名；下方是录音播放器（多段录音自动连播，可拖动进度）。
- 「纪要 / 逐字稿」切换；纪要区域上方的胶囊标签用来切换不同形式，「＋ 更多形式」可以追加生成其余模板（如行动项、家庭会议……）。
- 生成中会实时流式显示内容；右上角「⋯」里可以：导出 Markdown、导出 Word 文档（.docx）、导出 PDF 文档（A4）、复制全文、导出录音、生成其他形式、重新转写、删除记录。导出 Word/PDF 期间菜单项显示「正在生成…」并禁用，避免重复生成。
- 对纪要内容不满意时，点纪要卡片底部「重新生成」会先弹出小面板：**「调整方向（选填）」**可以写“更简洁，只保留结论和待办”“多保留具体细节和原话”等；不填直接确认就是按原模板重来。确认后该模板按新方向重新生成并覆盖旧内容。
- 出错时顶部会出现红色提示和「重试 / 去设置」；已完成的纪要不会因为另一个模板失败而丢失，重试时只补做失败的部分。
- 关掉页面或刷新也没关系：下次打开会自动继续未完成的任务（转写中的会重新转写该条；未完成的纪要继续生成）。

**设置**

- 模型服务、API Key、代理地址；**纪要模型 / 转写模型改为下拉选择**：填好 Key 与代理后自动读取当前套餐支持的全部模型（加载中 / 成功数量 / 失败可重试，失败时回退为常用模型列表）；列表末尾保留「自定义模型…」可以手填任意模型 ID。另有转写语言提示、区分说话人。
- 默认纪要形式；自定义模板（名称 + 整理要求）。
- 数据与隐私：占用空间、持久化存储、完整备份（含录音 ZIP）导出/恢复、上次备份时间与提醒、全部纪要导出（Markdown / Word）、文字备份（JSON）导出/导入、清空全部数据。
- 使用说明（添加到主屏幕、长期保存与迁移等）。

---

## 已知限制

- **不能录手机通话或线上会议里对方的声音**：手机浏览器只能拿到麦克风。面对面谈话、开扬声器、或把录音文件导出来上传都没问题；如果以后需要“系统内录”，Android 需要原生壳，iOS 基本不可行。
- **录音时保持页面在前台**：切到其他 App 或锁屏后，手机浏览器可能暂停或中断录音（应用已尽量申请屏幕常亮并提示）。长时间录音请把手机放桌上、屏幕朝上。
- **iOS 需要较新系统**：建议 iOS 16+ 的 Safari；较旧系统可能不支持 MediaRecorder 或音频解码。
- **超长音频受手机内存限制**：上传几小时的大文件时，解码重采样比较吃内存，建议在电脑上打开或提前剪短。
- **说话人编号按 3 分钟分片独立编号**，跨分片不连续。
- **AI 整理仅供参考**：语音识别可能有同音字错误，纪要是模型根据逐字稿生成的，重要事项请以逐字稿和录音为准。
- **Token Plan 必须配置代理**（原因见上）；百炼按量计费不需要。
- **PDF 是 A4 版式的图片型 PDF**：中文不依赖字体嵌入、在手机主屏幕 PWA 里可直接生成；但文字不可选中/搜索（需要可编辑文字请用 Word 或 Markdown 导出）。超长纪要（>100 页）会截断。
- **Word（.docx）为标准 Office 文档**：可用 Microsoft Word / WPS / Pages 打开继续编辑；Markdown 里的标题、列表、表格、加粗、引用会转成对应的 Word 样式。
- **模型下拉依赖接口支持 `GET /models`**：Token Plan / 百炼 / 常见 OpenAI 兼容服务都支持；不支持的服务商会提示并回退到内置推荐列表，仍可手动输入模型名。

---

## 开发与测试

```bash
npm run dev        # 本地开发（含 /tp-proxy 与 /mock-ai 代理）
npm run build      # 类型检查 + 生产构建到 dist/
npm run preview    # 预览生产构建
npm run icons      # 由脚本重新生成 PWA 图标
npm test           # 72 个单元/集成测试（Vitest + fake-indexeddb + happy-dom）
npm run mock-ai    # 假模型服务，端口 8787

# 端到端自测（本机需装有 Google Chrome）：
npm run mock-ai            # 终端 A
npx vite --port 5173 --strict-port   # 终端 B（或 npm run dev）
npm run e2e                # 终端 C：无头 Chrome 跑通 录音/上传/持久化/追加模板/Markdown·Word·PDF 导出/完整备份 ZIP 恢复
```

端到端脚本（`scripts/e2e.mjs`）使用本机 Chrome，截图输出在 `test-results/`（已 gitignore）。它用 WebAudio 振荡器模拟麦克风，不依赖真实设备。

### 目录结构

```
family-notes/
├── index.html                 # PWA 元信息（iOS 主屏幕、主题色）
├── vite.config.ts             # Vite + vite-plugin-pwa + 开发代理
├── proxy/
│   └── cloudflare-worker.js   # Token Plan CORS 转发代理（Cloudflare Worker，备用）
├── edgeone/
│   ├── edgeone.json           # EdgeOne 函数配置（maxDuration 120s）
│   └── cloud-functions/tp-proxy/[[default]].js   # 同域 Token Plan 代理（/tp-proxy/*）
├── public/                    # 图标、favicon、manifest 资源
├── scripts/
│   ├── generate-icons.mjs     # 用 SVG 生成 PNG 图标
│   ├── mock-ai.mjs            # 假的阿里云百炼接口
│   └── e2e.mjs                # 无头 Chrome 端到端自测
├── src/
│   ├── main.tsx / App.tsx     # 入口、路由（wouter hash 路由）、启动恢复任务
│   ├── styles.css             # 设计系统与全部样式
│   ├── pages/
│   │   ├── HomePage.tsx       # 历史记录、搜索、空状态
│   │   ├── RecordPage.tsx     # 录音 / 上传音频 / 模板与标题
│   │   ├── NotePage.tsx       # 纪要详情、逐字稿、播放器、操作面板
│   │   └── SettingsPage.tsx   # 模型服务、模板、数据与隐私
│   ├── components/            # Icon、Sheet、Markdown、AudioPlayer、BottomNav 等
│   └── lib/
│       ├── types.ts           # Note / Transcript / SummaryDoc / Settings
│       ├── db.ts / store.ts   # IndexedDB 封装 + 响应式内存 store
│       ├── settings.ts        # 服务商预设、默认模型、本地设置
│       ├── templates.ts       # 6 个内置纪要模板 + 自定义模板
│       ├── notes.ts           # 新建记录、保存录音
│       ├── pipeline.ts        # 处理流水线：解码 → 转写 → 标题 → 纪要（可恢复/重试）
│       ├── export.ts          # Markdown 导出、文字备份与恢复
│       ├── export-docx.ts     # Word（.docx）导出：Markdown → docx 样式
│       ├── export-pdf.ts      # PDF 导出：离线 HTML → html2canvas → jsPDF（A4 分页）
│       ├── backup-zip.ts      # 完整备份 ZIP（含录音）打包与恢复
│       ├── markdown.ts        # Markdown 渲染（中文加粗修正 + DOMPurify 消毒）
│       ├── format.ts          # 日期、摘要片段等格式化
│       ├── audio/
│       │   ├── recorder.ts    # MediaRecorder 封装（分段、暂停、电平、Analyser）
│       │   ├── decode.ts      # 解码 + 重采样 16k 单声道 + 切片
│       │   └── wav.ts         # WAV 编码、base64、分片
│       └── api/
│           ├── provider.ts    # 服务商地址解析、错误转换、配置检查
│           ├── asr.ts         # DashScope 多模态 / qwen3-asr 转写
│           ├── chat.ts        # OpenAI 兼容流式对话（SSE 解析）
│           ├── models.ts      # GET /models 拉取套餐全部模型并分类（对话 / 转写）
│           └── summarize.ts   # 提示词、标题、长逐字稿 map-reduce
└── tests/                     # Vitest 单元与流水线集成测试
```

### 设计要点

- **处理流水线幂等可恢复**：`runPipeline` 依据便签当前状态决定要做哪一步（缺逐字稿就转写、缺哪个模板就补哪个）。任务在 `note.requestedTemplates` 里记录“要生成什么”，每个模板完成后标记 `complete`。中途关页面，下次启动 `resumeUnfinishedNotes()` 会接着做；失败重试只补缺失部分，不会重复消耗额度。
- **流式更新**：`streamChat` 解析 SSE，逐段更新内存 store 并节流写入 IndexedDB，界面实时看到纪要逐步出现。
- **提示词**：内置模板强调“不编造、保留数字/人名/时间、清理口语但保留原意、修正明显的同音字”，并要求带时间戳引用原话；摘要提示词会带上逐字稿时间戳。
- **为什么用 hash 路由**：静态托管在任意子路径都不需要服务端重写规则；用 `record-intent` 模块传递“打开上传/录音模式”，避免 hash 路由查询参数残留。
- **没有外部字体/图片/统计**：图标由 SVG 脚本生成，字体使用系统宋体/黑体，整包约 140KB gzip。

---

## 后续可以加什么（当前未实现）

- 家庭共享 / 多设备同步：需要加一个轻量后端（例如家里的小主机或 Cloudflare D1 / Supabase），当前刻意保持“零后端、各自独立”。
- 实时转写（边录边出字）：可以用 Qwen 实时语音识别 WebSocket，但会显著增加复杂度。
- 本机离线转写（Whisper / MLX）：需要服务端或原生壳，手机浏览器上不现实。
- 编辑纪要正文、待办勾选、提醒。
- 更多导出格式（Word / PDF）。

如果之后想把它做成真正的原生 App，可以再用 Capacitor 把 `dist/` 包一层壳（主要收益是后台录音和内录能力），核心代码可以直接复用。
