// What's New feed: one entry for each subject. More of the same goes into the entry there is (with today's date, moved to the
// end); only something new gets its own, with screenshots at public/whats-new/{image}-light.webp and -dark.webp
// (captured with references/whats-new-shots.mjs). New ones go at the end: the page shows the last first.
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
    date: "2026-12-21",
    title: "Areas",
    description: "Areas are the rooms of your home. Put each device in its room, from the room's page or the device's, and see at a glance what is on or open in each. Devices can be filtered by area.",
    image: "areas",
  },
  {
    date: "2026-12-22",
    title: "Scenes and Zones",
    description: "A scene sets several devices at once with one press. Zones are places on a map, such as Home and Office, for sunrise and sunset in flows and for knowing who is where. Type an address and pick it from the suggestions.",
    image: "scenes-zones",
  },
  {
    date: "2026-12-24",
    title: "Weather",
    description: "Add Weather in Integrations, no account needed: temperature, rain, wind, UV, sunrise and sunset at Home, and the next seven days. Flows can use every value, such as rain above 60%.",
    image: "weather",
  },
  {
    date: "2026-12-24",
    title: "MQTT",
    description: "Connect your MQTT broker and everything that announces itself there appears, from Zigbee2MQTT to ESPHome. Flows have two cards for it: when a message arrives, and send a message.",
    image: "mqtt",
  },
  {
    date: "2026-12-24",
    title: "Matter devices, Thread too",
    description: "Add Matter in Integrations, then each device: add it to Apple Home with the QR code on it, turn on its pairing mode in the Home app and type the code it shows here. It stays in Apple Home too. Thread sensors reach Tiberius through a HomePod mini or an Apple TV, on your own network.",
    image: "matter",
  },
  {
    date: "2026-12-24",
    title: "Your vacuum, with its map",
    description: "A Roborock vacuum's page shows the map it made: the rooms with their names, the path it cleaned, no-go areas, the dock and where it is now. Start, pause, stop or send it to its dock, there and on a dashboard.",
    image: "vacuum-map",
  },
  {
    date: "2026-12-24",
    title: "Home: your rooms, live",
    description: "Home shows the weather, how many lights are on, the power in use and anything that needs a look, then a card for each area with its devices. Switch things in place or press a scene. Each person can choose one of the dashboards as their Home instead.",
    image: "home",
  },
  {
    date: "2026-12-24",
    title: "People: who is where",
    description: "People shows everyone signed in from a phone on the map. Flows can start when someone arrives or leaves, and dashboards have cards for who is home. Only the last place is kept.",
    image: "people-cards",
  },
  {
    date: "2026-12-24",
    title: "Gauges and graphs",
    description: "A gauge fills up to its value and a graph draws itself, then both glide to each new one. Choose a gauge's colours: whether low or high is bad, and where yellow and red start.",
    image: "gauge-colours",
  },
  {
    date: "2026-12-24",
    title: "Dashboards from your devices",
    description: "Press Add cards, choose a device and then its cards, drawn with its values now. Drag them into place, make them any size, and combine what is on them: sliders, buttons, graphs, gauges, cameras, maps, music and more. The time and the weather come in nine looks each. The screen on the wall looks the same as in the editor.",
    image: "dashboard-editor",
  },
  {
    date: "2026-12-25",
    title: "UniFi",
    description: "A UniFi console becomes devices: the internet connection, access points, switches with power for each port, and Wi-Fi networks to turn on or off. Its phones, computers and TVs have a tab of their own: start a flow when one connects or leaves, or block it.",
    image: "unifi",
  },
  {
    date: "2026-12-25",
    title: "Page buttons that tell you what is on",
    description: "Each page button of a dashboard shows, with a number, what is going on there: lights, outlets, open blinds, and in red what needs you, such as a door left open. Choose what counts, their size and place, or leave them out and swipe.",
    image: "page-notices",
  },
  {
    date: "2026-12-25",
    title: "Shelly Wall Display",
    description: "The display's page shows its screen: tap and swipe on the picture and the display does the same. Its brightness, volume, radio and side buttons are there too. It can also show one of your dashboards.",
    image: "wall-display",
  },
  {
    date: "2026-12-26",
    title: "Make it look your way",
    description: "Pick a style of glass, light or dark, and a pair of colours, then choose how calm, moving or round it looks. Everything shows at once and is the same wherever you sign in. The sliders are under Fine-tune.",
    image: "themes-simple",
  },
  {
    date: "2026-12-26",
    title: "Your devices on a picture of your home",
    description: "Give a floorplan your own picture and drag your devices to where they are. Press a light and its room lights up; blinds, cameras, vacuums and players open their controls. Make one for each floor or the garden, and put them on dashboards.",
    image: "floorplan",
  },
  {
    date: "2026-12-27",
    title: "Your home in 3D, by asking",
    description: "Give a floorplan a sketch of your home, or describe it, and the AI turns it into a furnished home in 3D. Ask for anything different, from a spiral staircase to a rug with your own pattern. It needs Anthropic, OpenAI or DeepSeek in Integrations.",
    image: "floorplan-3d",
  },
  {
    date: "2026-12-28",
    title: "Talk to your home",
    description: "Press the microphone and say what you want: switch devices, build flows and scenes, play music, ask what happened or search the internet. It remembers what you told it, and asks only before something critical, such as opening a door. It needs a paid ChatGPT plan, or Anthropic, OpenAI or DeepSeek with ElevenLabs or OpenAI Voice.",
    image: "voice-anything",
  },
  {
    date: "2026-12-28",
    title: "Talk to a speaker in the room",
    description: "A speaker with a microphone in ESPHome, such as an Echo Dot with other software, listens for its wake word, does what you ask and answers aloud. With Conversation on, you just keep talking. Its page keeps all that was said, and you can type there too. It needs OpenAI Voice or ElevenLabs, and Anthropic, OpenAI or DeepSeek.",
    image: "speaker-chat",
  },
  {
    date: "2026-12-28",
    title: "Set it up from docker-compose.yml",
    description: "A new installation can start with its integrations and zones in place: set them as variables, such as TIBERIUS_SHELLY_ENABLED=true. The documentation explains every one.",
    image: "compose-integrations",
  },
  {
    date: "2026-12-28",
    title: "Export and import",
    description: "Backup, in Settings, saves your dashboards, floorplans, flows, scenes, areas and zones in one file. Open it on another installation, choose what to import, and it finds the same devices there. The file has no passwords or tokens.",
    image: "export-import",
  },
  {
    date: "2026-12-28",
    title: "Infrared remotes and air conditioners",
    description: "The remotes on a Shelly IR Controller or a Tuya infrared hub are devices in Tiberius. An air conditioner gets a real one, with a dial, modes and fan: on a Shelly, learn a single button and Tiberius knows the rest, for 80 brands. Flows, scenes and voice can say “22 degrees, cool”.",
    image: "ac",
  },
  {
    date: "2026-12-28",
    title: "Spotify",
    description: "See what plays, search for a song, artist, album or playlist, and choose where it plays, on its page and on dashboards. Players you never use can be removed from the list.",
    image: "spotify-search",
  },
  {
    date: "2026-12-28",
    title: "Dashboards on any screen",
    description: "Each dashboard has two links to copy with one press: Local opens it on a wall screen at home without signing in, Public from anywhere after signing in.",
    image: "dashboard-links",
  },
  {
    date: "2026-12-28",
    title: "Stream Deck buttons",
    description: "Bitfocus Companion now connects to Tiberius: its buttons turn on lights, move blinds, set the air conditioner and start scenes and flows, and light up with what is really on. Add it under Integrations, then use Companion's own Home Assistant connection. Nothing else to install.",
    image: "companion",
  },
  {
    date: "2026-12-28",
    title: "A page for each device",
    description: "Each device has its controls, a history of every change and everything it reports. What has no place of its own is under Everything else it reports, with anything that couldn't be read and why. Devices lists them all, with a search and filters.",
    image: "device-report",
  },
  {
    date: "2026-12-29",
    title: "Choose what each person may do",
    description: "For everyone you add, choose section by section: off, use or edit. Start from a type such as Family, Guest or Installer. Groups can give access too, also those from Entra ID. Under Configuration, Security.",
    image: "access",
  },
  {
    date: "2026-12-29",
    title: "Everything you can connect",
    description: "Add Integration shows everything Tiberius connects to: devices, cameras, music, weather and AI, with a search. Each integration is one card, and can have several accounts.",
    image: "add-integration",
  },
  {
    date: "2026-12-29",
    title: "Local first, and always up to date",
    description: "Devices are reached on your own network where they allow it, and through the cloud only when they don't answer there. Each says how: Local, Cloud, Bluetooth, Zigbee or Infrared. Pages open at once with what is known and change as things happen. A small dot marks a device that is still being read.",
    image: "local-first",
  },
  {
    date: "2026-12-29",
    title: "Cameras, live at once",
    description: "Reolink, Frigate, Tuya, or any camera with an RTSP address. Tiberius keeps the video of those on your network open, so it shows at once: Show at once, on a camera's page, turns that off. Press the picture for a large window, and zoom with Ctrl and scroll or a pinch.",
    image: "camera-ready",
  },
  {
    date: "2026-12-29",
    title: "Spotify on HomePods and Echo Dots",
    description: "A HomePod shows what plays on it and is a speaker for Spotify, with your free Soloist key: press Connect, and choose it once in the Spotify app. Tick an Echo Dot too, and both play the same at the same moment. After a restart the music goes on where it was.",
    image: "together",
  },
  {
    date: "2026-12-29",
    title: "The AI remembers how you like it",
    description: "Tell the AI in a flow, a scene or a dashboard how you like things done, with always or never, and it follows that in every new one too. Memory, in Automations → Configure, lists what it remembers and where it counts: change it, delete it or add your own. It can also look at another flow when you say to do it like there. It needs Anthropic, OpenAI or DeepSeek in Integrations.",
    image: "memory",
  },
  {
    date: "2026-12-29",
    title: "The iPhone app notifies you",
    description: "At home or away, without an HTTPS address, and encrypted for your iPhone alone. Choose what you are told in the app, or let a flow send it, to everyone or only to who you choose: AI can write the message from what happened, which needs Anthropic, OpenAI or DeepSeek in Integrations. A second home with Tiberius fits in the same app.",
    image: "notifications-app",
  },
  {
    date: "2026-12-29",
    title: "Chat: ask for anything",
    description: "Automations has a Chat that manages the whole system, with as many chats as you like, side by side: it checks everything, finds flows that work against each other, updates firmware, and changes what you ask. The chats in flows, scenes, dashboards and floorplans can do the same. In every chat you can dictate, and see your words as you say them, or have a spoken conversation about anything, with ChatGPT's own voice if you have a paid ChatGPT plan. It asks only before something critical. It needs Anthropic, OpenAI or DeepSeek in Integrations. Dictation needs ElevenLabs or OpenAI Voice, a conversation one of these or the ChatGPT plan.",
    image: "chat",
  },
  {
    date: "2026-12-30",
    title: "Notifications in one place",
    description: "The bell shows what needs a look: leaks and low batteries, devices and integrations that stopped answering, flows that failed, new firmware and a new Tiberius. Press one to see how often it happened and what you can do: mark it as read, check again, run the flow again, update every device at once, put it off, or let the Chat find out why, which needs Anthropic, OpenAI or DeepSeek. History keeps the last 30 days.",
    image: "notices",
  },
  {
    date: "2026-12-30",
    title: "Text messages and web requests",
    description: "Two new integrations. SMS.to sends a text message to any phone: from a flow, by hand, or when you ask the AI, which needs Anthropic, OpenAI or DeepSeek in Integrations. SMS.to charges for each message. REST sends HTTP and HTTPS requests to any service or device with an API: each request becomes a button for scenes, dashboards and voice, and a flow can use what it answers.",
    image: "messages",
  },
  {
    date: "2026-12-30",
    title: "Claude, ChatGPT and DeepSeek",
    description: "Use your own Claude or ChatGPT plan, without a key, or DeepSeek with a key, paid by use. Each works everywhere Tiberius uses AI: the chats, flows, scenes, dashboards, floorplans, notifications, voice and speakers. Choose the model, how much effort it puts in, and who answers where.",
    image: "ai-integrations",
  },
  {
    date: "2026-12-31",
    title: "Build by asking",
    description: "Press AI in a flow, a scene or a dashboard and say what you want: it makes it from your own devices, with everything a card can do. A flow can also ask the AI while it runs: is there a parcel at the door? Or let it act, except on doors, gates and locks. It needs Anthropic, OpenAI or DeepSeek in Integrations.",
    image: "flow-ai",
  },
  {
    date: "2026-12-31",
    title: "Configure flows and the AI",
    description: "Configure, under Automations, has what your flows, scenes, dashboards and the AI share: groups of devices, variables, what the AI remembers, which AI answers where, and every instruction Tiberius gives it, word for word. The AI needs Anthropic, OpenAI or DeepSeek in Integrations.",
    image: "ai-instructions",
  },
  {
    date: "2027-01-01",
    title: "Flows",
    description: "Draw automations as cards: when something happens, and your conditions are true, Tiberius controls devices, sets a scene or tells you, also by email or aloud on an Echo with ESPHome. Put devices in a group and control all of them, or only those found on, and put them back as they were. Wait until a door is closed, repeat, choose days and dates, and keep variables such as Guest mode. The cards arrange themselves for each screen, and stay where you drag them. Test runs a flow now, and Runs shows what it did.",
    image: "wait-until",
  },
];
