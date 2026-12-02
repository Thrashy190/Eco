// On a computer or a tablet: one bar floating over the page with going back, the places you chose, a search box that is
// always there, and your account. There is no sidebar: the page gets the width.
import { useEffect, useRef, useState } from "react";
import { Link, NavLink, useLocation, useNavigate } from "react-router";
import { username } from "../lib/api";
import { useRoomy } from "../lib/media";
import { activePlace, BESIDE_ACCOUNT, tabsFrom } from "../lib/nav";
import { cx } from "../lib/ui";
import { useShown } from "../stores/connect";
import { setSettings, useSettings } from "../stores/settings";
import { useSearchText } from "../stores/ui";
import { UserAvatar } from "./Cover";
import { Icon } from "./Icon";
import { Logo } from "./Logo";
import { UpdateButton } from "./UpdateButton";

const SEARCH_HINT = "Search songs, artists, albums";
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

  // The box says as much as fits: a placeholder cut in the middle of a word looks broken
  const [hint, setHint] = useState(SEARCH_HINT);
  useEffect(() => {
    const box = input.current;
    if (!box || typeof ResizeObserver === "undefined") return;
    const watch = new ResizeObserver(([entry]) => {
      const room = entry.contentRect.width;
      setHint(room >= 210 ? SEARCH_HINT : room >= 56 ? "Search" : "");
    });
    watch.observe(box);
    return () => watch.disconnect();
  }, []);

  // "/" jumps to the search box, as on most sites with one
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const typing = e.target instanceof HTMLElement && e.target.matches("input, textarea, select, [contenteditable]");
      if (e.key === "/" && !typing && !e.metaKey && !e.ctrlKey) { e.preventDefault(); input.current?.focus(); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // Everything follows the bar's own width, not the window's: with the deck open the bar is the window minus the deck,
  // which leaves it about 520 px beside a wide deck at 1100 px. Labels go first (below 960 px), then what the bar can do
  // without below 760 px: the lit tab's label, Forward, and the Search tab, since the search box is right there. Below
  // 600 px the logo goes when Home is a tab, and so does the deck's button while the deck is open: the deck has its own.
  return (
    <div className="@container/bar relative z-20 flex-none">
    <header className="relative flex-none flex items-center gap-1.5 @max-[600px]/bar:gap-1 h-14 pl-3 @max-[600px]/bar:pl-2 pr-2 rounded-full bg-glass-strong backdrop-blur-2xl backdrop-saturate-150 shadow-[0_12px_32px_rgb(0_0_0/.22),inset_0_0_0_1px_var(--line)]">
      <Link to="/home" className={cx("flex-none flex items-center gap-2 pr-1.5", homeTab && "@max-[600px]/bar:hidden")} aria-label="Eco, home">
        <Logo size={30} />
        <span className="hidden @min-[960px]/bar:inline font-title font-bold text-[1.25rem] tracking-[-.03em]">Eco</span>
      </Link>
      <button type="button" className={plainButton} aria-label="Back" onClick={() => navigate(-1)}><Icon name="back" size={20} /></button>
      <button type="button" className={cx(plainButton, "@max-[760px]/bar:hidden")} aria-label="Forward" onClick={() => navigate(1)}><span className="inline-flex -scale-x-100"><Icon name="back" size={20} /></span></button>
      <nav className="flex-none flex items-center gap-0.5 mx-1 @max-[600px]/bar:mx-0" aria-label="Main">
        {/* People and Settings sit at the end of this bar, beside your picture, which opens your profile */}
        {tabs.filter((place) => !BESIDE_ACCOUNT.has(place.id)).map((place) => (
          <NavLink key={place.id} to={place.to} end title={place.label} data-on={place.id === active || undefined}
            className={cx("tap flex-none flex items-center gap-2 h-10 px-3 @max-[600px]/bar:px-2.5 rounded-full font-semibold text-[.92rem] text-muted hover:text-text data-on:bg-text data-on:text-bg",
              place.id === "search" && "@max-[760px]/bar:hidden")}>
            <Icon name={place.icon} size={19} />
            <span className={cx(place.id === active ? "inline @max-[760px]/bar:hidden" : "hidden @min-[960px]/bar:inline")}>{place.label}</span>
          </NavLink>
        ))}
      </nav>
      <label className="relative flex-1 min-w-32 @max-[600px]/bar:min-w-10 flex items-center h-10 ml-1 @max-[600px]/bar:ml-0 text-muted">
        <span className="absolute left-3 pointer-events-none inline-flex"><Icon name="search" size={18} /></span>
        <input ref={input} type="search" placeholder={hint} aria-label="Search" autoComplete="off" value={text}
          className="peer w-full h-full pl-10 pr-10 @max-[600px]/bar:pr-2 rounded-full border border-transparent bg-ghost text-text outline-none transition-colors duration-150 focus:border-accent placeholder:text-muted [&::-webkit-search-cancel-button]:appearance-none"
          // Not on focus: the box gets focus back whenever a window or a dialog closes, and that must not change the page
          onClick={() => { if (pathname !== "/search") navigate("/search"); }}
          onChange={(e) => { useSearchText.setState({ text: e.target.value }); if (pathname !== "/search") navigate("/search"); }} />
        <kbd className="absolute right-3 hidden can-hover:block can-hover:@max-[600px]/bar:hidden peer-focus:hidden font-sans text-[.75rem] font-semibold text-muted px-1.5 rounded-md shadow-[inset_0_0_0_1px_var(--line)]">/</kbd>
      </label>
      {roomy && song && (
        <button type="button" className={cx(plainButton, deck && "text-accent @max-[600px]/bar:hidden")} aria-label="Show or hide the deck" title="Now playing" aria-pressed={deck} onClick={() => setSettings({ nowPanel: !deck })}>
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
    </div>
  );
}
