import { NextResponse } from "next/server";
import { z } from "zod";
import { authorizeTelegramPermissionsRequest } from "@/lib/telegram/community-access";
import { runFullTelegramPermissionsDiagnosis } from "@/lib/telegram/permissions-api";
import { formatPlatformError } from "@/lib/security/errors";

const paramsSchema = z.object({ id: z.string().uuid() });

async function handleDiagnose(request: Request, id: string) {
  const parsed = paramsSchema.safeParse({ id });
  if (!parsed.success) {
    return NextResponse.json({ error: "Comunidade inválida." }, { status: 400 });
  }

  const auth = await authorizeTelegramPermissionsRequest(parsed.data.id, "moderator");
  if (!auth.ok) return auth.response;

  const preferredChatId = new URL(request.url).searchParams.get("chatId");

  try {
    const state = await runFullTelegramPermissionsDiagnosis(auth.admin, {
      communityId: auth.community.id,
      communityExternalId: auth.community.external_id,
      bot: auth.bot,
      preferredChatId,
    });
    return NextResponse.json({ state });
  } catch (err) {
    return NextResponse.json(
      { error: formatPlatformError("telegram", err) },
      { status: 502 }
    );
  }
}

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  return handleDiagnose(request, id);
}

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  return handleDiagnose(request, id);
}
