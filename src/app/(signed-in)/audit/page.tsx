import { requireAccess } from "@/lib/auth";
import { AuditLog } from "@/components/configuration/AuditLog";

export default async function Page() {
  await requireAccess("audit");
  return <AuditLog />;
}
