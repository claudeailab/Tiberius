import { opened } from "@/lib/pages";
import { chatPage } from "@/lib/ui-conventions";
import { ChatScreen } from "@/components/chat/ChatScreen";

export default async function Page() {
  return <div className={chatPage}><ChatScreen {...await opened("chat")} /></div>;
}
