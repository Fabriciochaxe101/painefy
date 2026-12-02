import { NextResponse } from "next/server";
import { z } from "zod";
import { authorizeDiscordPermissionsRequest } from "@/lib/discord/community-access";
import { runFullDiscordPermissionsDiagnosis } from "@/lib/discord/permissions-api";
import { extractRequestIp, recordAuditLog } from "@/lib/audit";
import type { HealthIssue } from "@/lib/types/database";

const paramsSchema = z.object({ id: z.string().uuid() });

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const raw = await context.params;
  const parsed = paramsSchema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json({ error: "Comunidade inválida." }, { status: 400 });
  }

  const auth = await authorizeDiscordPermissionsRequest(
    parsed.data.id,
    "moderator"
  );
  if (!auth.ok) return auth.response;

  const result = await runFullDiscordPermissionsDiagnosis(auth.admin, {
    communityId: auth.community.id,
    workspaceId: auth.community.workspace_id,
    guildId: auth.community.external_id,
    botToken: auth.botToken,
  });

  if (!result.ok) {
    return NextResponse.json(
      { error: result.error },
      { status: result.status }
    );
  }

  return NextResponse.json({
    community: {
      id: auth.community.id,
      name: auth.community.name,
      external_id: auth.community.external_id,
      discord_bot_mode: auth.community.discord_bot_mode ?? auth.botMode,
      bot_username: auth.community.bot_username ?? result.data.botUsername,
    },
    state: result.data,
  });
}

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const raw = await context.params;
  const parsed = paramsSchema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json({ error: "Comunidade inválida." }, { status: 400 });
  }

  const auth = await authorizeDiscordPermissionsRequest(parsed.data.id, "admin");
  if (!auth.ok) return auth.response;

  const result = await runFullDiscordPermissionsDiagnosis(auth.admin, {
    communityId: auth.community.id,
    workspaceId: auth.community.workspace_id,
    guildId: auth.community.external_id,
    botToken: auth.botToken,
  });

  if (!result.ok) {
    return NextResponse.json(
      { error: result.error },
      { status: result.status }
    );
  }

  const mappedIssues: HealthIssue[] = result.data.diagnostics
    .filter((d) => d.status === "issue" && (d.severity === "warning" || d.severity === "critical"))
    .map((d) => ({
      code: d.code,
      severity: d.severity === "critical" ? "critical" : "warning",
      message: `${d.title}: ${d.description}`,
      fixHint: d.recommendedFix,
    }));

  await auth.admin
    .from("communities")
    .update({
      health_issues: mappedIssues,
      last_health_check_at: new Date().toISOString(),
    })
    .eq("id", auth.community.id);

  await recordAuditLog(auth.admin, {
    workspaceId: auth.community.workspace_id,
    actorId: auth.userId,
    actorType: "user",
    action: "discord_permissions.diagnosed",
    targetType: "community",
    targetId: auth.community.id,
    metadata: { issue_count: mappedIssues.length },
    ip: extractRequestIp(request),
  });

  return NextResponse.json({ state: result.data });
}
