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
  title: "砚台 · Inkstone",
  description:
    "面向 AI 时代的极简本地优先桌面 Markdown 知识库，纯目录与 .md 为唯一基础。",
  cleanUrls: true,
  head: [
    ["link", { rel: "icon", type: "image/svg+xml", href: `${BASE}logo.svg` }],
  ],

  themeConfig: {
    logo: "/logo.svg",
    socialLinks: [{ icon: "github", link: GITHUB_URL }],
    search: {
      provider: "local",
      options: {
        locales: {
          root: {
            translations: {
              button: {
                buttonText: "搜索文档",
                buttonAriaLabel: "搜索文档",
              },
              modal: {
                noResultsText: "无法找到相关结果",
                resetButtonTitle: "清除查询条件",
                footer: {
                  selectText: "选择",
                  navigateText: "切换",
                  closeText: "关闭",
                },
              },
            },
          },
        },
      },
    },
  },

  locales: {
    root: {
      label: "简体中文",
      lang: "zh-CN",
      title: "砚台 · Inkstone",
      description:
        "面向 AI 时代的极简本地优先桌面 Markdown 知识库，纯目录与 .md 为唯一基础。",
      themeConfig: {
        nav: [
          { text: "首页", link: "/" },
          { text: "核心工艺", link: "/guide/why-inkstone" },
          { text: "快速开始", link: "/guide/getting-started" },
          { text: "下载安装", link: "/download" },
          { text: "版本发布", link: RELEASES_URL },
        ],
        sidebar: {
          "/guide/": [
            {
              text: "产品与指南",
              items: [
                {
                  text: "为什么选择砚台 · 编辑器工艺",
                  link: "/guide/why-inkstone",
                },
                { text: "快速开始", link: "/guide/getting-started" },
                { text: "下载与安装", link: "/download" },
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
          message:
            "基于 MITNC-1.1 协议发布（Source-Available / Anti-Capture）。",
          copyright: "Copyright © 2026 hstarorg",
        },
      },
    },

    en: {
      label: "English",
      lang: "en-US",
      link: "/en/",
      title: "Inkstone",
      description:
        "Minimalist local-first desktop Markdown knowledge base for the AI era.",
      themeConfig: {
        nav: [
          { text: "Home", link: "/en/" },
          { text: "Editor Craft", link: "/en/guide/why-inkstone" },
          { text: "Guide", link: "/en/guide/getting-started" },
          { text: "Download", link: "/en/download" },
          { text: "Releases", link: RELEASES_URL },
        ],
        sidebar: {
          "/en/guide/": [
            {
              text: "Overview",
              items: [
                {
                  text: "Why Inkstone & Editor Craft",
                  link: "/en/guide/why-inkstone",
                },
                { text: "Getting Started", link: "/en/guide/getting-started" },
                { text: "Download & Install", link: "/en/download" },
              ],
            },
          ],
        },
        footer: {
          message:
            "Released under the MITNC-1.1 License (Source-Available / Anti-Capture).",
          copyright: "Copyright © 2026 hstarorg",
        },
      },
    },
  },
});
