// A home in 3D that came without its pictures, as in an exported file: this browser draws them from the home, sends them and saves
import type { Imported } from "@/lib/transfer/file";
import { sendPicture } from "./pictures";
import { DRAWING } from "./types";

export async function redraw({ id, name, version, plan, lamps }: Imported["undrawn"][number]) {
  if (!plan.home) return;
  const url = `/api/management/floorplans/${id}`, { drawHome } = await import("./draw-home"), drawing = drawHome(plan.home);
  try {
    const { blob, ratio } = await drawing.picture(), next = { ...plan, imageId: await sendPicture(url, blob), ratio, undrawn: undefined, drawing: DRAWING, items: [...plan.items] };
    for (const [n, i] of next.items.entries()) if (lamps.includes(i.id)) next.items[n] = { ...i, drawn: await sendPicture(url, (await drawing.lamp(i)).blob, "light") };
    const res = await fetch(url, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name, version, plan: next }) });
    // 409: its own page was opened meanwhile, and drew it
    if (!res.ok && res.status !== 409) throw new Error("Not saved");
  } finally { drawing.close(); }
}
