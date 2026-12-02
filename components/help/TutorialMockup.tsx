"use client";

import { lazy, Suspense } from "react";
import type {
  DemoAction,
  InteractiveRequirement,
  MockupKind,
} from "@/lib/tutorials/types";

const DiscordDevPortalMockup = lazy(() =>
  import("@/components/help/mockups/DiscordDevPortalMockup").then((m) => ({
    default: m.DiscordDevPortalMockup,
  }))
);
const DiscordServerSettingsMockup = lazy(() =>
  import("@/components/help/mockups/DiscordServerSettingsMockup").then((m) => ({
    default: m.DiscordServerSettingsMockup,
  }))
);
const TelegramBotFatherMockup = lazy(() =>
  import("@/components/help/mockups/TelegramBotFatherMockup").then((m) => ({
    default: m.TelegramBotFatherMockup,
  }))
);
const PainefySurfaceMockup = lazy(() =>
  import("@/components/help/mockups/PainefySurfaceMockup").then((m) => ({
    default: m.PainefySurfaceMockup,
  }))
);

export interface TutorialMockupProps {
  kind: MockupKind;
  screen: string;
  fields: Record<string, string | boolean>;
  activeAction: DemoAction | null;
  typedValues: Record<string, string>;
  onInteract: (
    targetId: string,
    action: InteractiveRequirement["action"],
    value?: string
  ) => void;
}

export function TutorialMockup({
  kind,
  screen,
  fields,
  activeAction,
  typedValues,
  onInteract,
}: TutorialMockupProps) {
  const props = { screen, fields, activeAction, typedValues, onInteract };

  return (
    <Suspense
      fallback={
        <div className="flex h-[320px] items-center justify-center bg-surface text-xs text-text-secondary">
          Carregando simulação interativa...
        </div>
      }
    >
      {kind === "discord_dev_portal" ? (
        <DiscordDevPortalMockup {...props} />
      ) : kind === "discord_server_settings" ? (
        <DiscordServerSettingsMockup {...props} />
      ) : kind === "telegram_botfather" ? (
        <TelegramBotFatherMockup {...props} />
      ) : (
        <PainefySurfaceMockup {...props} />
      )}
    </Suspense>
  );
}
