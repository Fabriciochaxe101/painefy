import Link from "next/link";
import { redirect } from "next/navigation";
import { ArrowRight, Inbox, MessageSquare, Terminal, Users } from "lucide-react";
import { createAdminClient } from "@/lib/supabase/server";
import { getActiveWorkspaceContext } from "@/lib/workspaces/server";
import { createClient } from "@/lib/supabase/server";
import { ROUTES } from "@/lib/routes";
import { Card } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { Badge, PlatformBadge } from "@/components/ui/Badge";
import { EmptyState } from "@/components/ui/EmptyState";
import { SummaryWidget } from "@/components/dashboard/SummaryWidget";
import type { Community } from "@/lib/types/database";

export const dynamic = "force-dynamic";

export default async function DashboardHomePage() {
  const ctx = await getActiveWorkspaceContext();
  if (!ctx) {
    redirect(ROUTES.onboarding);
  }

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  const meta = user?.user_metadata as
    | { full_name?: string; name?: string }
    | undefined;
  const firstName =
    (meta?.full_name || meta?.name || ctx.userEmail?.split("@")[0] || "Criador")
      .split(" ")[0];

  const admin = createAdminClient();
  const { data: communities } = await admin
    .from("communities")
    .select("*")
    .eq("workspace_id", ctx.workspace.id)
    .order("created_at", { ascending: true });

  const commList = (communities ?? []) as Community[];
  const communityIds = commList.map((c) => c.id);

  // Métricas reais do workspace
  const startOfToday = new Date();
  startOfToday.setHours(0, 0, 0, 0);

  let messagesToday = 0;
  let commandsUsed = 0;

  if (communityIds.length > 0) {
    const [{ count: msgCount }, { data: cmdRows }] = await Promise.all([
      admin
        .from("messages")
        .select("id", { count: "exact", head: true })
        .in("community_id", communityIds)
        .gte("created_at", startOfToday.toISOString()),
      admin
        .from("commands")
        .select("uses_count")
        .in("community_id", communityIds),
    ]);

    messagesToday = msgCount ?? 0;
    commandsUsed = (cmdRows ?? []).reduce(
      (sum, row) => sum + (row.uses_count ?? 0),
      0
    );
  }

  const { count: activeMembersCount } = await admin
    .from("people")
    .select("id", { count: "exact", head: true })
    .eq("workspace_id", ctx.workspace.id);

  const metrics = [
    {
      label: "Mensagens hoje",
      value: messagesToday.toLocaleString("pt-BR"),
      icon: MessageSquare,
      href: ROUTES.inbox,
    },
    {
      label: "Membros ativos",
      value: (activeMembersCount ?? 0).toLocaleString("pt-BR"),
      icon: Users,
      href: ROUTES.membros,
    },
    {
      label: "Comandos usados",
      value: commandsUsed.toLocaleString("pt-BR"),
      icon: Terminal,
      href: ROUTES.comandos,
    },
  ];

  return (
    <div className="flex flex-col gap-8">
      {/* Boas-vindas */}
      <section className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="heading-hero text-text-primary">Olá, {firstName}</h1>
          <p className="mt-2 text-base text-text-secondary">
            Resumo em tempo real do workspace{" "}
            <span className="font-medium text-text-primary">
              {ctx.workspace.name}
            </span>
            .
          </p>
        </div>

        <Link href={ROUTES.inbox}>
          <Button
            variant="primary"
            rightIcon={<ArrowRight className="h-4 w-4" />}
          >
            Abrir Inbox
          </Button>
        </Link>
      </section>

      {/* Três cards de métricas com número grande e leve */}
      <section className="grid gap-5 md:grid-cols-3">
        {metrics.map((metric) => {
          const Icon = metric.icon;
          return (
            <Link key={metric.label} href={metric.href}>
              <Card padding="lg" interactive className="h-full">
                <div className="flex items-center justify-between">
                  <span className="text-sm font-medium text-text-secondary">
                    {metric.label}
                  </span>
                  <div className="flex h-10 w-10 items-center justify-center rounded-full bg-secondary text-text-primary">
                    <Icon className="h-4 w-4" />
                  </div>
                </div>
                <p className="mt-6 font-display text-[44px] font-normal leading-none tracking-[-0.03em] text-text-primary sm:text-[52px]">
                  {metric.value}
                </p>
              </Card>
            </Link>
          );
        })}
      </section>

      {/* Resumo diário/semanal com IA */}
      <SummaryWidget />

      {/* Card preto rounded-[32px] de destaque com CTA pílula branca */}
      <Card
        featured
        padding="lg"
        className="border-transparent bg-cta-dark text-text-on-dark"
      >
        <div className="flex flex-col justify-between gap-6 md:flex-row md:items-center">
          <div className="max-w-xl space-y-2.5">
            <h2 className="heading-section text-text-on-dark">
              Expanda sua central de atendimento
            </h2>
            <p className="text-base text-text-on-dark-muted">
              Conecte outro servidor do Discord ou grupo do Telegram para
              responder todos os seus membros em uma única fila.
            </p>
          </div>

          <Link href={ROUTES.comunidades} className="shrink-0">
            <Button
              variant="white"
              rightIcon={<ArrowRight className="h-4 w-4" />}
            >
              Conectar nova comunidade
            </Button>
          </Link>
        </div>
      </Card>

      {/* Comunidades conectadas */}
      <section className="space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="heading-section text-text-primary">
            Comunidades conectadas
          </h2>
          <Link
            href={ROUTES.comunidades}
            className="text-sm font-medium text-accent hover:underline"
          >
            Gerenciar conexões →
          </Link>
        </div>

        {commList.length === 0 ? (
          <EmptyState
            icon={<Inbox className="h-6 w-6" />}
            title="Nenhuma comunidade conectada"
            description="Conecte seu servidor do Discord ou bot do Telegram para começar a acompanhar mensagens aqui."
            action={
              <Link href={ROUTES.comunidades}>
                <Button variant="primary">Conectar comunidade</Button>
              </Link>
            }
          />
        ) : (
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {commList.map((comm) => (
              <Card key={comm.id} padding="md">
                <div className="flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="truncate text-base font-medium text-text-primary">
                      {comm.name}
                    </p>
                    <div className="mt-2 flex items-center gap-2">
                      <PlatformBadge platform={comm.platform} />
                      <Badge
                        variant={
                          comm.bot_status === "online"
                            ? "success"
                            : comm.bot_status === "error"
                              ? "error"
                              : "neutral"
                        }
                      >
                        {comm.bot_status === "online"
                          ? "Online"
                          : comm.bot_status === "error"
                            ? "Erro"
                            : "Offline"}
                      </Badge>
                    </div>
                  </div>
                </div>
              </Card>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
