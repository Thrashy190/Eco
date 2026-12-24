// On a computer or a tablet: one bar floating over the page with going back, the places you chose, a search box that is
// always there, and your account. There is no sidebar: the page gets the width.
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Link, NavLink, useLocation, useNavigate } from "react-router";
import { username } from "../lib/api";
import { updateLook } from "../lib/desktop";
import { useRoomy } from "../lib/media";
import { activePlace, BESIDE_ACCOUNT, tabsFrom } from "../lib/nav";
import { cx } from "../lib/ui";
import { useShown } from "../stores/connect";
import { useUpdate } from "../stores/desktop";
import { setSettings, useSettings } from "../stores/settings";
import { useSearchText } from "../stores/ui";
import { UserAvatar } from "./Cover";
import { Icon } from "./Icon";
import { Logo } from "./Logo";
import { UpdateButton } from "./UpdateButton";

const HINTS = ["Search songs, artists, albums", "Search"];
const MOST_COMPACT = 4;

/**
 * Makes the bar fit its row: `data-fit` lists the steps taken ("1 2"), and the classes below drop something at each one.
 * It measures instead of using widths written down, because what has to fit changes: the tabs someone chose, the size of
 * the text, the font, and the desktop app's Update button.
 *   1: only the lit tab has a label · 2: no labels, no Forward, and no Search tab, since the search box is right there
 *   3: no logo when Home is a tab, and no deck button while the deck is open, which has its own
 *   4: everything closer together, and the tabs step aside while you type, or there would be no room to read it
 */
function fitBar(bar: HTMLElement): void {
  for (let step = 0; step <= MOST_COMPACT; step++) {
    bar.dataset.fit = Array.from({ length: step }, (_, i) => i + 1).join(" ");
    const end = bar.lastElementChild?.getBoundingClientRect().right ?? 0;
    if (end <= bar.getBoundingClientRect().right - parseFloat(getComputedStyle(bar).paddingRight) + 0.5) return;
  }
}

/** The longest hint that fits in the box: one cut in the middle of a word looks broken. */
function hintFor(box: HTMLInputElement): string {
  const style = getComputedStyle(box);
  const pen = document.createElement("canvas").getContext("2d");
  if (!pen) return "";
  pen.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
  const room = box.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
  return HINTS.find((hint) => pen.measureText(hint).width + 2 <= room) ?? "";
}

const plainButton = "tap size-9 flex-none grid place-items-center rounded-full text-muted hover:text-text hover:bg-ghost active:scale-[.94]";

export function TopBar() {
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const text = useSearchText((s) => s.text);
  const chosen = useSettings((s) => s.tabs);
  const deck = useSettings((s) => s.nowPanel);
  const roomy = useRoomy();
  const { song } = useShown();
  const input = useRef<HTMLInputElement>(null);
  const tabs = tabsFrom(chosen);
  const active = activePlace(tabs, pathname);
  const me = `/people/${encodeURIComponent(username())}`;
  const homeTab = tabs.some((place) => place.id === "home");

  const bar = useRef<HTMLElement>(null);
  const [hint, setHint] = useState(HINTS[0]);
  const textSize = useSettings((s) => s.textSize);
  const font = useSettings((s) => s.font);
  const update = useUpdate((s) => updateLook(s.status));
  const fit = useCallback(() => {
    if (!bar.current || !input.current) return;
    fitBar(bar.current);
    setHint(hintFor(input.current));
  }, []);

  // Before painting, so the bar is never seen overflowing: when its contents change, and when its width does
  const places = tabs.map((place) => place.id).join();
  useLayoutEffect(fit, [fit, places, active, deck, roomy, Boolean(song), update, textSize, font]);
  useEffect(() => {
    if (!bar.current || typeof ResizeObserver === "undefined") return;
    const watch = new ResizeObserver(fit);
    watch.observe(bar.current);
    document.fonts?.addEventListener("loadingdone", fit); // the letters' width changes when the font arrives
    return () => { watch.disconnect(); document.fonts?.removeEventListener("loadingdone", fit); };
  }, [fit]);

  // "/" jumps to the search box, as on most sites with one
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const typing = e.target instanceof HTMLElement && e.target.matches("input, textarea, select, [contenteditable]");
      if (e.key === "/" && !typing && !e.metaKey && !e.ctrlKey) { e.preventDefault(); input.current?.focus(); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return (
    <header ref={bar} className="group/bar relative z-20 flex-none flex items-center gap-1.5 data-[fit~=3]:gap-1 data-[fit~=4]:gap-0.5 h-14 pl-3 data-[fit~=3]:pl-2 pr-2 rounded-full bg-glass-strong backdrop-blur-2xl backdrop-saturate-150 shadow-[0_12px_32px_rgb(0_0_0/.22),inset_0_0_0_1px_var(--line)]">
      <Link to="/home" className={cx("flex-none flex items-center gap-2 pr-1.5", homeTab && "group-data-[fit~=3]/bar:hidden")} aria-label="Eco, home">
        <Logo size={30} />
        <span className="group-data-[fit~=1]/bar:hidden font-title font-bold text-[1.25rem] tracking-[-.03em]">Eco</span>
      </Link>
      <button type="button" className={plainButton} aria-label="Back" onClick={() => navigate(-1)}><Icon name="back" size={20} /></button>
      <button type="button" className={cx(plainButton, "group-data-[fit~=2]/bar:hidden")} aria-label="Forward" onClick={() => navigate(1)}><span className="inline-flex -scale-x-100"><Icon name="back" size={20} /></span></button>
      <nav className="flex-none flex items-center gap-0.5 mx-1 group-data-[fit~=3]/bar:mx-0 group-data-[fit~=4]/bar:group-has-[input:focus]/bar:hidden" aria-label="Main">
        {/* People and Settings sit at the end of this bar, beside your picture, which opens your profile */}
        {tabs.filter((place) => !BESIDE_ACCOUNT.has(place.id)).map((place) => (
          <NavLink key={place.id} to={place.to} end title={place.label} data-on={place.id === active || undefined}
            className={cx("tap flex-none flex items-center gap-2 h-10 px-3 group-data-[fit~=3]/bar:px-2.5 rounded-full font-semibold text-[.92rem] text-muted hover:text-text data-on:bg-text data-on:text-bg",
              place.id === "search" && "group-data-[fit~=2]/bar:hidden")}>
            <Icon name={place.icon} size={19} />
            <span className={cx(place.id === active ? "group-data-[fit~=2]/bar:hidden" : "group-data-[fit~=1]/bar:hidden")}>{place.label}</span>
          </NavLink>
        ))}
      </nav>
      <label className="relative flex-1 min-w-72 group-data-[fit~=1]/bar:min-w-32 group-data-[fit~=3]/bar:min-w-24 group-data-[fit~=4]/bar:min-w-10 flex items-center h-10 ml-1 group-data-[fit~=3]/bar:ml-0 text-muted">
        <span className="absolute left-3 pointer-events-none inline-flex"><Icon name="search" size={18} /></span>
        <input ref={input} type="search" placeholder={hint} aria-label="Search" autoComplete="off" value={text}
          className="peer w-full h-full pl-10 pr-10 group-data-[fit~=3]/bar:pr-2 rounded-full border border-transparent bg-ghost text-text outline-none transition-colors duration-150 focus:border-accent placeholder:text-muted [&::-webkit-search-cancel-button]:appearance-none"
          // Not on focus: the box gets focus back whenever a window or a dialog closes, and that must not change the page
          onClick={() => { if (pathname !== "/search") navigate("/search"); }}
          onChange={(e) => { useSearchText.setState({ text: e.target.value }); if (pathname !== "/search") navigate("/search"); }} />
        <kbd className="absolute right-3 hidden can-hover:block can-hover:group-data-[fit~=3]/bar:hidden peer-focus:hidden font-sans text-[.75rem] font-semibold text-muted px-1.5 rounded-md shadow-[inset_0_0_0_1px_var(--line)]">/</kbd>
      </label>
      {roomy && song && (
        <button type="button" className={cx(plainButton, deck && "text-accent group-data-[fit~=3]/bar:hidden")} aria-label="Show or hide the deck" title="Now playing" aria-pressed={deck} onClick={() => setSettings({ nowPanel: !deck })}>
          <Icon name="panel" size={20} />
        </button>
      )}
      <UpdateButton />
      <NavLink to="/people" title="People" aria-label="People" data-on={pathname === "/people" || (pathname.startsWith("/people/") && pathname !== me) || pathname.startsWith("/jam/") || undefined}
        className="tap flex-none size-10 grid place-items-center rounded-full text-muted hover:text-text hover:bg-ghost data-on:bg-text data-on:text-bg">
        <Icon name="people" size={20} />
      </NavLink>
      <NavLink to="/settings" title="Settings" aria-label="Settings" data-on={pathname === "/settings" || undefined}
        className="tap flex-none size-10 grid place-items-center rounded-full text-muted hover:text-text hover:bg-ghost data-on:bg-text data-on:text-bg">
        <Icon name="sliders" size={20} />
      </NavLink>
      <Link to={me} title="Your profile" aria-label="Your profile" data-on={pathname === me || undefined}
        className="tap flex-none size-10 grid place-items-center rounded-full overflow-hidden bg-ghost font-extrabold text-[.75rem] hover:bg-surface-3 data-on:shadow-[0_0_0_2px_var(--accent)]"><UserAvatar /></Link>
    </header>
  );
}
