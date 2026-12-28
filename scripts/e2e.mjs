/**
 * 端到端自测：用本机 Chrome（无头）+ 假模型服务（scripts/mock-ai.mjs）跑通主要流程。
 *
 * 使用前先启动：
 *   node scripts/mock-ai.mjs
 *   npx vite --port 5173 --strictPort
 * 然后运行：
 *   node scripts/e2e.mjs
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { unzipSync } from "fflate";
import { chromium } from "playwright-core";

const BASE = process.env.E2E_BASE_URL || "http://localhost:5173/";
const OUT = join(process.cwd(), "test-results");
mkdirSync(OUT, { recursive: true });

function makeWav(seconds = 2, sampleRate = 16000) {
  const samples = Math.floor(seconds * sampleRate);
  const buffer = Buffer.alloc(44 + samples * 2);
  buffer.write("RIFF", 0);
  buffer.writeUInt32LE(36 + samples * 2, 4);
  buffer.write("WAVE", 8);
  buffer.write("fmt ", 12);
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20);
  buffer.writeUInt16LE(1, 22);
  buffer.writeUInt32LE(sampleRate, 24);
  buffer.writeUInt32LE(sampleRate * 2, 28);
  buffer.writeUInt16LE(2, 32);
  buffer.writeUInt16LE(16, 34);
  buffer.write("data", 36);
  buffer.writeUInt32LE(samples * 2, 40);
  for (let i = 0; i < samples; i++) {
    const v = Math.round(Math.sin((2 * Math.PI * 440 * i) / sampleRate) * 6000);
    buffer.writeInt16LE(v, 44 + i * 2);
  }
  return buffer;
}

const errors = [];
let step = 0;
function log(msg) {
  step += 1;
  console.log(`[e2e ${String(step).padStart(2, "0")}] ${msg}`);
}

async function main() {
  const browser = await chromium.launch({
    executablePath: "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    headless: true,
    args: ["--autoplay-policy=no-user-gesture-required"],
  });
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    locale: "zh-CN",
    permissions: ["microphone"],
    acceptDownloads: true,
  });
  // 无头 Chrome 里拿不到系统麦克风，用 WebAudio 振荡器伪装一个可录音的麦克风
  await context.addInitScript(() => {
    if (!navigator.mediaDevices) return;
    navigator.mediaDevices.getUserMedia = async () => {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      const ctx = new Ctx();
      await ctx.resume();
      const osc = ctx.createOscillator();
      osc.frequency.value = 440;
      const gain = ctx.createGain();
      gain.gain.value = 0.2;
      const dest = ctx.createMediaStreamDestination();
      osc.connect(gain).connect(dest);
      osc.start();
      return dest.stream;
    };
  });
  const page = await context.newPage();
  page.on("pageerror", (err) => errors.push(`pageerror: ${err.message}`));
  page.on("requestfailed", (req) => {
    const failure = req.failure()?.errorText ?? "";
    // 导航离开页面时被取消的请求属于正常现象
    if (!failure.includes("ERR_ABORTED")) errors.push(`requestfailed: ${req.url()} ${failure}`);
  });
  page.on("console", (msg) => {
    if (msg.type() === "error") {
      const loc = msg.location();
      errors.push(`console.error: ${msg.text()} @ ${loc.url || "?"}`);
    }
  });

  // 1. 首页空状态
  await page.goto(BASE, { waitUntil: "networkidle" });
  await page.getByText("还没有纪要").waitFor({ timeout: 15000 });
  await page.screenshot({ path: join(OUT, "01-home-empty.png") });
  log("首页空状态渲染正常");

  // 1b. 真实浏览器中验证 Markdown 消毒与中文加粗
  const sanitized = await page.evaluate(async () => {
    const mod = await import("/src/lib/markdown.ts");
    return mod.renderMarkdown('## 测试\n<img src=x onerror=alert(1)>正文 **"粗体"**');
  });
  if (sanitized.includes("onerror") || !sanitized.includes("<strong>")) {
    throw new Error(`Markdown 消毒/加粗异常: ${sanitized}`);
  }
  log("真实浏览器中 Markdown 渲染与消毒正常（过滤 onerror，中文引号加粗生效）");

  // 2. 设置：选择百炼按量计费 + 假代理 + 测试连接 + 读取套餐模型列表
  await page.getByRole("button", { name: "设置", exact: true }).click();
  await page.getByText("模型服务").first().waitFor();
  await page.getByRole("radio", { name: /百炼 · 按量计费/ }).click();
  await page.getByPlaceholder("粘贴 API Key").fill("sk-test-mock");
  await page.getByPlaceholder("留空则直连 dashscope.aliyuncs.com").fill("/mock-ai");
  await page.getByRole("button", { name: "测试连接" }).click();
  await page.getByText(/连接成功/).waitFor({ timeout: 15000 });
  await page.getByText(/已读取套餐支持的 16 个对话模型、1 个转写模型/).waitFor({ timeout: 15000 });
  const chatOptions = await page.locator("#chat-model-select option").allTextContents();
  if (!chatOptions.some((t) => t.includes("deepseek-v4.1-flash"))) {
    throw new Error("模型下拉里缺少 deepseek-v4.1-flash");
  }
  if (chatOptions.some((t) => t.includes("wan2.7-image") || t.includes("qwen-audio-3.0-asr-flash"))) {
    throw new Error("模型下拉里混入了非对话模型");
  }
  await page.locator("#chat-model-select").selectOption("deepseek-v4.1-flash-1214");
  if ((await page.locator("#chat-model-select").inputValue()) !== "deepseek-v4.1-flash-1214") {
    throw new Error("切换纪要模型失败");
  }
  const selectedLabel = await page.locator("#chat-model-select option:checked").innerText();
  if (!selectedLabel.includes("推荐")) throw new Error(`推荐的模型标签不对: ${selectedLabel}`);
  await page.screenshot({ path: join(OUT, "02-settings.png"), fullPage: true });
  log(`设置页通过连接测试，模型下拉已加载套餐全部 ${chatOptions.length - 1} 个对话模型并切换成功`);

  // 3. 首页「上传录音」入口 → 上传音频 → 自动生成标题和纪要
  await page.getByRole("button", { name: "纪要", exact: true }).click();
  await page.getByRole("button", { name: "上传录音" }).click();
  await page.waitForURL(/#\/record/);
  const uploadSelected = await page.getByRole("tab", { name: /上传音频/ }).getAttribute("aria-selected");
  if (uploadSelected !== "true") throw new Error("首页「上传录音」入口没有切到上传模式");
  const wavPath = join(OUT, "sample.wav");
  writeFileSync(wavPath, makeWav(2));
  await page.locator('input[type="file"]').first().setInputFiles(wavPath);
  await page.waitForURL(/#\/note\//, { timeout: 10000 });
  await page.getByText("一句话摘要").waitFor({ timeout: 20000 });
  await page.waitForFunction(() => document.querySelector(".stream-status") === null, null, { timeout: 20000 });
  const title = await page.locator(".title-input").inputValue();
  if (title !== "周末杭州游计划与分工") throw new Error(`自动标题不符合预期: ${title}`);
  await page.screenshot({ path: join(OUT, "03-note-upload.png"), fullPage: true });
  log(`上传音频流程完成：标题「${title}」`);

  // 4. 切换逐字稿 + 刷新后历史仍在
  await page.getByRole("tab", { name: "逐字稿" }).click();
  await page.getByText("今天周末，咱们商量一下").first().waitFor({ timeout: 8000 });
  await page.screenshot({ path: join(OUT, "04-note-transcript.png"), fullPage: true });
  await page.reload({ waitUntil: "networkidle" });
  await page.locator(".title-input").waitFor({ timeout: 10000 });
  const titleAfterReload = await page.locator(".title-input").inputValue();
  if (titleAfterReload !== "周末杭州游计划与分工") throw new Error("刷新后历史记录未保留");
  log("逐字稿展示正常，刷新后记录仍然存在（IndexedDB 持久化）");

  // 5. 生成其他形式的纪要（行动项）
  await page.getByRole("button", { name: "更多形式" }).click();
  await page.getByRole("button", { name: /行动项/ }).click();
  await page.getByText("行动项清单").waitFor({ timeout: 20000 });
  await page.waitForFunction(() => document.querySelector(".stream-status") === null, null, { timeout: 20000 });
  const docTabs = await page.locator(".doc-tab").allTextContents();
  if (!docTabs.some((t) => t.includes("通用纪要")) || !docTabs.some((t) => t.includes("行动项"))) {
    throw new Error(`纪要形式标签不符合预期: ${docTabs.join(" | ")}`);
  }
  await page.screenshot({ path: join(OUT, "05-note-actions.png"), fullPage: true });
  log("可追加生成其他形式的纪要（行动项）");

  // 5b. 重新生成时可填写调整方向（选填）
  await page.locator(".doc-tab", { hasText: "通用纪要" }).click();
  await page.locator(".paper-foot").getByRole("button", { name: /重新生成/ }).click();
  await page.getByLabel("调整方向").fill("更简洁一些，突出待办事项");
  await page.getByRole("button", { name: "开始重新生成" }).click();
  await page.getByRole("button", { name: "开始重新生成" }).waitFor({ state: "detached", timeout: 5000 });
  await page.getByText("一句话摘要").waitFor({ timeout: 20000 });
  await page.waitForFunction(() => document.querySelector(".stream-status") === null, null, { timeout: 20000 });
  log("重新生成弹层：可填写调整方向（选填），确认后重新生成完成");

  // 6. 导出 Markdown
  await page.getByRole("button", { name: "更多操作" }).click();
  const [download] = await Promise.all([
    page.waitForEvent("download", { timeout: 10000 }),
    page.getByRole("button", { name: /导出 Markdown/ }).click(),
  ]);
  const mdPath = join(OUT, "exported.md");
  await download.saveAs(mdPath);
  log(`导出 Markdown 成功：${download.suggestedFilename()}`);

  // 6b. 导出 Word 与 PDF
  const exportCases = [
    { label: /导出 Word 文档/, ext: ".docx", magic: "PK", minSize: 1500 },
    { label: /导出 PDF 文档/, ext: ".pdf", magic: "%PDF", minSize: 3000 },
  ];
  for (const item of exportCases) {
    await page.getByRole("button", { name: "更多操作" }).click();
    const [dl] = await Promise.all([
      page.waitForEvent("download", { timeout: 60000 }),
      page.getByRole("button", { name: item.label }).click(),
    ]);
    const file = join(OUT, `exported${item.ext}`);
    await dl.saveAs(file);
    const bytes = readFileSync(file);
    if (bytes.length < item.minSize || !bytes.subarray(0, item.magic.length).toString("latin1").includes(item.magic)) {
      throw new Error(`导出 ${item.ext} 异常：${bytes.length} 字节（${dl.suggestedFilename()}）`);
    }
    log(`导出 ${item.ext} 成功：${dl.suggestedFilename()}（${bytes.length} 字节）`);
    await page.waitForTimeout(400);
  }

  // 7. 录音流程（Chrome 假麦克风）
  await page.goto(BASE + "#/record", { waitUntil: "networkidle" });
  await page.getByRole("button", { name: "开始录音" }).click();
  await page.getByText("正在录音…").waitFor({ timeout: 10000 });
  await page.waitForTimeout(1600);
  await page.screenshot({ path: join(OUT, "06-recording.png") });
  await page.getByRole("button", { name: "停止并生成纪要" }).click();
  await page.waitForURL(/#\/note\//, { timeout: 10000 });
  await page.getByText("一句话摘要").waitFor({ timeout: 30000 });
  await page.waitForFunction(() => document.querySelector(".stream-status") === null, null, { timeout: 30000 });
  await page.screenshot({ path: join(OUT, "07-note-record.png"), fullPage: true });
  log("录音 → 停止 → 自动转写并生成纪要 流程完成");

  // 8. 首页列表
  await page.goto(BASE + "#/", { waitUntil: "networkidle" });
  await page.locator(".note-card").first().waitFor({ timeout: 10000 });
  const count = await page.locator(".note-card").count();
  if (count !== 2) throw new Error(`首页应有 2 条纪要，实际 ${count}`);
  await page.screenshot({ path: join(OUT, "08-home-list.png"), fullPage: true });

  // 9. 搜索过滤
  await page.getByLabel("搜索纪要").fill("不存在的关键词xyz");
  await page.getByText("没有找到匹配的纪要").waitFor({ timeout: 5000 });
  await page.getByLabel("搜索纪要").fill("杭州");
  await page.locator(".note-card").first().waitFor({ timeout: 5000 });
  log("首页列表、搜索过滤正常");

  // 10. 设置页：完整备份（含录音）→ 清空 → 恢复
  await page.goto(BASE + "#/settings", { waitUntil: "networkidle" });
  await page.getByText("完整备份（含录音）").waitFor({ timeout: 8000 });
  await page.screenshot({ path: join(OUT, "09-settings-full.png"), fullPage: true });

  const [zipDownload] = await Promise.all([
    page.waitForEvent("download", { timeout: 30000 }),
    page.getByRole("button", { name: /导出完整备份（ZIP）/ }).click(),
  ]);
  const zipPath = join(OUT, "full-backup.zip");
  await zipDownload.saveAs(zipPath);
  const zipFiles = Object.keys(unzipSync(new Uint8Array(readFileSync(zipPath))));
  if (!zipFiles.includes("jiaji-backup.json") || zipFiles.filter((f) => f.startsWith("audio/")).length < 2) {
    throw new Error(`完整备份 ZIP 内容不完整: ${zipFiles.join(", ")}`);
  }
  await page.getByText(/上次完整备份：/).waitFor({ timeout: 5000 });
  log(`导出完整备份成功（ZIP 内含 backup.json 与 ${zipFiles.filter((f) => f.startsWith("audio/")).length} 个录音分片）`);

  await page.getByRole("button", { name: /清空全部本地数据/ }).click();
  await page.getByRole("button", { name: "确认清空" }).click();
  await page.getByText("已清空全部本地数据").waitFor({ timeout: 5000 });
  await page.getByRole("button", { name: "纪要", exact: true }).click();
  await page.getByText("还没有纪要").waitFor({ timeout: 5000 });

  await page.getByRole("button", { name: "设置", exact: true }).click();
  await page.locator('input[type="file"][aria-label="选择完整备份 ZIP 文件"]').setInputFiles(zipPath);
  await page.getByText(/已从完整备份恢复 2 篇纪要/).waitFor({ timeout: 15000 });
  await page.getByRole("button", { name: "纪要", exact: true }).click();
  await page.locator(".note-card").first().waitFor({ timeout: 8000 });
  const restoredCount = await page.locator(".note-card").count();
  if (restoredCount !== 2) throw new Error(`恢复后应有 2 条纪要，实际 ${restoredCount}`);
  await page.locator(".note-card").first().click();
  await page.locator(".audio-player").waitFor({ timeout: 8000 });
  await page.locator(".title-input").waitFor({ timeout: 8000 });
  log("清空后从完整备份 ZIP 恢复成功：2 篇纪要、逐字稿与录音播放器都恢复了");

  await browser.close();

  if (errors.length > 0) {
    console.error("\n浏览器错误 / 控制台报错：");
    for (const e of errors) console.error(" -", e);
    process.exit(1);
  }
  console.log("\n全部端到端检查通过");
}

main().catch(async (err) => {
  console.error("E2E 失败:", err);
  if (errors.length) {
    console.error("浏览器错误：");
    for (const e of errors) console.error(" -", e);
  }
  process.exit(1);
});
