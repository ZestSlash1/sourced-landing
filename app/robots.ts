import type { MetadataRoute } from "next";
import { SITE_URL } from "@/lib/seo";

const PUBLIC_ALLOW_PATHS = [
  "/",
  "/feed",
  "/feed/*",
  "/build-with/*",
  "/methodology",
  "/rejected",
  "/category",
  "/category/*",
  "/platform/*",
  "/stack/*",
  "/tools/*",
  "/signals",
];

const PRIVATE_DISALLOW_PATHS = ["/admin/", "/admin/*", "/api/", "/api/*", "/account/*"];

export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      {
        userAgent: "*",
        allow: PUBLIC_ALLOW_PATHS,
        disallow: PRIVATE_DISALLOW_PATHS,
      },
      {
        userAgent: [
          "Googlebot",
          "Bingbot",
          "OAI-SearchBot",
          "ChatGPT-User",
          "PerplexityBot",
          "Claude-SearchBot",
          "Claude-User",
        ],
        allow: PUBLIC_ALLOW_PATHS,
        disallow: PRIVATE_DISALLOW_PATHS,
      },
      {
        userAgent: [
          "GPTBot",
          "ClaudeBot",
          "Claude-Web",
          "Bytespider",
          "CCBot",
          "Diffbot",
          "FacebookBot",
          "Amazonbot",
        ],
        disallow: ["/"],
      },
    ],
    sitemap: `${SITE_URL}/sitemap.xml`,
  };
}
