import { defineConfig } from "vitepress";

const GITHUB_URL = "https://github.com/hstarorg/Inkstone";
const RELEASES_URL = "https://github.com/hstarorg/Inkstone/releases/latest";

function normalizeBase(raw?: string): string {
  const trimmed = (raw ?? "").trim();
  if (!trimmed || trimmed === "/") return "/";
  const withLeading = trimmed.startsWith("/") ? trimmed : `/${trimmed}`;
  return withLeading.endsWith("/") ? withLeading : `${withLeading}/`;
}

const BASE = normalizeBase(process.env.VITEPRESS_BASE);

export default defineConfig({
  base: BASE,
  title: "Inkstone",
  description:
    "Minimalist local-first desktop Markdown knowledge base for the AI era.",
  cleanUrls: true,
  head: [
    ["link", { rel: "icon", type: "image/svg+xml", href: `${BASE}logo.svg` }],
  ],

  themeConfig: {
    logo: "/logo.svg",
    socialLinks: [{ icon: "github", link: GITHUB_URL }],
    search: {
      provider: "local",
    },
  },

  locales: {
    root: {
      label: "English",
      lang: "en-US",
      title: "Inkstone",
      description:
        "Minimalist local-first desktop Markdown knowledge base for the AI era.",
      themeConfig: {
        nav: [
          { text: "Home", link: "/" },
          { text: "Editor Craft", link: "/guide/why-inkstone" },
          { text: "Guide", link: "/guide/getting-started" },
          { text: "Download", link: "/download" },
          { text: "Releases", link: RELEASES_URL },
        ],
        sidebar: {
          "/guide/": [
            {
              text: "Overview",
              items: [
                {
                  text: "Why Inkstone & Editor Craft",
                  link: "/guide/why-inkstone",
                },
                { text: "Getting Started", link: "/guide/getting-started" },
                { text: "Download & Install", link: "/download" },
              ],
            },
          ],
        },
        footer: {
          message: "Released under the MIT License.",
          copyright: "Copyright © Inkstone Contributors",
        },
      },
    },

    zh: {
      label: "简体中文",
      lang: "zh-CN",
      link: "/zh/",
      title: "砚台 · Inkstone",
      description:
        "面向 AI 时代的极简本地优先桌面 Markdown 知识库，纯目录与 .md 为唯一基础。",
      themeConfig: {
        nav: [
          { text: "首页", link: "/zh/" },
          { text: "核心工艺", link: "/zh/guide/why-inkstone" },
          { text: "快速开始", link: "/zh/guide/getting-started" },
          { text: "下载安装", link: "/zh/download" },
          { text: "版本发布", link: RELEASES_URL },
        ],
        sidebar: {
          "/zh/guide/": [
            {
              text: "产品与指南",
              items: [
                {
                  text: "为什么选择砚台 · 编辑器工艺",
                  link: "/zh/guide/why-inkstone",
                },
                { text: "快速开始", link: "/zh/guide/getting-started" },
                { text: "下载与安装", link: "/zh/download" },
              ],
            },
          ],
        },
        outline: {
          label: "页面导航",
        },
        docFooter: {
          prev: "上一页",
          next: "下一页",
        },
        darkModeSwitchLabel: "主题外观",
        sidebarMenuLabel: "菜单",
        returnToTopLabel: "返回顶部",
        footer: {
          message: "基于 MIT 开源协议发布。",
          copyright: "Copyright © Inkstone Contributors",
        },
      },
    },
  },
});
