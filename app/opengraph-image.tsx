import { ImageResponse } from "next/og";
import { BRAND } from "@/lib/brand";

export const runtime = "edge";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

export default function OpenGraphImage() {
  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
          padding: "64px",
          background: "linear-gradient(135deg, #0a0b0d 0%, #0052ff 100%)",
          color: "#ffffff",
          fontFamily: "sans-serif",
        }}
      >
        <div style={{ fontSize: 32, fontWeight: 700, opacity: 0.9 }}>
          {BRAND.name}
        </div>
        <div style={{ display: "flex", flexDirection: "column", gap: 18 }}>
          <div
            style={{
              fontSize: 64,
              fontWeight: 300,
              lineHeight: 1.1,
              letterSpacing: "-0.02em",
            }}
          >
            Discord e Telegram em um único painel.
          </div>
          <div style={{ fontSize: 28, opacity: 0.85 }}>
            Inbox em tempo real, moderação, tickets, fluxos de conversa e Montador IA.
          </div>
        </div>
        <div style={{ fontSize: 20, opacity: 0.75 }}>
          Bots oficiais • Aprovação humana MCP • Webhooks HMAC • LGPD
        </div>
      </div>
    ),
    size
  );
}
