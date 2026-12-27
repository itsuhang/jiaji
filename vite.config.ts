import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { VitePWA } from "vite-plugin-pwa";

const TOKEN_PLAN_ORIGIN = "https://token-plan.cn-beijing.maas.aliyuncs.com";
const MOCK_AI_ORIGIN = process.env.MOCK_AI_ORIGIN ?? "http://127.0.0.1:8787";

export default defineConfig({
  base: "./",
  plugins: [
    react(),
    VitePWA({
      registerType: "autoUpdate",
      injectRegister: "auto",
      includeAssets: ["favicon.svg", "icons/apple-touch-icon.png"],
      manifest: {
        name: "家记 · 家庭会议纪要",
        short_name: "家记",
        description: "把家里的话，认真记下来。本地优先的家庭会议纪要工具。",
        lang: "zh-CN",
        theme_color: "#FBF7F0",
        background_color: "#FBF7F0",
        display: "standalone",
        start_url: "./",
        scope: "./",
        icons: [
          { src: "icons/icon-192.png", sizes: "192x192", type: "image/png" },
          { src: "icons/icon-512.png", sizes: "512x512", type: "image/png" },
          {
            src: "icons/icon-maskable-512.png",
            sizes: "512x512",
            type: "image/png",
            purpose: "maskable",
          },
        ],
      },
      workbox: {
        globPatterns: ["**/*.{js,css,html,svg,png,ico,webmanifest}"],
        navigateFallback: "index.html",
        cleanupOutdatedCaches: true,
        clientsClaim: true,
        skipWaiting: true,
        maximumFileSizeToCacheInBytes: 6 * 1024 * 1024,
      },
    }),
  ],
  server: {
    host: true,
    proxy: {
      // 本地开发时代理 Token Plan 接口（线上部署请用 proxy/cloudflare-worker.js 或自己的代理）
      "/tp-proxy": {
        target: TOKEN_PLAN_ORIGIN,
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/tp-proxy/, ""),
      },
      // E2E / 本地联调用的假模型服务（scripts/mock-ai.mjs）
      "/mock-ai": {
        target: MOCK_AI_ORIGIN,
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/mock-ai/, ""),
      },
    },
  },
});
