import { opened } from "@/lib/pages";
import { HomeScreen } from "@/components/HomeScreen";

export default async function Page() {
  return <HomeScreen {...await opened("home")} />;
}
