import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { NextResponse } from "next/server";
import { requireApiKey } from "@/lib/api/auth";
import { createAdminClient } from "@/lib/supabase/server";
import { enforcePlanQuota } from "@/lib/billing/saas";
import { createCommunityMcpServer } from "@/lib/mcp/server";

export const dynamic = "force-dynamic";

async function handleMcpRequest(request: Request): Promise<Response> {
  const auth = await requireApiKey(request);
  if (!auth.ok) {
    return auth.response;
  }

  const admin = createAdminClient();
  const quota = await enforcePlanQuota(admin, auth.context.workspaceId, "mcp");
  if (!quota.allowed) {
    return NextResponse.json({ error: quota.error }, { status: 402 });
  }

  const server = createCommunityMcpServer(admin, auth.context);
  const transport = new WebStandardStreamableHTTPServerTransport({
    enableJsonResponse: true,
  });

  await server.connect(transport);
  try {
    return await transport.handleRequest(request);
  } finally {
    await server.close();
  }
}

export async function POST(request: Request) {
  return handleMcpRequest(request);
}

export async function GET(request: Request) {
  return handleMcpRequest(request);
}

export async function DELETE(request: Request) {
  return handleMcpRequest(request);
}
