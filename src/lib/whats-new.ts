// What's New feed: one entry for each subject. More of the same goes into the entry there is (with today's date, moved to the
// end); only something new gets its own, with screenshots at public/whats-new/{image}-light.webp and -dark.webp
// (captured with references/whats-new-shots.mjs). New ones go at the end: the page shows the last first.
// Short and simple: a plain title and one to four short sentences (tests/whats-new.test.ts). How it works in detail is in the documentation.
// Only what Tiberius does, as it is now, in general words: no real names, places or products of someone's home, no history.
export interface WhatsNewEntry {
  date: string; // YYYY-MM-DD
  title: string;
  description: string;
  image: string;
}

// The What's New page size remembered on this device (read by the server page, so it lives here and not in the client list)
export const WHATS_NEW_SIZE_COOKIE = "whats-new-page-size";

export const WHATS_NEW: WhatsNewEntry[] = [
  {
    date: "2026-12-22",
    title: "Scenes",
    description: "Set several devices at once with one press, such as Movie night.",
    image: "scenes",
  },
  {
    date: "2026-12-24",
    title: "Home and areas",
    description: "Put your devices in areas, the rooms of your home. Home shows each room as it is now, and what needs a look.",
    image: "home",
  },
  {
    date: "2026-12-24",
    title: "People and zones",
    description: "See who is where on the map. Flows can start when someone arrives at a zone, such as Home or Office, or leaves it.",
    image: "people-cards",
  },
  {
    date: "2026-12-24",
    title: "Matter and Thread",
    description: "Add a device to Apple Home, turn on its pairing mode there and type the new code in Tiberius. It works in both. Thread devices need a HomePod mini or an Apple TV.",
    image: "matter",
  },
  {
    date: "2026-12-24",
    title: "Your vacuum, with its map",
    description: "See where a Roborock is and where it cleaned. Start it, pause it or send it to its dock.",
    image: "vacuum-map",
  },
  {
    date: "2026-12-25",
    title: "Shelly Wall Display",
    description: "See its screen in Tiberius and tap on it there. It can show one of your dashboards too.",
    image: "wall-display",
  },
  {
    date: "2026-12-26",
    title: "Make it look your way",
    description: "Choose the glass, the colours, and light or dark. It looks the same wherever you sign in.",
    image: "themes-simple",
  },
  {
    date: "2026-12-27",
    title: "Floorplans",
    description: "Put your devices on a picture of your home and press them there. Or send a sketch and the AI makes your home in 3D, which needs a connected AI.",
    image: "floorplan-3d",
  },
  {
    date: "2026-12-28",
    title: "Dashboards",
    description: "Drag cards into place, at any size: lights, cameras, music, gauges and more. Open them on a wall screen with a link. Each page's button shows what is on there.",
    image: "dashboard-editor",
  },
  {
    date: "2026-12-28",
    title: "Talk to your home",
    description: "Press the microphone, or speak to an ESPHome speaker in the room, and say what you want. It needs a connected AI with ElevenLabs or OpenAI Voice. For the microphone button, a paid ChatGPT plan is enough.",
    image: "voice-anything",
  },
  {
    date: "2026-12-28",
    title: "Export and import",
    description: "Save your home's setup in one file and open it on another installation. A new one can also be set up from docker-compose.yml.",
    image: "export-import",
  },
  {
    date: "2026-12-28",
    title: "Air conditioners and remotes",
    description: "Control what has an infrared remote, through Shelly or Tuya. An air conditioner gets a dial, modes and fan.",
    image: "ac",
  },
  {
    date: "2026-12-28",
    title: "Stream Deck buttons",
    description: "Control your home from a Stream Deck with Bitfocus Companion. The buttons light up with what is on.",
    image: "companion",
  },
  {
    date: "2026-12-29",
    title: "A page for each device",
    description: "Its controls, its history and everything it reports. Devices are reached on your own network first, and through the cloud only when needed.",
    image: "device-report",
  },
  {
    date: "2026-12-29",
    title: "Choose what each person may do",
    description: "Off, use or edit, for each section. Start from a type such as Family or Guest.",
    image: "access",
  },
  {
    date: "2026-12-29",
    title: "Cameras, live at once",
    description: "Reolink, Frigate, Tuya or any camera with an RTSP address. Press the picture to make it large, and zoom in.",
    image: "camera-ready",
  },
  {
    date: "2026-12-29",
    title: "Spotify",
    description: "Search, play and choose where. With a free Soloist key, a HomePod and Echo Dots play together.",
    image: "together",
  },
  {
    date: "2026-12-30",
    title: "Everything you can connect",
    description: "Devices, cameras, music and AI, all in one list. Also the weather, UniFi networks, MQTT, text messages with SMS.to, and any service with an API.",
    image: "add-integration",
  },
  {
    date: "2026-12-30",
    title: "Notifications",
    description: "The bell shows what needs a look, and what you can do about it. The iPhone app tells you at home and away.",
    image: "notices",
  },
  {
    date: "2026-12-31",
    title: "Ask the AI for anything",
    description: "Say what you want in the Chat, or press AI in a flow, a scene or a dashboard. It does it, and remembers how you like things. It needs a connected AI.",
    image: "chat",
  },
  {
    date: "2026-12-31",
    title: "Choose your AI",
    description: "Use your Claude or ChatGPT plan, or DeepSeek with a key. Choose which one answers where, and read every instruction it gets, in Automations → Configure.",
    image: "ai-integrations",
  },
  {
    date: "2027-01-01",
    title: "Flows",
    description: "Draw what should happen, and when. Wait, repeat, choose days, and control a whole group at once. Test runs a flow now, and Runs shows what it did.",
    image: "wait-until",
  },
];
