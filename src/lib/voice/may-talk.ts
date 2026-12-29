import type { Need } from "@/lib/permissions";

// Who has a chat on one of their pages, and so may talk in it
export const HAS_CHAT: Need[] = ["chat", "flows:edit", "scenes:edit", "dashboards:edit", "floorplans:edit", "devices"];
