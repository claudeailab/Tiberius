import { z } from "zod";
import { ACCESS_SECTIONS, type Access } from "./permissions";

// What a form sends: a level for each section that is on. A section that is only on or off is always whole
export const accessInput = z.object(Object.fromEntries(ACCESS_SECTIONS.flatMap(s => s.items).map(i => [i.key, (i.whole ? z.literal("edit") : z.enum(["use", "edit"])).optional()])))
  .strict().transform(a => a as Access);
