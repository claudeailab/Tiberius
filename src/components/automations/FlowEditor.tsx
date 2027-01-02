"use client";

import "@xyflow/react/dist/style.css";
import { Fragment, createContext, memo, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  Background, BackgroundVariant, BaseEdge, Controls, Handle, Panel, Position, ReactFlow, ReactFlowProvider, SelectionMode, addEdge, ViewportPortal, getBezierPath, getViewportForBounds, useInternalNode, useReactFlow, useUpdateNodeInternals, useReactFlowStoreApi,
  type Connection, type Edge, type EdgeChangeset, type EdgeProps, type Node, type NodeChangeset, type NodeProps,
} from "@xyflow/react";
import { ArrowLeft, Check, CircleCheck, CircleSlash, Copy, History, LayoutGrid, Play, Plus, Save, Sparkles, SquareDashedMousePointer, Trash2, TriangleAlert, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useDateTime } from "@/components/DateTimeProvider";
import { readPage } from "@/lib/page-memory";
import { pagePanel } from "@/lib/ui-conventions";
import { cn } from "@/lib/utils";
import { CARD_TYPES, outputsOf, variablesIn, type CardKind, type CardType, type Catalog, type FlowCard, type FlowGraph, type FlowRun, type FlowSummary, type Wire } from "@/lib/automations/flow-types";
import { FLOW_HINT, CARD_ICONS, KIND_STYLE, TASK_STYLE, defaultParams, describe, isComplete } from "@/components/automations/flow-ui";
import type { AiChoice } from "@/lib/integrations/types";
import { AiChat, CHAT_AND_PAGE, CHAT_SIDE, ChatSheet, useAiChat } from "@/components/ai/AiChat";
import type { Said } from "@/lib/ai-chat/types";
import { Pagination } from "@/components/ui/pagination";
import { leaveAnyway, useUnsaved } from "@/lib/use-unsaved";
import { AddCard } from "@/components/automations/AddCard";
import { MoreMenu } from "@/components/ui/more-menu";
import { CardSettings } from "@/components/automations/CardSettings";
import { duplicateFlow } from "@/components/automations/flow-create";
import { COLUMN, ROW, copied, covers, rowsOf } from "@/lib/automations/flow-build";
import { framesOf, tasksOf, type Frame } from "@/lib/automations/flow-tasks";
import { EXIT, EXIT_NO, GRID, WIDTH, arrange, downOf, inOrder, onGrid, wirePath, type Detour } from "@/lib/automations/flow-layout";

type CardData = { type: CardType; params: Record<string, unknown> };
type CardNode = Node<CardData, "card">;

const failed = (msg: string) => toast.error(msg, { duration: 15000, closeButton: true });
const kindOf = (t: CardType): CardKind => CARD_TYPES[t].kind;
const newId = () => Math.random().toString(36).slice(2, 10);
const toNode = (c: FlowCard, selected = false): CardNode => ({ id: c.id, type: "card", position: { x: c.x, y: c.y }, data: { type: c.type, params: c.params }, selected });
const SETTINGS = 22 * 16;   // the width of a card's settings beside the canvas
const MAX_CARDS = 200;   // as the server takes them

// Cards on the clipboard, for this flow or another one; null: something else was copied
const CLIP = "tiberius-cards";
function fromClipboard(text: string): FlowGraph | null {
  try {
    const { [CLIP]: g } = JSON.parse(text) as { [CLIP]?: FlowGraph };
    if (!g?.cards?.length || !g.cards.every(c => c.type in CARD_TYPES && typeof c.params === "object" && c.params && Number.isFinite(c.x) && Number.isFinite(c.y))) return null;
    return { cards: g.cards, wires: Array.isArray(g.wires) ? g.wires : [] };
  } catch { return null; }
}
// Typing, or text picked on the page: copy and paste are the browser's then
const elsewhere = (e: Event) => !!(e.target as HTMLElement | null)?.closest?.("input,textarea,select,[contenteditable=true],[role=dialog]") || !!getSelection()?.toString();

// The devices, scenes, areas and flows the cards name (read once when the editor opens)
const CatalogContext = createContext<Catalog | null>(null);
const EditingContext = createContext<string | null>(null);
// steps: a card's wire leaves from its bottom (flow-layout.ts), in flows from before from its right. down: laid out straight down
interface Way { steps: boolean; down: boolean; detours: Map<string, Detour> }
const WayContext = createContext<Way>({ steps: false, down: false, detours: new Map() });

const dot = "!h-3 !w-3 !border-2 !border-card";

// One card on the canvas: its kind as a coloured badge, what it does in one sentence. Yes and No are marks beside their
// outputs; other outputs have a row each, with their name.
const CardNodeView = memo(function CardNodeView({ id, data, selected: picked }: NodeProps<CardNode>) {
  const selected = useContext(EditingContext) === id || picked;
  const { prefs } = useDateTime();
  const catalog = useContext(CatalogContext);
  const kind = kindOf(data.type);
  const style = KIND_STYLE[kind];
  const Icon = CARD_ICONS[data.type];
  const complete = isComplete(data, catalog);
  const { steps, down } = useContext(WayContext);
  const main = downOf(data), all = outputsOf(data), marks = all.length === 2 && all[0].label === "Yes", rows = !marks && all.length > 1;
  const outs = steps && rows ? [...all.filter(o => o.id !== main), ...all.filter(o => o.id === main)] : all;
  // React Flow measures the outputs once: again when there are others
  const measure = useUpdateNodeInternals(), ids = `${outs.map(o => o.id).join()} ${steps} ${down}`;
  useEffect(() => { measure(id); }, [measure, id, ids]);
  return (
    <div className={cn("w-[15rem] rounded-xl border-2 bg-card text-card-foreground shadow-sm transition-shadow", style.ring, selected && "shadow-lg ring-2 ring-ring", !complete && "border-dashed border-destructive/70")}>
      {kind !== "when" && <Handle type="target" position={Position.Left} className={cn(dot, style.dot)} />}
      <div className="flex items-center gap-2 px-3 pt-2.5">
        <span className={cn("rounded px-1.5 py-0.5 text-[0.625rem] font-bold uppercase tracking-wider", style.badge)}>{style.title}</span>
        <Icon className="h-3.5 w-3.5 text-muted-foreground" />
        <span className="min-w-0 truncate text-xs text-muted-foreground">{CARD_TYPES[data.type].label}</span>
      </div>
      <p className={cn("px-3 pt-1 pb-2.5 text-sm font-medium leading-snug", !complete && "text-destructive")}>{describe(data, catalog, prefs).replace(/(\d) (?=\S{1,3}(?:\s|$))/g, "$1\u00a0")}</p>   {/* a number stays with its unit */}
      {marks ? outs.map((o, i) => {
        const low = steps && (!i || down), at = low ? { left: i ? EXIT_NO : EXIT } : { top: steps ? "50%" : i ? "75%" : "35%" }, Mark = i ? X : Check;
        return (
          <Fragment key={o.id}>
            <Handle id={o.id} type="source" position={low ? Position.Bottom : Position.Right} style={at} className={cn(dot, i ? "!bg-destructive" : "!bg-emerald-600")} />
            <span aria-hidden style={at} className={cn("pointer-events-none absolute", low ? "top-full translate-x-2 translate-y-1" : "-right-5 -translate-y-1/2", i ? "text-destructive" : "text-emerald-600")}><Mark className="h-3 w-3" /></span>
          </Fragment>
        );
      }) : rows ? (
        <ul className="border-t border-edge py-1">
          {outs.map(o => {
            const low = steps && o.id === main;
            return (
              <li key={o.id} className={cn("py-0.5 pl-3 pr-4 text-xs leading-snug text-muted-foreground", !low && "relative text-right")}>
                <span className="block truncate">{o.label || "…"}</span>
                <Handle id={o.id} type="source" position={low ? Position.Bottom : Position.Right} style={low ? { left: EXIT } : undefined} className={cn(dot, o.tone === "no" ? "!bg-destructive" : o.tone === "other" ? "!bg-sky-600" : "!bg-emerald-600")} />
              </li>
            );
          })}
        </ul>
      ) : <Handle id={outs[0]?.id} type="source" position={steps ? Position.Bottom : Position.Right} style={steps ? { left: EXIT } : undefined} className={cn(dot, style.dot)} />}
    </div>
  );
});
const NODE_TYPES = { card: CardNodeView };

// From the bottom of a card in steps, round those in between. In a flow from before, one that leads back goes below the cards
const WireView = memo(function WireView({ id, source, target, sourceX: x, sourceY: y, targetX: tx, targetY: ty, style, markerEnd, ...of }: EdgeProps) {
  const { steps, detours } = useContext(WayContext), a = useInternalNode(source), b = useInternalNode(target);
  const stepped = steps && a && b ? wirePath({ x, y, bottom: a.internals.positionAbsolute.y + (a.measured.height ?? 0), below: of.sourcePosition === Position.Bottom }, { x: tx, y: ty, top: b.internals.positionAbsolute.y }, detours.get(id)) : null;
  const back = !steps && tx < x, r = GRID / 2, out = x + GRID, into = tx - GRID, low = Math.max(y, ty) + 4 * GRID;
  const [path] = getBezierPath({ sourceX: x, sourceY: y, targetX: tx, targetY: ty, sourcePosition: of.sourcePosition, targetPosition: of.targetPosition });
  const around = `M${x},${y} H${out - r} Q${out},${y} ${out},${y + r} V${low - r} Q${out},${low} ${out - r},${low} H${into + r} Q${into},${low} ${into},${low - r} V${ty + r} Q${into},${ty} ${into + r},${ty} H${tx}`;
  return <BaseEdge path={stepped ?? (back ? around : path)} style={style} markerEnd={markerEnd} />;
});
const EDGE_TYPES = { default: WireView };

// Around what runs at the same time, behind the cards and their wires
function TaskFrames({ frames }: { frames: Frame[] }) {
  return (
    <ViewportPortal>
      {frames.map((f, i) => (
        <div key={i} className={cn("pointer-events-none absolute -z-10 rounded-3xl border", TASK_STYLE[f.n % TASK_STYLE.length])} style={{ left: f.x, top: f.y, width: f.w, height: f.h }}>
          <p className="truncate pt-1 pr-4 text-xs font-bold" style={{ paddingLeft: f.title }}>Task {f.task}{f.continued && <span className="font-medium opacity-80"> continued</span>}</p>
        </div>
      ))}
    </ViewportPortal>
  );
}

const edgeStyle = (branch?: string | null) => ({
  stroke: !branch ? "var(--color-muted-foreground)" : branch === "no" || branch === "else" ? "var(--color-destructive)" : "var(--color-success, #059669)",
  strokeWidth: 2,
});
const toEdge = (w: Wire): Edge => ({ id: `${w.from}-${w.branch ?? "out"}-${w.to}`, source: w.from, target: w.to, sourceHandle: w.branch ?? null, style: edgeStyle(w.branch) });

// The canvas: the same every time, or React Flow starts over
const SNAP: [number, number] = [GRID, GRID], PAN_SELECTING = [1, 2], MULTI_KEYS = ["Control", "Meta", "Shift"];
const floating = "max-sm:h-9 max-sm:w-9 max-sm:px-0";   // icons on a phone

const RUN_SIZES = [10, 25, 50];   // the last 50 are kept

interface FlowPageProps { initial: FlowSummary; initialRuns: FlowRun[]; said: Said[]; ais: AiChoice[] }

// `version`: what is saved, as the page read it. Read again (Back, Forward, a pull down) with something newer saved, the
// editor starts again from that, except over changes that aren't saved yet
export function FlowEditor({ version, ...props }: FlowPageProps & { version: string }) {
  const [dirty, setDirty] = useState(!!props.initial.lost);
  const [read, setRead] = useState(version);
  const [shown, setShown] = useState({ version, props });
  if (version !== read) {
    setRead(version);
    if (!dirty) setShown({ version, props });
  }
  useUnsaved(dirty);
  return <ReactFlowProvider key={shown.version}><Editor {...shown.props} dirty={dirty} setDirty={setDirty} /></ReactFlowProvider>;
}

// Automations → a flow: one header line (Back, name, On, Runs, Test, Save) over the canvas. Cards are added from the +
// button (joined to the selected card) or, with an AI integration connected, by asking in the chat on the left, edited in the side panel (phones: a sheet), joined by dragging from an output.
function Editor({ initial, initialRuns, said, ais, dirty, setDirty }: FlowPageProps & { dirty: boolean; setDirty: (dirty: boolean) => void }) {
  const router = useRouter();
  const flow = useReactFlow<CardNode, Edge>();
  const [name, setName] = useState(initial.name);
  const [enabled, setEnabled] = useState(initial.enabled);
  const switched = useRef(false);   // the switch was used here: only then does Save send it
  const edits = useRef(0);          // a change made while saving isn't saved yet
  const edited = useCallback(() => { edits.current++; setDirty(true); }, [setDirty]);
  const [nodes, setNodes] = useState<CardNode[]>(() => initial.graph.cards.map(c => toNode(c)));
  const [edges, setEdges] = useState<Edge[]>(() => initial.graph.wires.map(toEdge));
  // React Flow hands over a changeset it reuses: applied at once to the latest cards and wires (applied later, a
  // selection or a move could be lost)
  const latest = useRef({ nodes, edges });
  const updateNodes = (f: (list: CardNode[]) => CardNode[]) => { latest.current.nodes = f(latest.current.nodes); setNodes(latest.current.nodes); };
  const updateEdges = (f: (list: Edge[]) => Edge[]) => { latest.current.edges = f(latest.current.edges); setEdges(latest.current.edges); };
  // Laid out for this screen until somebody moves a card: then every card stays where it is, on every screen, until Tidy Up
  const [auto, setAuto] = useState(initial.graph.auto);
  const standing = useRef<Map<string, { x: number; y: number }> | null>(null);   // where the cards are shown, while laid out
  const onNodesChange = useCallback((changes: NodeChangeset<CardNode>) => {
    const at = standing.current;
    if (at && changes.getByType("position").some(c => c.position && (c.position.x !== at.get(c.id)?.x || c.position.y !== at.get(c.id)?.y))) {
      latest.current.nodes = latest.current.nodes.map(n => ({ ...n, position: at.get(n.id) ?? n.position }));
      standing.current = null;
      setAuto(false);
    }
    const next = changes.applyTo(latest.current.nodes);
    latest.current.nodes = next;
    setNodes(next);
    if (changes.getByType("position").some(c => !c.dragging) || changes.getByType("remove").length) edited();
  }, [edited]);
  const onEdgesChange = useCallback((changes: EdgeChangeset<Edge>) => {
    const next = changes.applyTo(latest.current.edges);
    latest.current.edges = next;
    setEdges(next);
    if (changes.getByType("remove").length) edited();
  }, [edited]);
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [tested, setTested] = useState<{ result: FlowRun["result"] | "running"; detail: string } | null>(null);   // what the last Test did, until closed
  const [picking, setPicking] = useState(false);
  const [runsOpen, setRunsOpen] = useState(false);
  const [runs, setRuns] = useState(initialRuns);
  const [runsShown, setRunsShown] = useState({ page: 1, size: RUN_SIZES[0] as number });
  const runPages = Math.max(1, Math.ceil(runs.length / runsShown.size));
  // Wide screens: settings beside the canvas; phones: a sheet, and cards stay readable (pan to see the rest)
  const [wide, setWide] = useState(() => typeof window === "undefined" || matchMedia("(min-width: 64rem)").matches);
  const [chatOpen, setChatOpen] = useState(false);   // only its AI button opens it
  const canvas = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState<{ width: number; height: number } | null>(null);   // the canvas's own size
  useEffect(() => {
    const el = canvas.current;
    if (!el) return;
    const seen = new ResizeObserver(() => setRoom(was => was?.width === el.clientWidth && was.height === el.clientHeight ? was : { width: el.clientWidth, height: el.clientHeight }));
    seen.observe(el);
    return () => seen.disconnect();
  }, []);
  // Worked out again when a card, a wire, a card's height or the canvas changes
  const shape = JSON.stringify([nodes.map(n => [n.id, n.data.type, { cases: n.data.params.cases, limit: n.data.params.limit }, n.measured?.height ?? 0]), edges.map(e => [e.id, e.source, e.target, e.sourceHandle ?? null])]);
  const flowNow = useMemo(() => {
    const [cards, wires] = JSON.parse(shape) as [[string, CardType, Record<string, unknown>, number][], [string, string, string, string | null][]];
    const list = wires.map(([, from, to, branch]) => ({ from, to, ...(branch ? { branch } : {}) })), ids = new Map(list.map((w, i) => [w, wires[i][0]]));
    return {
      graph: { cards: cards.map(([id, type, params]) => ({ id, type, params })), wires: list }, heights: new Map(cards.filter(c => c[3]).map(c => [c[0], c[3]])),   // one just added isn't measured yet
      byId: (detours: Map<Wire, Detour>) => new Map([...detours].map(([w, d]) => [ids.get(w)!, d])),
    };
  }, [shape]);
  const layout = useMemo(() => {
    if (!auto || !room || !flowNow.heights.size) return null;
    const l = arrange(flowNow.graph, { ...room, narrow: !wide }, flowNow.heights);
    return { ...l, detours: flowNow.byId(l.detours) };
  }, [flowNow, auto, room, wide]);
  useEffect(() => { standing.current = layout?.at ?? null; }, [layout]);
  const shown = useMemo(() => layout ? nodes.map(n => { const at = layout.at.get(n.id); return !at || (at.x === n.position.x && at.y === n.position.y) ? n : { ...n, position: at }; }) : nodes, [nodes, layout]);
  const tasks = useMemo(() => tasksOf(flowNow.graph.cards, flowNow.graph.wires), [flowNow]);
  const frames = useMemo(() => tasks.size ? framesOf(tasks, new Map(shown.flatMap(n => n.measured?.height ? [[n.id, { x: n.position.x, y: n.position.y, w: n.measured.width ?? WIDTH, h: n.measured.height }] as const] : [])), { flight: layout?.flight, down: layout?.down }) : [], [tasks, shown, layout]);
  // Cards somebody placed stay there; their wires go round the others, once a card is let go
  const stands = auto === false && nodes.length && !nodes.some(n => n.dragging || !n.measured?.height) ? JSON.stringify(nodes.map(n => [n.id, n.position.x, n.position.y])) : null;
  const round = useMemo(() => {
    if (!stands) return null;
    const at = new Map((JSON.parse(stands) as [string, number, number][]).map(([id, x, y]) => [id, { x, y }]));
    return flowNow.byId(arrange(flowNow.graph, { width: 0, height: 0 }, flowNow.heights, at).detours);
  }, [stands, flowNow]);
  const way = useMemo<Way>(() => ({ steps: auto !== undefined, down: !!layout?.down, detours: layout?.detours ?? round ?? new Map() }), [auto, layout, round]);
  const start = useRef({ x: 0, y: 0 });
  const moved = useRef(false);   // a pan, not a click
  const fitOptions = useMemo(() => ({ maxZoom: 1, minZoom: wide ? 0.25 : 0.6, padding: "6%" as const }), [wide]);
  const fitRef = useRef(fitOptions);
  useEffect(() => { fitRef.current = fitOptions; }, [fitOptions]);
  const { formatRecent } = useDateTime();

  useEffect(() => {
    const media = matchMedia("(min-width: 64rem)");
    const update = () => setWide(media.matches);
    update();
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);

  // The whole flow in view; one laid out straight down from its first card, as wide as the screen. side: the settings beside the canvas
  const view = useRef({ layout, room, shown, side: false }), first = useRef(true);
  const [seen, setSeen] = useState(!initial.graph.auto || !initial.graph.cards.length);   // not before it is laid out: the cards would jump
  const gliding = useRef(0);   // until when the view moves: what is in sight meanwhile may not be after
  const refit = useCallback((duration = 300) => {
    requestAnimationFrame(() => requestAnimationFrame(() => {
      gliding.current = performance.now() + duration;
      const { layout: l, room: r, shown: cards, side } = view.current, { minZoom, maxZoom, padding } = fitRef.current, zoom = l?.down && r ? Math.min(1, (r.width - 2 * GRID) / (l.width + GRID)) : 0;
      if (l && r && zoom) flow.setViewport({ x: (r.width - l.width * zoom) / 2, y: Math.max(GRID, (r.height - l.height * zoom) / 2), zoom }, { duration });
      // Not fitView: it waits for cards that aren't measured, or leaves them out
      else if (r && cards.length) {
        const at = cards.map(n => ({ x: n.position.x, y: n.position.y, right: n.position.x + (n.measured?.width ?? WIDTH), bottom: n.position.y + (n.measured?.height ?? ROW / 2) })), x = Math.min(...at.map(c => c.x)), y = Math.min(...at.map(c => c.y));
        flow.setViewport(getViewportForBounds({ x, y, width: Math.max(...at.map(c => c.right)) - x, height: Math.max(...at.map(c => c.bottom)) - y }, r.width, r.height, minZoom, maxZoom, side ? { x: padding, y: padding, right: `${SETTINGS + 2 * GRID}px` } : padding), { duration });
      }
      setSeen(true);
    }));
  }, [flow]);
  const inSight = useCallback((ids: string[], side: number) => {
    const box = canvas.current?.getBoundingClientRect();
    return !box || ids.every(id => {
      const n = flow.getNode(id);
      if (!n) return true;
      const a = flow.flowToScreenPosition(n.position), b = flow.flowToScreenPosition({ x: n.position.x + (n.measured?.width ?? WIDTH), y: n.position.y + (n.measured?.height ?? ROW / 2) });
      return a.x >= box.left && a.y >= box.top && b.x <= box.right - side && b.y <= box.bottom;
    });
  }, [flow]);

  const readAgain = useRef(() => {});
  useEffect(() => {
    let again: ReturnType<typeof setTimeout> | undefined, gone = false, told = false, tries = 0;
    const read = () => fetch("/api/automations/flows/catalog", { cache: "no-store" }).then(r => r.ok ? r.json() : null).catch(() => null).then((c: Catalog | null) => {
      if (gone) return;
      if (!c) {
        if (!told) failed("The devices couldn't be read. Trying again…");
        told = true;
        again = setTimeout(read, 10_000);
        return;
      }
      setCatalog(c);
      // An integration that didn't answer yet may do so in a moment
      if (c.unread.length && tries < 4) again = setTimeout(read, 10_000);
      if (tries++) return;
      // The cards' sentences change size once the names are known: fit again
      refit(0);
    });
    read();
    readAgain.current = () => { clearTimeout(again); read(); };
    return () => { gone = true; clearTimeout(again); };
  }, [refit]);

  // The card being edited: chosen by a click on it (or by adding it); a click on the empty canvas closes it
  const [editing, setEditing] = useState<string | null>(null);
  const selected = nodes.find(n => n.id === editing) ?? null;
  const beside = wide && !!selected;
  useEffect(() => { view.current = { layout, room, shown, side: beside }; }, [layout, room, shown, beside]);
  // Laid out anew: into view again, unless the card being worked on is in sight as it is. Also once a new card is measured: the
  // view leaves out those that aren't
  const arranged = layout && JSON.stringify([...layout.at, layout.down, room, nodes.filter(n => n.measured?.height).length]), working = useRef<string | null>(null);
  useEffect(() => { working.current = editing; }, [editing]);
  useEffect(() => {
    if (!arranged) return;
    const begin = first.current;
    first.current = false;
    let frame = requestAnimationFrame(() => { frame = requestAnimationFrame(() => { if (begin || !working.current || performance.now() < gliding.current || !inSight([working.current], view.current.side ? SETTINGS : 0)) refit(begin ? 0 : 300); }); });   // once the cards stand there
    return () => cancelAnimationFrame(frame);
  }, [arranged, refit, inSight]);
  // Its settings open beside it, not over it
  const select = (id: string) => { setEditing(id); if (wide) requestAnimationFrame(() => requestAnimationFrame(() => { if (!inSight([id], SETTINGS)) refit(); })); };
  const deselect = () => setEditing(null);
  const [removing, setRemoving] = useState(false), [deleting, setDeleting] = useState(false), [copying, setCopying] = useState(false);
  // Several cards at once: Select (then a press on each, or a frame drawn with the mouse), or Ctrl / Shift as elsewhere
  const [selecting, setSelecting] = useState(false);
  const store = useReactFlowStoreApi();
  useEffect(() => { store.optionsStore.setState({ multiSelectionActive: selecting }); }, [store, selecting]);
  const picked = nodes.filter(n => n.selected).map(n => n.id);
  const many = selecting || picked.length > 1;
  const unpick = () => { setSelecting(false); updateNodes(list => list.map(n => n.selected ? { ...n, selected: false } : n)); };

  const onConnect = useCallback((c: Connection) => {
    const next = addEdge({ ...c, id: `${c.source}-${c.sourceHandle ?? "out"}-${c.target}`, style: edgeStyle(c.sourceHandle) }, latest.current.edges);
    latest.current.edges = next;
    setEdges(next);
    edited();
  }, [edited]);

  // Nothing leads into a When card; a card doesn't lead to itself
  const isValidConnection = useCallback((c: Connection | Edge) => {
    const target = nodes.find(n => n.id === c.target);
    return !!target && c.source !== c.target && kindOf(target.data.type) !== "when";
  }, [nodes]);

  // Where the next card is joined: the first output nothing leaves from yet
  const wayOut = (from: CardNode) => { const outs = outputsOf(from.data); return outs.find(o => !edges.some(e => e.source === from.id && e.sourceHandle === o.id)) ?? outs[0]; };

  function add(type: CardType) {
    setPicking(false);
    const rect = canvas.current?.getBoundingClientRect();
    const from = selected;
    // After the selected card (else in view), moved down until it doesn't cover another card
    const position = from
      ? auto === undefined ? { x: from.position.x + COLUMN, y: from.position.y } : { x: from.position.x + 7 * GRID, y: from.position.y + ROW }
      : flow.screenToFlowPosition({ x: (rect?.left ?? 0) + (rect?.width ?? 0) / 2 - 7 * 16, y: (rect?.top ?? 0) + (rect?.height ?? 0) / 3 });
    const card = { type, params: defaultParams(type), x: onGrid(position.x), y: onGrid(position.y) };
    while (nodes.some(n => covers({ ...n.position, rows: rowsOf(n.data) }, card))) card.y += ROW;
    const id = newId();
    updateNodes(list => [...list.map(n => n.selected ? { ...n, selected: false } : n), toNode({ ...card, id }, true)]);
    select(id);
    // Joined to the selected card when that makes sense
    if (from && kindOf(type) !== "when") updateEdges(list => [...list, toEdge({ from: from.id, to: id, branch: wayOut(from)?.id })]);
    edited();
  }

  function updateParams(id: string, params: Record<string, unknown>) {
    updateNodes(list => list.map(n => n.id === id ? { ...n, data: { ...n.data, params } } : n));
    // Wires from an output the card no longer has
    const node = latest.current.nodes.find(n => n.id === id), outs = node ? outputsOf(node.data).map(o => o.id) : [];
    if (outs.length) updateEdges(list => list.filter(e => e.source !== id || outs.includes(e.sourceHandle ?? "")));
    edited();
  }

  function remove(ids: string[]) {
    updateNodes(list => list.filter(n => !ids.includes(n.id)));
    updateEdges(list => list.filter(e => !ids.includes(e.source) && !ids.includes(e.target)));
    setSelecting(false);
    edited();
  }

  function graph(): FlowGraph {
    return {
      cards: shown.map(n => ({ id: n.id, type: n.data.type, params: n.data.params, x: Math.round(n.position.x), y: Math.round(n.position.y) })),
      wires: edges.map(e => ({ from: e.source, to: e.target, ...(e.sourceHandle ? { branch: e.sourceHandle } : {}) })),
      ...(auto === undefined ? {} : { auto }),
    };
  }

  // Copies take the place of what was picked: ready to be dragged, changed or copied again
  function put(from: FlowGraph) {
    const there = shown;
    if (there.length + from.cards.length > MAX_CARDS) { failed(`A flow takes ${MAX_CARDS} cards`); return; }
    const copy = copied(from, there.map(n => ({ ...n.position, rows: rowsOf(n.data) })), newId);
    updateNodes(list => [...list.map(n => n.selected ? { ...n, selected: false } : n), ...copy.cards.map(c => toNode(c, true))]);
    updateEdges(list => [...list, ...copy.wires.map(toEdge)]);
    setSelecting(false);
    setEditing(copy.cards.length === 1 ? copy.cards[0].id : null);
    edited();
    if (auto) return;   // laid out with the others, and brought into view then
    const ids = copy.cards.map(c => c.id);
    requestAnimationFrame(() => requestAnimationFrame(() => { if (!inSight(ids, wide && ids.length === 1 ? SETTINGS : 0)) refit(); }));
  }
  const those = (ids: string[]): FlowGraph => { const g = graph(); return { cards: g.cards.filter(c => ids.includes(c.id)), wires: g.wires.filter(w => ids.includes(w.from) && ids.includes(w.to)) }; };
  const duplicate = (ids: string[]) => { if (ids.length) put(those(ids)); };

  // Laid out for this screen and every other, in the order the cards stand in; the way back is in the message
  function tidy() {
    if (auto) { refit(); toast.success("Already tidy"); return; }
    const before = { ...latest.current }, was = auto, g = inOrder(graph().cards, graph().wires), by = new Map(nodes.map(n => [n.id, n])), places = new Map(before.nodes.map(n => [n.id, n.position]));
    const order = new Map(g.wires.map((w, i) => [toEdge(w).id, i]));
    updateNodes(() => g.cards.map(c => by.get(c.id)!));
    updateEdges(list => [...list].sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0)));
    setAuto(true);
    edited();
    toast.success("Cards lined up", { action: { label: "Undo", onClick: () => { updateNodes(list => list.map(n => ({ ...n, position: places.get(n.id) ?? n.position }))); setAuto(was); edited(); refit(); } } });
  }

  // Ctrl or ⌘ with D, C, V and A, for the cards picked; Escape picks none. The latest of what they do is called: the listeners stay
  const keys = useRef({ copy: (): string | null => null, paste: (text: string) => !text, duplicate: () => {}, all: () => {}, none: () => {} });
  useEffect(() => {
    const ids = picked.length ? picked : editing ? [editing] : [];
    keys.current = {
      copy: () => ids.length ? JSON.stringify({ [CLIP]: those(ids) }) : null,
      paste: text => { const g = fromClipboard(text); if (g) put(g); return !!g; },
      duplicate: () => duplicate(ids),
      none: () => { if (many) unpick(); },
      all: () => { setEditing(null); updateNodes(list => list.map(n => ({ ...n, selected: true }))); },
    };
  });
  useEffect(() => {
    const copy = (e: ClipboardEvent) => {
      const text = elsewhere(e) ? null : keys.current.copy();
      if (!text) return;
      e.clipboardData?.setData("text/plain", text);
      e.preventDefault();
    };
    const paste = (e: ClipboardEvent) => { if (!elsewhere(e) && keys.current.paste(e.clipboardData?.getData("text/plain") ?? "")) e.preventDefault(); };
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !elsewhere(e)) return keys.current.none();
      if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey || elsewhere(e)) return;
      const does = { d: keys.current.duplicate, a: keys.current.all }[e.key.toLowerCase()];
      if (does) { e.preventDefault(); does(); }
    };
    document.addEventListener("copy", copy); document.addEventListener("paste", paste); document.addEventListener("keydown", key);
    return () => { document.removeEventListener("copy", copy); document.removeEventListener("paste", paste); document.removeEventListener("keydown", key); };
  }, []);

  // The AI's flow (or the one before it, on Undo) takes the canvas; saving it stays with the person
  const showFlow = useCallback((f: { name: string; graph: FlowGraph }) => {
    latest.current = { nodes: f.graph.cards.map(c => toNode(c)), edges: f.graph.wires.map(toEdge) };
    setNodes(latest.current.nodes);
    setEdges(latest.current.edges);
    setName(f.name);
    setAuto(f.graph.auto);
    setEditing(null);
    edited();
    refit();
    readAgain.current();
  }, [refit, edited]);
  const chat = useAiChat({ place: "flow", url: `/api/automations/flows/${initial.id}`, said, ais, now: () => ({ name, graph: graph() }), onResult: showFlow });
  // The AI can make scenes, areas and other flows too: the lists cards choose from are read again after each answer
  const answering = chat.status !== null, answered = useRef(false);
  useEffect(() => {
    if (answered.current && !answering) readAgain.current();
    answered.current = answering;
  }, [answering]);

  async function save(quiet = false) {
    const incomplete = nodes.find(n => !isComplete(n.data, catalog));
    if (incomplete) {
      select(incomplete.id);
      failed(`${CARD_TYPES[incomplete.data.type].label}: finish its settings first`);
      return false;
    }
    setSaving(true);
    const sent = edits.current;
    const res = await fetch(`/api/automations/flows/${initial.id}`, {
      method: "PUT", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: name.trim() || initial.name, ...(switched.current ? { enabled } : {}), graph: graph() }),
    }).catch(() => null);
    setSaving(false);
    if (!res?.ok) { failed((await res?.json().catch(() => null))?.error ?? "Couldn't save the flow"); return false; }
    const saved = await res.json().catch(() => null) as { enabled?: boolean } | null;
    if (edits.current === sent) {
      setDirty(false);
      switched.current = false;
      if (saved?.enabled !== undefined) setEnabled(saved.enabled);
    }
    if (!quiet) toast.success("Flow saved");
    return true;
  }

  async function test() {
    if (dirty && !await save(true)) return;
    setTesting(true);
    setTested(null);
    const res = await fetch(`/api/automations/flows/${initial.id}/run`, { method: "POST" }).catch(() => null);
    const json = await res?.json().catch(() => null) as { result?: FlowRun["result"] | "running"; detail?: string } | null;
    setTesting(false);
    if (!res?.ok || !json?.result) { failed("The flow couldn't be started"); return; }
    setTested({ result: json.result, detail: json.detail ?? "" });
    await readRuns();
  }

  // A copy of the flow as it is on the canvas; this one is saved first, as by Test
  async function duplicateThis() {
    if (dirty && !await save(true)) return;
    setCopying(true);
    const number = await duplicateFlow({ name: name.trim() || initial.name, graph: graph() }, catalog?.flows.map(f => f.name) ?? []);
    setCopying(false);
    if (number) router.push(`/flows/${number}`);
  }

  async function readRuns() {
    const r = await fetch(`/api/automations/flows/${initial.id}/runs`, { cache: "no-store" }).then(x => x.ok ? x.json() : null).catch(() => null) as { runs?: FlowRun[] } | null;
    if (r?.runs) setRuns(r.runs);
  }

  async function removeFlow() {
    setDeleting(true);
    const res = await fetch(`/api/automations/flows/${initial.id}`, { method: "DELETE" }).catch(() => null);
    if (res?.ok) await readPage("flows");
    setDeleting(false);
    if (!res?.ok) { failed("Couldn't delete the flow"); return; }
    toast.success(`Deleted ${name}`);
    setDirty(false);
    router.push("/flows");
  }

  const back = () => {
    if (dirty && !leaveAnyway()) return;
    setDirty(false);
    router.push("/flows");
  };

  // The variables this flow's own cards name can be chosen before it is saved
  const offered = useMemo(() => catalog && { ...catalog, variables: [...catalog.variables, ...variablesIn(nodes.filter(n => n.id !== editing).map(n => n.data)).filter(v => !catalog.variables.some(x => x.name.toLowerCase() === v.name.toLowerCase())).map(v => ({ ...v, value: "" }))] }, [catalog, nodes, editing]);
  const settings = selected && (
    <CardSettings key={selected.id} type={selected.data.type} params={selected.data.params} catalog={offered} flowId={initial.id} flowName={name} onGroup={g => setCatalog(c => c && { ...c, groups: [...c.groups.filter(x => x.id !== g.id), g] })}
      onChange={p => updateParams(selected.id, p)} onDuplicate={() => duplicate([selected.id])} onDelete={() => remove([selected.id])} />
  );
  // AI and Runs are icons where the page (narrower beside the chat) hasn't the width for their names
  const headerIcon = "@max-[48rem]:h-9 @max-[48rem]:w-9 @max-[48rem]:px-0 max-md:h-9 max-md:w-9 max-md:px-0";   // max-md too: Button has its own sizes there
  const headerWord = "@max-[48rem]:hidden", spaced = "h-4 w-4 @min-[48rem]:mr-1.5";

  return (
    <CatalogContext.Provider value={catalog}>
    <EditingContext.Provider value={editing}>
    <WayContext.Provider value={way}>
    <div className={CHAT_AND_PAGE}>
    {wide && chatOpen && <AiChat chat={chat} className={CHAT_SIDE} />}
    <div className={cn(pagePanel, "@container flex h-[calc(100dvh-8.75rem-env(safe-area-inset-top))] flex-col max-md:min-h-[24rem]")}>
      {/* One line: Back, name with its switch (as on its card), AI, Runs, Test, Save, and the rest behind More (phones: AI and Runs as icons; the shell's back button is in the title bar) */}
      <div className="flex flex-wrap items-center gap-2 px-4 pt-1 pb-3 md:px-8 md:pt-6">
        <Button variant="outline" onClick={back} className="max-md:hidden"><ArrowLeft className="h-4 w-4 mr-1.5" />Back</Button>
        <div className="relative min-w-0 flex-1 basis-40 max-sm:basis-full md:max-w-[24rem]">
          <Input aria-label="Flow name" value={name} maxLength={100} onChange={e => { setName(e.target.value); edited(); }}
            className="h-9 border-transparent bg-transparent pl-3 pr-14 text-lg max-md:pr-20 font-semibold shadow-none hover:border-edge focus-visible:border-edge" />
          <Switch checked={enabled} onCheckedChange={v => { switched.current = true; setEnabled(v); edited(); }} aria-label="Flow on" title={enabled ? "On" : "Off"} className="absolute right-2.5 top-1/2 -translate-y-1/2" />
        </div>
        <div className="ml-auto flex shrink-0 items-center gap-2">
          {ais.length > 0 && <Button variant="outline" onClick={() => { setChatOpen(o => !o); if (wide) refit(); }} aria-label="AI" aria-pressed={chatOpen} className={cn(headerIcon, chatOpen && "bg-accent")}><Sparkles className={cn("text-brand", spaced)} /><span className={headerWord}>AI</span></Button>}
          <Button variant="outline" onClick={() => { setRunsShown(x => ({ ...x, page: 1 })); setRunsOpen(true); readRuns(); }} aria-label="Runs" className={headerIcon}><History className={spaced} /><span className={headerWord}>Runs</span></Button>
          <Button variant="outline" onClick={test} loading={testing} className="max-md:h-9 max-md:px-3"><Play className="mr-1.5 h-4 w-4" />Test</Button>
          <Button onClick={() => save()} loading={saving} disabled={!dirty} className="max-md:h-9 max-md:px-3"><Save className="mr-1.5 h-4 w-4" />Save</Button>
          <MoreMenu of={name} loading={copying} items={[{ label: "Duplicate", icon: Copy, onSelect: duplicateThis }, { label: "Delete", icon: Trash2, onSelect: () => setRemoving(true), bad: true }]} />
        </div>
      </div>

      <ConfirmDialog open={removing} onOpenChange={setRemoving} title={`Delete ${name}?`} description="Its cards and runs are deleted. This can't be undone." action="Delete Flow" busy={deleting} onConfirm={removeFlow} />

      {tested && <TestResult {...tested} onClose={() => setTested(null)} />}

      <div ref={canvas} className="relative min-h-0 flex-1 border-t border-edge bg-muted/30"
        // A card reached with Tab opens like a pressed one
        onKeyDownCapture={e => { const card = e.target as HTMLElement; if ((e.key === "Enter" || e.key === " ") && card.classList.contains("react-flow__node") && card.dataset.id) select(card.dataset.id); }}
        onPointerUpCapture={e => { if ((e.target as HTMLElement).classList.contains("react-flow__pane") && !moved.current) deselect(); }}
        onPointerDownCapture={e => { start.current = { x: e.clientX, y: e.clientY }; moved.current = false; }}
        onPointerMoveCapture={e => { if (Math.hypot(e.clientX - start.current.x, e.clientY - start.current.y) > 6) moved.current = true; }}>
        <ReactFlow<CardNode, Edge>
          // Its own background is black in dark mode: the panel stays the same behind it. No frame over the cards picked: each
          // of them can still be pressed
          className={cn("[--xy-background-color:transparent] [&_.react-flow__nodesselection]:hidden", !seen && "[&_.react-flow__viewport]:opacity-0")}
          nodes={shown} edges={edges} nodeTypes={NODE_TYPES} edgeTypes={EDGE_TYPES}
          onNodesChange={onNodesChange} onEdgesChange={onEdgesChange}
          onNodeClick={(e, n) => { if (selecting || e.ctrlKey || e.metaKey || e.shiftKey) deselect(); else select(n.id); }}
          snapToGrid snapGrid={SNAP}
          selectionOnDrag={selecting} panOnDrag={selecting ? PAN_SELECTING : true} selectionMode={SelectionMode.Partial} multiSelectionKeyCode={selecting ? null : MULTI_KEYS}
          onSelectionStart={deselect}
          onConnect={onConnect} isValidConnection={isValidConnection}
          deleteKeyCode={["Backspace", "Delete"]}
          fitView fitViewOptions={fitOptions} minZoom={0.25} maxZoom={1.5}
          proOptions={{ hideAttribution: true }}
        >
          <TaskFrames frames={frames} />
          <Background variant={BackgroundVariant.Dots} gap={GRID} size={1.5} />
          <Controls showInteractive={false} position="bottom-right" />
          <Panel position="bottom-left" className="flex flex-wrap items-center gap-2">
            {many ? (
              <>
                <span className="ui-float rounded-full bg-popover px-3 py-1.5 text-sm shadow-md" role="status">{picked.length ? `${picked.length} card${picked.length === 1 ? "" : "s"}` : "Press the cards"}</span>
                <Button variant="outline" onClick={() => duplicate(picked)} disabled={!picked.length} aria-label="Duplicate" title="Duplicate" className={cn("rounded-full shadow-md", floating)}><Copy className="h-4 w-4 sm:mr-1.5" /><span className="max-sm:hidden">Duplicate</span></Button>
                <Button variant="outline" onClick={() => remove(picked)} disabled={!picked.length} aria-label="Remove" title="Remove" className={cn("rounded-full text-destructive shadow-md hover:text-destructive", floating)}><Trash2 className="h-4 w-4 sm:mr-1.5" /><span className="max-sm:hidden">Remove</span></Button>
                <Button onClick={unpick} className="rounded-full shadow-md">Done</Button>
              </>
            ) : (
              <>
                <Button onClick={() => setPicking(true)} className="rounded-full shadow-md"><Plus className="h-4 w-4 mr-1.5" />Add Card</Button>
                {nodes.length > 1 && (
                  <>
                    <Button variant="outline" onClick={() => { deselect(); updateNodes(list => list.map(n => n.selected ? { ...n, selected: false } : n)); setSelecting(true); }} aria-label="Select" title="Select several cards" className={cn("rounded-full shadow-md", floating)}><SquareDashedMousePointer className="h-4 w-4 sm:mr-1.5" /><span className="max-sm:hidden">Select</span></Button>
                    <Button variant="outline" onClick={tidy} aria-label="Tidy Up" title="Line up all the cards" className={cn("rounded-full shadow-md", floating)}><LayoutGrid className="h-4 w-4 sm:mr-1.5" /><span className="max-sm:hidden">Tidy Up</span></Button>
                  </>
                )}
              </>
            )}
          </Panel>
          {!nodes.length && (
            <Panel position="top-center"><p className="ui-float rounded-md bg-popover px-3 py-1.5 text-sm text-muted-foreground shadow-xs">Add a When card to start.</p></Panel>
          )}
        </ReactFlow>

        {/* Wide screens: the selected card's settings beside the canvas */}
        {wide && selected && (
          <aside className="ui-float absolute inset-y-0 right-0 z-10 w-[min(22rem,100%)] overflow-y-auto border-l border-edge bg-popover p-4 shadow-lg">
            <button type="button" onClick={deselect} aria-label="Close" className="absolute right-3 top-3 rounded-md p-1 text-muted-foreground hover:bg-accent hover:text-foreground"><X className="h-4 w-4" /></button>
            {settings}
          </aside>
        )}
      </div>

      {/* Phones and narrow windows: the chat as a sheet; the cards appear on the canvas behind it */}
      <ChatSheet open={!wide && chatOpen} onOpenChange={setChatOpen} chat={chat} hint={FLOW_HINT} />

      {/* Phones and narrow windows: the settings as a sheet */}
      <Dialog open={!wide && !!selected} onOpenChange={o => { if (!o) deselect(); }}>
        <DialogContent>
          <DialogHeader className="sr-only"><DialogTitle>Card settings</DialogTitle><DialogDescription>What the card does</DialogDescription></DialogHeader>
          {settings}
          <DialogFooter><Button onClick={deselect}>Done</Button></DialogFooter>
        </DialogContent>
      </Dialog>

      {picking && <AddCard catalog={catalog} first={nodes.some(n => kindOf(n.data.type) === "when") ? "then" : "when"} onAdd={add} onClose={() => setPicking(false)}
        joined={selected ? `Joined after “${CARD_TYPES[selected.data.type].label}”${wayOut(selected)?.label ? `, from “${wayOut(selected)!.label}”` : ""}. A When card stands on its own.` : null} />}

      <Dialog open={runsOpen} onOpenChange={setRunsOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Runs</DialogTitle>
            <DialogDescription>{runs.length > 1 ? `The last ${runs.length} runs of ${name}, newest first.` : runs.length ? `The last run of ${name}.` : name}</DialogDescription>
          </DialogHeader>
          <div className="flex max-h-[60dvh] flex-col gap-2 overflow-y-auto">
            {runs.length ? runs.slice((runsShown.page - 1) * runsShown.size, runsShown.page * runsShown.size).map(r => (
              <div key={r.id} className="rounded-lg border border-edge px-3 py-2">
                <div className="flex items-center gap-2 text-sm">
                  <span className={cn("rounded-full px-2 py-0.5 text-xs font-medium", r.result === "ok" ? "bg-success/15 text-success" : r.result === "failed" ? "bg-destructive/15 text-destructive" : "bg-muted text-muted-foreground")}>
                    {r.result === "ok" ? "Done" : r.result === "failed" ? "Failed" : "Stopped"}
                  </span>
                  <span className="min-w-0 flex-1 wrap-break-word font-medium">{r.trigger}</span>
                  <span className="shrink-0 text-xs text-muted-foreground">{formatRecent(r.at)}</span>
                </div>
                <p className="mt-1 whitespace-pre-line text-xs text-muted-foreground wrap-anywhere">{r.detail}</p>
              </div>
            )) : <p className="text-sm text-muted-foreground">It hasn&apos;t run yet. Test runs it now.</p>}
          </div>
          {runs.length > RUN_SIZES[0] && (
            <Pagination sizes={RUN_SIZES} page={runsShown.page} pages={runPages} pageSize={runsShown.size}
              onPage={page => setRunsShown(x => ({ ...x, page }))} onPageSize={size => setRunsShown({ page: 1, size })} />
          )}
          <DialogFooter>
            <Button onClick={() => setRunsOpen(false)}>Close</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
    </div>
    </WayContext.Provider>
    </EditingContext.Provider>
    </CatalogContext.Provider>
  );
}

// What Test did, step by step, above the canvas until it is closed: a toast was gone before it was read
const RESULTS = {
  ok: { icon: CircleCheck, tone: "text-success", title: "Test done" },
  failed: { icon: TriangleAlert, tone: "text-destructive", title: "Test failed" },
  stopped: { icon: CircleSlash, tone: "text-warning", title: "Nothing was done" },
  running: { icon: Play, tone: "text-brand", title: "Still running" },
};
function TestResult({ result, detail, onClose }: { result: keyof typeof RESULTS; detail: string; onClose: () => void }) {
  const { icon: Icon, tone, title } = RESULTS[result];
  return (
    <div role="status" className="flex items-start gap-2 border-t border-edge px-4 py-2 text-sm md:px-8">
      <Icon className={cn("mt-0.5 h-4 w-4 shrink-0", tone)} />
      <p className="max-h-[20dvh] min-w-0 flex-1 overflow-y-auto wrap-anywhere"><span className="mr-2 font-medium">{title}</span><span className="text-muted-foreground">{result === "running" ? "It goes on by itself. Runs shows how it went when it is done." : detail.split("\n").join(" · ")}</span></p>
      <button type="button" onClick={onClose} aria-label="Close" className="shrink-0 rounded-md p-0.5 text-muted-foreground hover:bg-accent hover:text-foreground"><X className="h-4 w-4" /></button>
    </div>
  );
}
