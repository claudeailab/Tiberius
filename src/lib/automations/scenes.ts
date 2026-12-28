import { asc, eq } from "drizzle-orm";
import { deleteTalk } from "@/lib/ai-chat/talks";
import { db } from "@/lib/db";
import { scenes } from "@/lib/db/schema";
import { numberOf, withNumbers } from "@/lib/numbers";
import { getIntegration } from "@/lib/integrations/store";
import { acKey, isAcKey } from "@/lib/integrations/ac";
import { mediaKey } from "@/lib/integrations/media";
import { controlDevice } from "@/lib/integrations/control";
import { sceneActions, type Scene, type SceneAction } from "./scene-types";

const toScene = (r: typeof scenes.$inferSelect & { number: number }): Scene => {
  const parsed = sceneActions.safeParse(JSON.parse(r.actions));
  return { id: r.id, number: r.number, name: r.name, icon: r.icon, actions: parsed.success ? parsed.data : [] };
};

export async function listScenes(): Promise<Scene[]> {
  return withNumbers(await db.select().from(scenes).orderBy(asc(scenes.name))).map(toScene);
}

export async function getScene(id: number): Promise<Scene | null> {
  const [r] = await db.select().from(scenes).where(eq(scenes.id, id));
  return r ? toScene({ ...r, number: await numberOf(scenes, id) }) : null;
}

export async function saveScene(id: number | null, data: { name: string; icon: string; actions: SceneAction[] }) {
  const row = { name: data.name, icon: data.icon, actions: JSON.stringify(data.actions), updatedAt: new Date() };
  if (id) { await db.update(scenes).set(row).where(eq(scenes.id, id)); return id; }
  const [res] = await db.insert(scenes).values(row);
  return res.insertId;
}

export async function deleteScene(id: number) {
  await db.delete(scenes).where(eq(scenes.id, id));
  await deleteTalk("scene", id);
}

const SOURCE = mediaKey("source");
// Sets every device in the scene at once (one device's actions in order, but where it plays first: a volume is for the speakers chosen); by: who started it ("Scene: Movie by …").
// Answers what failed, in plain words
export async function runScene(scene: Pick<Scene, "actions">, by: string, ip?: string): Promise<string[]> {
  const perDevice = new Map<string, SceneAction[]>();
  for (const a of scene.actions) perDevice.set(`${a.integrationId}:${a.deviceId}`, [...perDevice.get(`${a.integrationId}:${a.deviceId}`) ?? [], a]);
  const failed: string[] = [];
  await Promise.all([...perDevice.values()].map(async list => {
    const i = await getIntegration(list[0].integrationId);
    // An air conditioner that is to be off isn't told a temperature first: that would turn it on
    const off = list.some(a => a.key === acKey("power") && a.value === false);
    for (const a of list.filter(a => !off || !isAcKey(a.key) || a.key === acKey("power")).sort((a, b) => Number(b.key === SOURCE) - Number(a.key === SOURCE))) {
      if (!i) { failed.push(`${a.deviceName}: its integration was removed`); return; }
      try { await controlDevice(i, a, by, ip); } catch (err) { failed.push(`${a.deviceName}: ${(err as Error).message}`); }
    }
  }));
  return failed;
}
