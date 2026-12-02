import { NextResponse } from "next/server";
import { requireApiKey } from "@/lib/api/auth";
import {
  BLUEPRINT_PRESETS,
  PRESET_DEFINITIONS,
} from "@/lib/server-builder/presets";
import {
  BLUEPRINT_LIMITS,
  getBlueprintV1JsonSchema,
} from "@/lib/server-builder/schema";

export async function GET(request: Request) {
  const auth = await requireApiKey(request, ["messages:read"]);
  if (!auth.ok) return auth.response;

  return NextResponse.json({
    version: "1",
    limits: BLUEPRINT_LIMITS,
    presets: BLUEPRINT_PRESETS.map((id) => ({
      id,
      label: PRESET_DEFINITIONS[id].label,
      description: PRESET_DEFINITIONS[id].description,
      requires_team_confirmation: PRESET_DEFINITIONS[id].isTeam,
    })),
    schema: getBlueprintV1JsonSchema(),
  });
}
