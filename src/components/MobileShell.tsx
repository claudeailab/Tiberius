"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { ChevronLeft, Briefcase, CircleUserRound, Mic } from "lucide-react";
import { cn } from "@/lib/utils";
import { BrandMark } from "@/components/BrandMark";
import { WebappBrandText } from "@/components/WebappBrandText";
import { Spinner } from "@/components/ui/spinner";
import { fetchWhole, HOME, NOTICES, PAGE_PARENTS, PAGE_TITLES } from "@/lib/nav";
import { NoticeCount } from "@/components/NoticeCount";
import { useNavPath } from "@/lib/use-nav-path";
import { standalone } from "@/lib/standalone";

interface Tab { href: string; label: string; icon: React.ElementType }

// The status bar takes the page's background colour (theme-color), also when the theme is chosen in the app
function syncThemeColor() {
  // Paint one pixel to turn any CSS colour (oklch, lab…) into the hex every browser accepts in theme-color
  const ctx = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
  if (!ctx) return;
  ctx.fillStyle = getComputedStyle(document.body).backgroundColor;
  ctx.fillRect(0, 0, 1, 1);
  const hex = "#" + [...ctx.getImageData(0, 0, 1, 1).data.slice(0, 3)].map(v => v.toString(16).padStart(2, "0")).join("");
  document.querySelectorAll('meta[name="theme-color"]').forEach(m => m.setAttribute("content", hex));
}

// Pulled down to refresh: for a page that reads its own list (the Audit Log)
export const PULL_REFRESH = "webapp-pull-refresh";

const INTEGRATIONS = "/integrations";

// Whether a finger moving to the right on this already does something there: a slider, a map, a drawing, or a row scrolled to the side
function movesSideways(target: Element, page: Element) {
  if (target === document.activeElement && target.matches("input, textarea")) return true;   // moves the cursor
  for (let el: Element | null = target; el && el !== page; el = el.parentElement) {
    if (el.matches("input[type=range], [role=slider], [draggable=true]")) return true;
    if (el.matches("[data-swipe-row=closed]")) continue;   // moves to the left only
    const style = getComputedStyle(el);
    if (style.touchAction === "none" || style.touchAction.includes("pan-y") || style.touchAction === "pinch-zoom") return true;
    if (el.scrollLeft > 0 && /auto|scroll/.test(style.overflowX)) return true;
  }
  return false;
}

// Phone shell after iOS 26: a title bar that turns to glass once content scrolls under it and shows the page title when
// the large title has scrolled away (with a back button on pages below a tab or a page), and a floating glass tab bar that shrinks
// to the current tab while scrolling down. Pages slide in when going deeper and back when going up; tab switches are
// instant, as on iOS. Hidden from md (globals.css), where the sidebar takes over.
export function MobileShell({ notices, onTalk }: { notices: boolean; onTalk?: () => void }) {
  const path = usePathname();
  const router = useRouter();
  const nav = useNavPath();
  const tabs: Tab[] = [
    HOME,
    { href: "/management", label: "Management", icon: Briefcase },
    { href: "/account", label: "Account", icon: CircleUserRound },
  ];
  // What's New is below Account, Notifications below Home, every other page below Management
  const isTab = tabs.some(t => t.href === path);
  const tab = isTab ? tabs.find(t => t.href === path)!
    : path === "/whats-new" ? tabs[2] : path.startsWith(NOTICES.href) ? tabs[0] : tabs[1];
  // The back button goes one level up: to the page above when it has a title (Security → a person), else to the tab. A device
  // opened from the Integrations page or from an integration goes back there
  const [trail, setTrail] = useState({ path, from: "" });
  const [named, setNamed] = useState<{ path: string; href: string; label: string } | null>(null);
  if (trail.path !== path) setTrail({ path, from: trail.path });
  const up = path.slice(0, path.lastIndexOf("/"));
  const opener = up === "/devices" && trail.from.startsWith(INTEGRATIONS) ? { href: trail.from, label: trail.from === INTEGRATIONS ? PAGE_TITLES[INTEGRATIONS] : "Integration" } : null;
  const above = named?.path === path && named.href ? { href: named.href, label: named.label } : null;   // the page says it (data-up)
  const parent = isTab ? null : opener ?? above ?? PAGE_PARENTS[up] ?? (PAGE_TITLES[up] ? { href: up, label: PAGE_TITLES[up] } : tab);

  const [scrolled, setScrolled] = useState(false);
  const [title, setTitle] = useState<string | null>(null);
  const [minimized, setMinimized] = useState(false);
  const [pull, setPull] = useState(0); // 0–1 while pulling down at the top
  const [refreshing, setRefreshing] = useState(false);
  const lastY = useRef(0);
  const prev = useRef<{ path: string; tab: string } | null>(null);

  // How the new page arrives: push (deeper), pop (back up) or tab (instant). Set before paint so the page's
  // entrance animation (globals.css, [data-nav]) picks it up.
  useLayoutEffect(() => {
    const p = prev.current;
    const list = /^\/integrations\/[a-z]/, one = /^\/integrations\/\d/;   // the accounts of an integration, and one of them
    const deeper = p && (path.startsWith(p.path + "/") || (list.test(p.path) && one.test(path)) || (!isTab && p.path === tab.href));
    const back = p && (p.path.startsWith(path + "/") || (one.test(p.path) && list.test(path)) || (isTab && p.path !== path));
    const nav = !p ? "load" : p.tab !== tab.href ? "tab" : deeper ? "push" : back ? "pop" : "tab";
    document.documentElement.setAttribute("data-nav", nav);
    prev.current = { path, tab: tab.href };
    const main = document.querySelector<HTMLElement>("main");
    if (main) { main.style.translate = ""; main.style.transition = ""; }
  }, [path, tab.href, isTab]);

  useEffect(() => {
    syncThemeColor();
    const observer = new MutationObserver(syncThemeColor);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme", "data-design-theme", "data-glass-dark"] });
    const media = matchMedia("(prefers-color-scheme: dark)");
    media.addEventListener("change", syncThemeColor);
    return () => { observer.disconnect(); media.removeEventListener("change", syncThemeColor); };
  }, []);

  useEffect(() => {
    let frame = 0;
    const update = () => {
      frame = 0;
      const y = window.scrollY;
      setScrolled(y > 0);
      // The page's large title (PageHeader) has gone under the bar → show it in the bar
      const heading = document.querySelector<HTMLElement>("main .ui-page-title");
      const bar = document.querySelector<HTMLElement>("[data-mobile-bar]");
      setTitle(heading && bar && heading.getBoundingClientRect().bottom < bar.getBoundingClientRect().bottom ? (heading instanceof HTMLInputElement ? heading.value : heading.textContent) : null);
      const link = document.querySelector<HTMLAnchorElement>("main [data-up]"), href = link?.getAttribute("href") ?? "", label = link?.dataset.up ?? "", at = window.location.pathname;
      setNamed(n => n?.path === at && n.href === href ? n : { path: at, href, label });
      // Shrink the tab bar while scrolling down, bring it back on any scroll up or at the top
      const delta = y - lastY.current;
      if (y < 40 || delta < -6) setMinimized(false);
      else if (delta > 6) setMinimized(true);
      if (Math.abs(delta) > 6 || y < 40) lastY.current = y;
    };
    const schedule = () => { if (!frame) frame = requestAnimationFrame(update); };
    lastY.current = window.scrollY;
    schedule();
    window.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", schedule);
    // Pages that load their content after the first paint move the title
    const observer = new MutationObserver(schedule);
    const main = document.querySelector("main");
    if (main) observer.observe(main, { childList: true, subtree: true });
    return () => {
      window.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", schedule);
      observer.disconnect();
      if (frame) cancelAnimationFrame(frame);
    };
  }, [path]);

  // Home-screen app and iPhone app only, as iOS gives a web page neither: swipe to the right to go back one level, from
  // anywhere as in iOS 26, and pull down at the top to refresh
  const parentHref = parent?.href;
  useEffect(() => {
    if (!standalone()) return;
    const main = document.querySelector<HTMLElement>("main");
    if (!main) return;
    // undecided: a finger is down, and hasn't moved enough to say what it does
    let mode: "undecided" | "back" | "pull" | null = null, edge = false, canBack = false, canPull = false;
    let startX = 0, startY = 0, startAt = 0, dx = 0, pulled = 0, rem = 16;
    let speed = 0, lastX = 0, lastAt = 0;   // px per ms, to the right
    const start = (e: TouchEvent) => {
      if (mode === "back") settle(false);   // a second finger
      mode = null;
      if (e.touches.length > 1 || document.querySelector("[role=dialog][data-state=open]")) return;   // a sheet is up: the page behind it stays
      const t = e.touches[0], target = e.target instanceof Element ? e.target : main;
      startX = lastX = t.clientX; startY = t.clientY; startAt = lastAt = e.timeStamp; dx = pulled = speed = 0;
      rem = parseFloat(getComputedStyle(document.documentElement).fontSize);
      edge = startX < 1.5 * rem;
      canBack = !!parentHref && (edge || (main.contains(target) && !movesSideways(target, main)));
      canPull = window.scrollY <= 0;
      mode = canBack || canPull ? "undecided" : null;
    };
    const move = (e: TouchEvent) => {
      if (!mode) return;
      const t = e.touches[0], dy = t.clientY - startY;
      dx = t.clientX - startX;
      if (mode === "undecided") {
        if (e.defaultPrevented || (!edge && e.timeStamp - startAt > 400)) canBack = false;   // something is being dragged, or was held first
        if (Math.hypot(dx, dy) < 6) return;
        mode = canBack && dx > Math.abs(dy) * (edge ? 0.6 : 1.2) ? "back" : canPull ? "pull" : null;
      }
      if (mode === "back") {
        if (e.cancelable) e.preventDefault();   // the page doesn't scroll along
        if (e.timeStamp > lastAt) speed = 0.6 * (t.clientX - lastX) / (e.timeStamp - lastAt) + 0.4 * speed;
        lastX = t.clientX; lastAt = e.timeStamp;
        main.style.transition = "none";
        main.style.translate = `${Math.max(dx, 0)}px 0`;
      } else if (mode === "pull") {
        pulled = dy > 0 && dy > Math.abs(dx) ? Math.min(dy / (6 * rem), 1) : 0;
        setPull(pulled);
      }
    };
    const settle = (back: boolean) => {
      main.style.transition = `translate ${back ? 0.2 : 0.3}s cubic-bezier(0.32, 0.72, 0, 1)`;
      main.style.translate = back ? "100% 0" : "0 0";
      if (back && parentHref) router.push(parentHref);
    };
    const end = (e: TouchEvent) => {
      if (mode === "back") {
        // Far enough, or a quick flick. Held still or moved back before letting go: it stays
        const flick = e.timeStamp - lastAt < 80 ? speed : 0;
        settle(e.type === "touchend" && flick > -0.2 && (dx > innerWidth * 0.33 || (flick > 0.3 && dx > 1.25 * rem)));
      } else if (mode === "pull") {
        setPull(0);
        if (e.type === "touchend" && pulled >= 1) {
          setRefreshing(true);
          router.refresh();
          dispatchEvent(new Event(PULL_REFRESH));
          setTimeout(() => setRefreshing(false), 800);
        }
      }
      mode = null;
    };
    document.addEventListener("touchstart", start, { passive: true });
    document.addEventListener("touchmove", move, { passive: false });
    document.addEventListener("touchend", end);
    document.addEventListener("touchcancel", end);
    return () => {
      document.removeEventListener("touchstart", start);
      document.removeEventListener("touchmove", move);
      document.removeEventListener("touchend", end);
      document.removeEventListener("touchcancel", end);
    };
  }, [parentHref, router]);

  return (
    <>
      <header data-mobile-bar data-scrolled={scrolled || undefined} className="mobile-bar">
        <div className="relative flex h-11 items-center px-2">
          {parent ? (
            <Link href={parent.href} prefetch={fetchWhole(parent.href)} className="press flex min-w-0 items-center gap-0.5 rounded-full py-1.5 pr-3 pl-1 text-[1.0625rem] text-brand">
              <ChevronLeft className="h-7 w-7 shrink-0" strokeWidth={2.25} />
              <span className={cn("truncate transition-opacity duration-200", title && "opacity-0")}>{parent.label}</span>
            </Link>
          ) : (
            <div className={cn("flex min-w-0 items-center gap-2 px-2 transition-opacity duration-200", title && "opacity-0")}>
              <BrandMark className="h-7 w-7" />
              <WebappBrandText />
            </div>
          )}
          <p
            aria-hidden={!title}
            className={cn(
              "pointer-events-none absolute inset-x-20 truncate text-center text-[1.0625rem] font-semibold transition-[opacity,translate] duration-200",
              title ? "opacity-100" : "translate-y-1 opacity-0"
            )}
          >
            {title}
          </p>
          {notices && !path.startsWith(NOTICES.href) && (
            <Link href={NOTICES.href} prefetch={fetchWhole(NOTICES.href)} aria-label={NOTICES.label} className="press relative ml-auto flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-foreground/80">
              <NOTICES.icon className="h-6 w-6" strokeWidth={1.75} />
              <NoticeCount className="absolute top-0.5 right-0" />
            </Link>
          )}
        </div>
        {(pull > 0 || refreshing) && (
          <div aria-hidden className="pull-indicator" style={{ opacity: refreshing ? 1 : pull }}>
            <Spinner className={cn("h-5 w-5 text-muted-foreground", !refreshing && pull < 1 && "[animation-play-state:paused]")} />
          </div>
        )}
      </header>

      <nav aria-label="Tabs" data-minimized={minimized || undefined} className="tab-bar">
        <div className="tab-bar-tabs glass">
          {tabs.map(t => {
            const active = t === (tabs.find(x => x.href === nav.path) ?? tab);
            return (
              <Link
                key={t.href}
                href={t.href}
                prefetch={fetchWhole(t.href)}
                aria-current={active ? "page" : undefined}
                aria-label={t.label}
                onClick={e => {
                  // A tap on the shrunken bar brings it back; tapping the tab you are on scrolls to the top
                  if (minimized) { e.preventDefault(); setMinimized(false); }
                  else if (active && path === t.href) { e.preventDefault(); window.scrollTo({ top: 0, behavior: "smooth" }); }
                  nav.press(t.href)(e);
                }}
                className={cn("tab-bar-item press", active ? "text-brand" : "text-foreground/80")}
              >
                <t.icon className="h-6 w-6 shrink-0" strokeWidth={active ? 2.25 : 1.75} />
                <span className="tab-bar-label">{t.label}</span>
              </Link>
            );
          })}
        </div>
        {onTalk && <button type="button" onClick={onTalk} aria-label="Talk to Tiberius" className="tab-bar-talk glass press"><Mic className="h-6 w-6" strokeWidth={1.75} /></button>}
      </nav>
    </>
  );
}
