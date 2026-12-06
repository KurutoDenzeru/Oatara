import { useMemo, useState } from "react"
import {
  Background,
  Controls,
  Handle,
  MarkerType,
  Position,
  ReactFlow,
  type Edge,
  type Node,
  type NodeProps,
} from "@xyflow/react"
import "@xyflow/react/dist/style.css"
import { useTranslation } from "react-i18next"

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { flowGraph } from "@/lib/analytics"
import type { MeetingItem } from "@/lib/types"

interface FlowData {
  label: string
  owner: string | null
  quote: string | null
}

function ActionNode({ data }: NodeProps) {
  const { label } = data as unknown as FlowData
  return (
    <div className="relative max-w-56 rounded-lg border border-border bg-card px-3 py-2 text-left text-xs shadow-sm">
      <Handle
        type="target"
        position={Position.Left}
        className="!size-1.5 !bg-muted-foreground"
      />
      <div className="mb-0.5 text-2xs font-semibold tracking-wide text-muted-foreground uppercase">
        Action
      </div>
      <div className="line-clamp-3 text-foreground">{label}</div>
    </div>
  )
}

function DecisionNode({ data }: NodeProps) {
  const { label } = data as unknown as FlowData
  return (
    <div className="relative max-w-56 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-left text-xs shadow-sm">
      <Handle
        type="target"
        position={Position.Left}
        className="!size-1.5 !bg-muted-foreground"
      />
      <div className="mb-0.5 text-2xs font-semibold tracking-wide text-amber-600 uppercase dark:text-amber-400">
        Decision
      </div>
      <div className="line-clamp-3 text-foreground">{label}</div>
      <Handle
        type="source"
        position={Position.Right}
        className="!size-1.5 !bg-muted-foreground"
      />
    </div>
  )
}

const NODE_TYPES = { action: ActionNode, decision: DecisionNode }

export function ActionFlow({ items }: { items: MeetingItem[] }) {
  const { t } = useTranslation()
  const [selected, setSelected] = useState<FlowData | null>(null)

  const graph = useMemo(() => {
    const { nodes, edges } = flowGraph(items)
    let decisionRow = 0
    let actionRow = 0

    const positioned: Node[] = nodes.map((node) => {
      const isDecision = node.kind === "decision"
      // Offset the action column so a decision never lines up with an action
      // handle, which reads as a false connection.
      const y = isDecision ? decisionRow++ * 104 : 56 + actionRow++ * 92
      return {
        id: node.id,
        type: node.kind,
        position: { x: isDecision ? 0 : 320, y },
        data: { label: node.label, owner: node.owner, quote: node.quote },
        draggable: false,
      }
    })

    const links: Edge[] = edges.map((edge, index) => ({
      id: `edge-${index}`,
      source: edge.from,
      target: edge.to,
      type: "smoothstep",
      style: { stroke: "var(--muted-foreground)", strokeWidth: 1.5 },
      markerEnd: {
        type: MarkerType.ArrowClosed,
        color: "var(--muted-foreground)",
      },
    }))

    return { nodes: positioned, edges: links }
  }, [items])

  if (items.length === 0) {
    return (
      <div className="rounded-xl border border-dashed border-border p-10 text-center text-sm text-muted-foreground">
        {t("flow.empty")}
      </div>
    )
  }

  return (
    <>
      <div className="overflow-hidden rounded-xl border border-border/70 bg-card">
        <div className="flex items-center justify-between border-b border-border/70 px-4 py-3">
          <div>
            <h3 className="text-sm font-semibold">{t("flow.title")}</h3>
            <p className="text-xs text-muted-foreground">{t("flow.hint")}</p>
          </div>
        </div>
        <div className="h-[440px] w-full">
          <ReactFlow
            nodes={graph.nodes}
            edges={graph.edges}
            nodeTypes={NODE_TYPES}
            fitView
            minZoom={0.4}
            onNodeClick={(_, node) =>
              setSelected(node.data as unknown as FlowData)
            }
            nodesConnectable={false}
            elementsSelectable
          >
            <Background gap={18} size={1} color="var(--border)" />
            <Controls showInteractive={false} />
          </ReactFlow>
        </div>
      </div>

      <Dialog
        open={selected !== null}
        onOpenChange={(open) => !open && setSelected(null)}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{selected?.label}</DialogTitle>
            <DialogDescription>
              {selected?.owner ? `${t("flow.owner")}: ${selected.owner}` : null}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <div className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
              {t("flow.quote")}
            </div>
            <p className="rounded-lg bg-muted p-3 text-sm">
              {selected?.quote || t("flow.noQuote")}
            </p>
          </div>
        </DialogContent>
      </Dialog>
    </>
  )
}
