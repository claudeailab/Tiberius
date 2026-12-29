import { devices } from "./hub";
import { listIntegrations, summarize } from "./store";
import type { IntegrationSummary } from "./types";

// For the Integrations page: with its only device, which its card opens
export async function listed(): Promise<IntegrationSummary[]> {
  return (await listIntegrations()).map(i => {
    const found = devices(i.id)?.devices ?? [];
    return { ...summarize(i), ...(found.length === 1 ? { onlyDevice: found[0].id } : {}) };
  });
}
