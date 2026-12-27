import { headers } from "next/headers";

// The page is opened in the iPhone app (inApp() in iphone-app.ts says it in the browser)
export const fromApp = async () => ((await headers()).get("user-agent") ?? "").includes("TiberiusApp/");
