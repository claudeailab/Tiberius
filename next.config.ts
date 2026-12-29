import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "standalone",
  serverExternalPackages: ["bcrypt", "mysql2", "@azure/msal-node", "ws", "@sonn-audio/node-airplay", "@matter/main", "@matter/node", "@matter/nodejs", "@matter/protocol", "@matter/general", "@matter/types", "mqtt"],
  // No page uses next/image, so sharp (37 MB, a native binary for the build machine's architecture only)
  // stays out of the standalone output; the arm64 image then carries no amd64-only binary
  images: { unoptimized: true },
  // rgba() instead of #rrggbbaa: a Shelly Wall Display's browser can't read the latter and leaves the line out, so that every
  // transparent button got the grey of a plain one (checked after each build: scripts/check-css.mjs)
  // The pages of the menu are fetched whole and hold nothing that changes (lib/pages.ts): kept for a day, not 5 minutes
  experimental: { staleTimes: { static: 86_400 }, lightningCssFeatures: { include: ["hex-alpha-colors"] } },
  // Read when the first infrared signal is made: the library, with its licence and its source (LGPL-2.1)
  // And what the AI of the chats reads about Tiberius itself (lib/voice/system.ts); one route is enough, they share a folder
  outputFileTracingIncludes: { "*": ["vendor/irremoteesp8266/**"], "/api/chat/assistant": ["src/lib/**/*.ts", "src/app/api/**/*.ts", "docs/src/content/docs/**/*.mdx"] },
  outputFileTracingExcludes: { "*": ["node_modules/sharp/**", "node_modules/@img/**"] },
  async headers() {
    return [
      {
        source: "/(.*)",
        headers: [
          { key: "X-Frame-Options", value: "DENY" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(self), geolocation=(self)" },
          { key: "Content-Security-Policy", value: `default-src 'self'; script-src 'self' 'unsafe-inline'${process.env.NODE_ENV === "development" ? " 'unsafe-eval'" : ""}; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; img-src 'self' data: blob: https://tile.openstreetmap.org https://*.scdn.co https://*.spotifycdn.com; media-src 'self' blob:; connect-src 'self' wss://api.elevenlabs.io wss://api.openai.com` },
        ],
      },
    ];
  },
};

export default nextConfig;
