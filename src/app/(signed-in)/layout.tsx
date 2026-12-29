import { requireUser } from "@/lib/auth";
import { may } from "@/lib/permissions";
import { AccessProvider } from "@/components/AccessProvider";
import AppSidebar from "@/components/AppSidebar";
import { PagesReady } from "@/components/PagesReady";
import { PageScroll } from "@/components/PageScroll";
import { LocationShare } from "@/components/location/LocationShare";
import { AppTouch } from "@/components/iphone/AppTouch";
import { DateTimeProvider } from "@/components/DateTimeProvider";
import { getDateTimePrefs } from "@/lib/datetime-server";
import { headers } from "next/headers";
import { voiceReady } from "@/lib/integrations/elevenlabs";
import { learnAddress } from "@/lib/dashboards/access";

export default async function UserLayout({ children }: { children: React.ReactNode }) {
  const [user, dateTime, voice] = await Promise.all([requireUser(), getDateTimePrefs(), voiceReady()]);
  await learnAddress(await headers());   // for the public links of the dashboards
  return (
    <AccessProvider access={user.access}>
    <div className="flex min-h-screen md:h-dvh md:min-h-0 md:gap-2.5 md:p-2.5">
      <AppSidebar user={user} voice={voice && may(user.access, "devices")} />
      <main className="ui-main min-w-0 flex-1 max-md:overflow-x-clip">
        <DateTimeProvider prefs={dateTime}>{children}</DateTimeProvider>
      </main>
      <PagesReady />
      <PageScroll />
      <LocationShare />
      <AppTouch />
    </div>
    </AccessProvider>
  );
}
