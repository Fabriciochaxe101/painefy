"use client";

import { useMemo, useState } from "react";
import {
  Clock,
  Flag,
  GitBranch,
  Globe,
  HelpCircle,
  Maximize2,
  MessageSquare,
  Play,
  QrCode,
  Zap,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { cn } from "@/lib/utils";
import type { FlowDefinition, FlowStep } from "@/lib/flows/shared";

interface CanvasEdge {
  id: string;
  from: string;
  to: string;
  label?: string;
  kind: "default" | "true" | "false" | "error" | "timeout";
}

interface PositionedNode {
  id: string;
  kind: "trigger" | FlowStep["tipo"];
  step?: FlowStep;
  order?: number;
  x: number;
  y: number;
  unreachable?: boolean;
}

const NODE_W = 240;
const NODE_H = 104;
const COL_GAP = 92;
const ROW_GAP = 42;
const PAD_X = 36;
const PAD_Y = 36;

const STEP_STYLE: Record<
  "trigger" | FlowStep["tipo"],
  { label: string; border: string; badgeBg: string; icon: typeof MessageSquare }
> = {
  trigger: {
    label: "Gatilho inicial",
    border: "border-accent/60",
    badgeBg: "bg-accent text-text-on-dark",
    icon: Play,
  },
  mensagem: {
    label: "Mensagem",
    border: "border-border-strong",
    badgeBg: "bg-secondary text-text-primary",
    icon: MessageSquare,
  },
  perguntar: {
    label: "Perguntar",
    border: "border-accent/50",
    badgeBg: "bg-accent-soft text-accent-soft-text",
    icon: HelpCircle,
  },
  condicao: {
    label: "Condição",
    border: "border-warning/60",
    badgeBg: "bg-warning-soft text-warning",
    icon: GitBranch,
  },
  requisicao_http: {
    label: "Requisição HTTP",
    border: "border-accent/50",
    badgeBg: "bg-accent-soft text-accent-soft-text",
    icon: Globe,
  },
  mostrar_cobranca_externa: {
    label: "Cobrança externa",
    border: "border-success/60",
    badgeBg: "bg-success-soft text-success",
    icon: QrCode,
  },
  aguardar_evento: {
    label: "Aguardar evento",
    border: "border-warning/60",
    badgeBg: "bg-warning-soft text-warning",
    icon: Clock,
  },
  acoes: {
    label: "Executar ações",
    border: "border-accent/50",
    badgeBg: "bg-accent-soft text-accent-soft-text",
    icon: Zap,
  },
  fim: {
    label: "Fim",
    border: "border-success/50",
    badgeBg: "bg-success-soft text-success",
    icon: Flag,
  },
};

const EDGE_COLORS: Record<CanvasEdge["kind"], string> = {
  default: "#6b9bff",
  true: "#16c784",
  false: "#f59e0b",
  error: "#f04452",
  timeout: "#d97706",
};

function stepSummaryText(step: FlowStep): string {
  switch (step.tipo) {
    case "mensagem":
      return step.texto || "Mensagem sem texto";
    case "perguntar":
      return `{{${step.chave}}} · ${step.rotulo}`;
    case "condicao":
      return `Se {{${step.var}}} ${step.operador} ${String(step.valor ?? "")}`;
    case "requisicao_http":
      return `POST ${step.url}`;
    case "mostrar_cobranca_externa":
      return `${step.titulo ?? "Cobrança externa"} ({{${step.pix_code_var ?? "pix_code"}}})`;
    case "aguardar_evento":
      return `Evento "${step.evento ?? "payment_confirmed"}" (${step.timeout_minutos ?? 15}m)`;
    case "acoes":
      return step.acoes.map((a) => a.type).join(", ");
    case "fim":
      return step.texto || "Encerra sessão e limpa dados";
  }
}

function buildGraph(
  gatilho: FlowDefinition["gatilho"] | undefined,
  passos: FlowStep[]
): {
  nodes: PositionedNode[];
  edges: CanvasEdge[];
  width: number;
  height: number;
} {
  const stepMap = new Map(passos.map((s) => [s.id, s]));
  const nextSequential = (idx: number) =>
    idx + 1 < passos.length ? passos[idx + 1].id : undefined;

  const edges: CanvasEdge[] = [];
  if (passos.length > 0) {
    edges.push({
      id: `e-trigger-${passos[0].id}`,
      from: "__trigger__",
      to: passos[0].id,
      label:
        gatilho?.tipo === "comando"
          ? `/${gatilho.comando || "comando"}`
          : gatilho?.tipo === "palavra_chave"
            ? gatilho.palavra_chave || "palavra-chave"
            : gatilho?.label_botao || "Iniciar",
      kind: "default",
    });
  }

  passos.forEach((step, idx) => {
    const fallback = nextSequential(idx);
    if (step.tipo === "mensagem") {
      if (step.botoes && step.botoes.length > 0) {
        step.botoes.forEach((btn, bIdx) => {
          const target = btn.next_passo || fallback;
          if (target && stepMap.has(target)) {
            edges.push({
              id: `e-${step.id}-b${bIdx}-${target}`,
              from: step.id,
              to: target,
              label: btn.label,
              kind: "default",
            });
          }
        });
      } else {
        const target = step.next_passo || fallback;
        if (target && stepMap.has(target)) {
          edges.push({
            id: `e-${step.id}-${target}`,
            from: step.id,
            to: target,
            kind: "default",
          });
        }
      }
    } else if (step.tipo === "condicao") {
      if (step.then_passo && stepMap.has(step.then_passo)) {
        edges.push({
          id: `e-${step.id}-then-${step.then_passo}`,
          from: step.id,
          to: step.then_passo,
          label: "Verdadeiro",
          kind: "true",
        });
      }
      if (step.else_passo && stepMap.has(step.else_passo)) {
        edges.push({
          id: `e-${step.id}-else-${step.else_passo}`,
          from: step.id,
          to: step.else_passo,
          label: "Falso",
          kind: "false",
        });
      }
    } else if (step.tipo === "requisicao_http") {
      const okTarget = step.next_passo || fallback;
      if (okTarget && stepMap.has(okTarget)) {
        edges.push({
          id: `e-${step.id}-ok-${okTarget}`,
          from: step.id,
          to: okTarget,
          label: "Sucesso",
          kind: "true",
        });
      }
      if (step.erro_passo && stepMap.has(step.erro_passo)) {
        edges.push({
          id: `e-${step.id}-err-${step.erro_passo}`,
          from: step.id,
          to: step.erro_passo,
          label: "Erro HTTP",
          kind: "error",
        });
      }
    } else if (step.tipo === "mostrar_cobranca_externa") {
      const okTarget = step.next_passo || fallback;
      if (okTarget && stepMap.has(okTarget)) {
        edges.push({
          id: `e-${step.id}-next-${okTarget}`,
          from: step.id,
          to: okTarget,
          kind: "default",
        });
      }
      if (
        step.ja_paguei_passo &&
        step.ja_paguei_passo !== okTarget &&
        stepMap.has(step.ja_paguei_passo)
      ) {
        edges.push({
          id: `e-${step.id}-paid-${step.ja_paguei_passo}`,
          from: step.id,
          to: step.ja_paguei_passo,
          label: "Já paguei",
          kind: "true",
        });
      }
    } else if (step.tipo === "aguardar_evento") {
      const okTarget = step.next_passo || fallback;
      if (okTarget && stepMap.has(okTarget)) {
        edges.push({
          id: `e-${step.id}-ev-${okTarget}`,
          from: step.id,
          to: okTarget,
          label: "Confirmado",
          kind: "true",
        });
      }
      if (step.timeout_passo && stepMap.has(step.timeout_passo)) {
        edges.push({
          id: `e-${step.id}-to-${step.timeout_passo}`,
          from: step.id,
          to: step.timeout_passo,
          label: "Expirou",
          kind: "timeout",
        });
      }
    } else if (step.tipo !== "fim") {
      const target = step.next_passo || fallback;
      if (target && stepMap.has(target)) {
        edges.push({
          id: `e-${step.id}-${target}`,
          from: step.id,
          to: target,
          kind: "default",
        });
      }
    }
  });

  // BFS para atribuir coluna (profundidade) a partir do gatilho
  const adj = new Map<string, string[]>();
  for (const e of edges) {
    const list = adj.get(e.from) ?? [];
    list.push(e.to);
    adj.set(e.from, list);
  }

  const colById = new Map<string, number>();
  colById.set("__trigger__", 0);
  const queue: string[] = ["__trigger__"];
  let guard = 0;

  while (queue.length > 0 && guard < 400) {
    guard += 1;
    const curr = queue.shift()!;
    const currCol = colById.get(curr) ?? 0;
    for (const next of adj.get(curr) ?? []) {
      const existing = colById.get(next);
      if (existing === undefined) {
        colById.set(next, currCol + 1);
        queue.push(next);
      }
    }
  }

  // Agrupar nós alcançáveis por coluna
  const colBuckets = new Map<number, string[]>();
  colBuckets.set(0, ["__trigger__"]);
  const unreachable: FlowStep[] = [];

  for (const s of passos) {
    const c = colById.get(s.id);
    if (c === undefined) {
      unreachable.push(s);
    } else {
      const list = colBuckets.get(c) ?? [];
      list.push(s.id);
      colBuckets.set(c, list);
    }
  }

  const maxCol = Math.max(...Array.from(colBuckets.keys()), 0);
  const maxRowsInCols = Math.max(
    ...Array.from(colBuckets.values()).map((b) => b.length),
    1
  );

  const nodes: PositionedNode[] = [];

  for (const [col, ids] of colBuckets.entries()) {
    const totalColHeight =
      ids.length * NODE_H + Math.max(0, ids.length - 1) * ROW_GAP;
    const maxCanvasH =
      maxRowsInCols * NODE_H + Math.max(0, maxRowsInCols - 1) * ROW_GAP;
    const offsetY = Math.max(0, Math.round((maxCanvasH - totalColHeight) / 2));

    ids.forEach((id, rowIdx) => {
      const x = PAD_X + col * (NODE_W + COL_GAP);
      const y = PAD_Y + offsetY + rowIdx * (NODE_H + ROW_GAP);
      if (id === "__trigger__") {
        nodes.push({ id, kind: "trigger", x, y });
      } else {
        const step = stepMap.get(id)!;
        const order = passos.findIndex((p) => p.id === id) + 1;
        nodes.push({ id, kind: step.tipo, step, order, x, y });
      }
    });
  }

  // Passos órfãos em uma linha inferior separada
  let extraRows = 0;
  if (unreachable.length > 0) {
    extraRows = 1;
    const baseY =
      PAD_Y +
      maxRowsInCols * (NODE_H + ROW_GAP) +
      24;
    unreachable.forEach((step, idx) => {
      const order = passos.findIndex((p) => p.id === step.id) + 1;
      nodes.push({
        id: step.id,
        kind: step.tipo,
        step,
        order,
        x: PAD_X + idx * (NODE_W + COL_GAP),
        y: baseY,
        unreachable: true,
      });
    });
  }

  const totalCols = Math.max(maxCol + 1, unreachable.length);
  const width = Math.max(760, PAD_X * 2 + totalCols * NODE_W + Math.max(0, totalCols - 1) * COL_GAP);
  const height = Math.max(
    360,
    PAD_Y * 2 +
      (maxRowsInCols + extraRows) * NODE_H +
      Math.max(0, maxRowsInCols + extraRows - 1) * ROW_GAP +
      (extraRows > 0 ? 32 : 0)
  );

  return { nodes, edges, width, height };
}

export function FlowCanvasView({
  flowName,
  gatilho,
  passos,
  onEditInBuilder,
}: {
  flowName: string;
  gatilho: FlowDefinition["gatilho"] | undefined;
  passos: FlowStep[];
  onEditInBuilder?: () => void;
}) {
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [dragging, setDragging] = useState<{
    startX: number;
    startY: number;
    origX: number;
    origY: number;
  } | null>(null);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(
    passos[0]?.id ?? "__trigger__"
  );

  const graph = useMemo(() => buildGraph(gatilho, passos), [gatilho, passos]);
  const nodeById = useMemo(
    () => new Map(graph.nodes.map((n) => [n.id, n])),
    [graph.nodes]
  );

  const selectedNode =
    (selectedNodeId && nodeById.get(selectedNodeId)) || graph.nodes[0] || null;

  const incomingEdges = useMemo(
    () =>
      selectedNode
        ? graph.edges.filter((e) => e.to === selectedNode.id)
        : [],
    [graph.edges, selectedNode]
  );

  const outgoingEdges = useMemo(
    () =>
      selectedNode
        ? graph.edges.filter((e) => e.from === selectedNode.id)
        : [],
    [graph.edges, selectedNode]
  );

  return (
    <div className="space-y-4">
      {/* Barra de controles do Canvas */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-card border border-border-default bg-primary px-4 py-3">
        <div className="flex flex-wrap items-center gap-2 text-xs text-text-secondary">
          <span className="font-semibold text-text-primary">
            Mapa visual ({passos.length} passos · {graph.edges.length} conexões)
          </span>
          <span className="hidden sm:inline">·</span>
          <span className="hidden sm:inline">
            Arraste o fundo para mover ou clique em um bloco para inspecionar.
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            size="sm"
            variant="secondary"
            leftIcon={<ZoomOut className="h-3.5 w-3.5" />}
            onClick={() => setZoom((z) => Math.max(0.55, Number((z - 0.15).toFixed(2))))}
          >
            Zoom -
          </Button>
          <span className="min-w-[48px] text-center text-xs font-medium text-text-primary">
            {Math.round(zoom * 100)}%
          </span>
          <Button
            type="button"
            size="sm"
            variant="secondary"
            leftIcon={<ZoomIn className="h-3.5 w-3.5" />}
            onClick={() => setZoom((z) => Math.min(1.5, Number((z + 0.15).toFixed(2))))}
          >
            Zoom +
          </Button>
          <Button
            type="button"
            size="sm"
            variant="secondary"
            leftIcon={<Maximize2 className="h-3.5 w-3.5" />}
            onClick={() => {
              setZoom(1);
              setPan({ x: 0, y: 0 });
            }}
          >
            Centralizar
          </Button>
        </div>
      </div>

      {/* Área do Canvas interativo */}
      <div
        className="relative h-[480px] w-full cursor-grab overflow-hidden rounded-card border border-border-default bg-surface select-none active:cursor-grabbing"
        style={{
          backgroundImage:
            "radial-gradient(circle, var(--border-strong) 1px, transparent 1px)",
          backgroundSize: "20px 20px",
        }}
        onMouseDown={(e) => {
          if ((e.target as HTMLElement).closest("[data-flow-node]")) return;
          setDragging({
            startX: e.clientX,
            startY: e.clientY,
            origX: pan.x,
            origY: pan.y,
          });
        }}
        onMouseMove={(e) => {
          if (!dragging) return;
          setPan({
            x: dragging.origX + (e.clientX - dragging.startX),
            y: dragging.origY + (e.clientY - dragging.startY),
          });
        }}
        onMouseUp={() => setDragging(null)}
        onMouseLeave={() => setDragging(null)}
      >
        <div
          className="origin-top-left transition-transform duration-75"
          style={{
            width: graph.width,
            height: graph.height,
            transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
          }}
        >
          {/* Conexões SVG */}
          <svg
            width={graph.width}
            height={graph.height}
            className="pointer-events-none absolute inset-0"
          >
            <defs>
              {(Object.keys(EDGE_COLORS) as Array<CanvasEdge["kind"]>).map((k) => (
                <marker
                  key={k}
                  id={`arrow-${k}`}
                  markerWidth="8"
                  markerHeight="8"
                  refX="7"
                  refY="4"
                  orient="auto"
                >
                  <path d="M0,0 L8,4 L0,8 Z" fill={EDGE_COLORS[k]} />
                </marker>
              ))}
            </defs>

            {graph.edges.map((edge) => {
              const fromNode = nodeById.get(edge.from);
              const toNode = nodeById.get(edge.to);
              if (!fromNode || !toNode) return null;

              const isBackEdge = toNode.x <= fromNode.x;
              const startX = fromNode.x + NODE_W;
              const startY = fromNode.y + NODE_H / 2;
              const endX = toNode.x;
              const endY = toNode.y + NODE_H / 2;

              const pathD = isBackEdge
                ? `M ${startX} ${startY} C ${startX + 70} ${startY - 90}, ${endX - 70} ${endY - 90}, ${endX} ${endY}`
                : `M ${startX} ${startY} C ${startX + COL_GAP * 0.55} ${startY}, ${endX - COL_GAP * 0.55} ${endY}, ${endX} ${endY}`;

              const isHighlighted =
                selectedNode?.id === edge.from || selectedNode?.id === edge.to;

              return (
                <path
                  key={edge.id}
                  d={pathD}
                  fill="none"
                  stroke={EDGE_COLORS[edge.kind]}
                  strokeWidth={isHighlighted ? 2.5 : 1.75}
                  strokeOpacity={isHighlighted ? 0.95 : 0.65}
                  markerEnd={`url(#arrow-${edge.kind})`}
                />
              );
            })}
          </svg>

          {/* Rótulos HTML das arestas */}
          {graph.edges.map((edge) => {
            if (!edge.label) return null;
            const fromNode = nodeById.get(edge.from);
            const toNode = nodeById.get(edge.to);
            if (!fromNode || !toNode) return null;
            const midX = Math.round((fromNode.x + NODE_W + toNode.x) / 2);
            const midY = Math.round(
              (fromNode.y + toNode.y + NODE_H) / 2 - (toNode.x <= fromNode.x ? 45 : 0)
            );
            return (
              <div
                key={`lbl-${edge.id}`}
                className="pointer-events-none absolute -translate-x-1/2 -translate-y-1/2 rounded-full border border-border-default bg-primary/95 px-2 py-0.5 text-[10px] font-medium text-text-primary shadow-xs"
                style={{ left: midX, top: midY }}
              >
                {edge.label}
              </div>
            );
          })}

          {/* Cartões dos nós */}
          {graph.nodes.map((node) => {
            const meta = STEP_STYLE[node.kind];
            const Icon = meta.icon;
            const isSelected = selectedNode?.id === node.id;

            return (
              <button
                key={node.id}
                type="button"
                data-flow-node="true"
                onClick={() => setSelectedNodeId(node.id)}
                style={{
                  left: node.x,
                  top: node.y,
                  width: NODE_W,
                  height: NODE_H,
                }}
                className={cn(
                  "absolute flex flex-col justify-between rounded-2xl border bg-primary p-3 text-left shadow-sm transition",
                  meta.border,
                  node.unreachable && "border-dashed border-warning",
                  isSelected && "ring-2 ring-accent ring-offset-2 ring-offset-surface"
                )}
              >
                <div className="flex items-center justify-between gap-2">
                  <span
                    className={cn(
                      "inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold",
                      meta.badgeBg
                    )}
                  >
                    <Icon className="h-3 w-3" />
                    {node.order ? `${node.order}. ` : ""}
                    {meta.label}
                  </span>

                  {node.unreachable ? (
                    <Badge variant="warning" className="px-1.5 py-0 text-[9px]">
                      Isolado
                    </Badge>
                  ) : node.step ? (
                    <code className="max-w-[80px] truncate text-[10px] text-text-secondary">
                      {node.step.id}
                    </code>
                  ) : null}
                </div>

                <p className="line-clamp-2 text-xs leading-snug text-text-primary">
                  {node.kind === "trigger"
                    ? `${flowName} · inicia por ${
                        gatilho?.tipo === "comando"
                          ? `/${gatilho.comando || "comando"}`
                          : gatilho?.tipo === "palavra_chave"
                            ? `"${gatilho.palavra_chave || ""}"`
                            : `botão "${gatilho?.label_botao || "Iniciar"}"`
                      }`
                    : node.step
                      ? stepSummaryText(node.step)
                      : ""}
                </p>
              </button>
            );
          })}
        </div>
      </div>

      {/* Inspetor do bloco selecionado */}
      {selectedNode ? (
        <div className="flex flex-wrap items-start justify-between gap-4 rounded-card border border-border-default bg-primary p-4">
          <div className="min-w-0 flex-1 space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant="primary" className="px-2.5 py-0.5 text-xs">
                {STEP_STYLE[selectedNode.kind].label}
              </Badge>
              {selectedNode.step ? (
                <code className="rounded bg-surface px-2 py-0.5 text-xs text-text-secondary">
                  ID: {selectedNode.step.id}
                </code>
              ) : null}
              {selectedNode.unreachable ? (
                <Badge variant="warning" className="px-2 py-0.5 text-xs">
                  Passo sem ligação a partir do início
                </Badge>
              ) : null}
            </div>

            <p className="text-sm text-text-primary">
              {selectedNode.kind === "trigger"
                ? `Ponto de entrada do fluxo "${flowName}".`
                : selectedNode.step
                  ? stepSummaryText(selectedNode.step)
                  : ""}
            </p>

            <div className="flex flex-wrap gap-4 text-xs text-text-secondary">
              <span>
                <strong className="text-text-primary">Vem de:</strong>{" "}
                {incomingEdges.length > 0
                  ? incomingEdges
                      .map((e) =>
                        e.from === "__trigger__" ? "Gatilho inicial" : e.from
                      )
                      .join(", ")
                  : "Nenhum"}
              </span>
              <span>
                <strong className="text-text-primary">Vai para:</strong>{" "}
                {outgoingEdges.length > 0
                  ? outgoingEdges
                      .map((e) => `${e.label ? `${e.label} -> ` : ""}${e.to}`)
                      .join(" · ")
                  : selectedNode.kind === "fim"
                    ? "Fim da conversa"
                    : "Próximo / Fim"}
              </span>
            </div>
          </div>

          {onEditInBuilder ? (
            <Button
              type="button"
              size="sm"
              variant="secondary"
              onClick={onEditInBuilder}
            >
              Editar no Construtor
            </Button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
