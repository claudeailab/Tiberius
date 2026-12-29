import { requireUser } from "@/lib/auth";
import { may } from "@/lib/permissions";
import { AccessProvider } from "@/components/AccessProvider";
import { VoiceProvider } from "@/components/voice/Dictate";
import AppSidebar from "@/components/AppSidebar";
import { PagesReady } from "@/components/PagesReady";
import { PageScroll } from "@/components/PageScroll";
import { LocationShare } from "@/components/location/LocationShare";
import { AppTouch } from "@/components/iphone/AppTouch";
import { DateTimeProvider } from "@/components/DateTimeProvider";
import { getDateTimePrefs } from "@/lib/datetime-server";
import { headers } from "next/headers";
import { voices } from "@/lib/integrations/speech";
import { connectedAis } from "@/lib/integrations/ai";
import { learnAddress } from "@/lib/dashboards/access";

export default async function UserLayout({ children }: { children: React.ReactNode }) {
  const [user, dateTime, voice, ais] = await Promise.all([requireUser(), getDateTimePrefs(), voices(), connectedAis()]);
  await learnAddress(await headers());   // for the public links of the dashboards
  return (
    <AccessProvider access={user.access}>
    <VoiceProvider voices={voice}>
    <div className="flex min-h-screen md:h-dvh md:min-h-0 md:gap-2.5 md:p-2.5">
      <AppSidebar user={user} voice={!!voice.talks && ais.length > 0 && may(user.access, "devices")} />
      <main className="ui-main min-w-0 flex-1 max-md:overflow-x-clip">
        <DateTimeProvider prefs={dateTime}>{children}</DateTimeProvider>
      </main>
      <PagesReady />
      <PageScroll />
      <LocationShare />
      <AppTouch />
    </div>
    </VoiceProvider>
    </AccessProvider>
  );
}
