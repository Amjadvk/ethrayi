import { motion } from "motion/react";
import { useEffect, useState } from "react";
import { BrowserRouter, NavLink, Route, Routes, useLocation, useNavigate } from "react-router-dom";
import { api, ApiError, signedOutEvent, type Me } from "./api";
import { Icon } from "./components/ui";
import { CompletedSplit } from "./screens/CompletedSplit";
import { Awards } from "./screens/Awards";
import { History } from "./screens/History";
import { Home } from "./screens/Home";
import { introKey, Onboarding, SKIPPED_NAME_KEY } from "./screens/Onboarding";
import { PeopleHub } from "./screens/PeopleHub";
import { SignIn } from "./screens/SignIn";
import { SplitFlow } from "./screens/SplitFlow";
import { PendingProvider } from "./pending";
import { StoreProvider, useStore } from "./store";
import { VoiceProvider } from "./voiceInput";

const ME_KEY = "ethrayi.me";

/** The sign-in callback reports failures as ?auth_error=…; read it once and tidy the URL. */
function takeAuthError(): string | null {
  const params = new URLSearchParams(location.search);
  const error = params.get("auth_error");
  if (error) history.replaceState(null, "", location.pathname);
  return error;
}

export function App() {
  const [me, setMe] = useState<Me | null | undefined>(undefined);
  const [authError] = useState(takeAuthError);

  useEffect(() => {
    api<Me>("/api/me")
      .then((m) => { setMe(m); try { localStorage.setItem(ME_KEY, JSON.stringify(m)); } catch { /* private mode */ } })
      .catch((e: ApiError) => {
        // No signal: carry on as the last signed-in account, so bills can still be saved to read later.
        if (e.code === "offline") {
          try { const cached = localStorage.getItem(ME_KEY); if (cached) { setMe(JSON.parse(cached) as Me); return; } } catch { /* ignore */ }
        }
        setMe(null);
      });
    // Signing out forgets this account's copies, so the next person on this phone never sees them.
    const forget = () => {
      try { for (const key of Object.keys(localStorage)) if (key === ME_KEY || key.startsWith("ethrayi.cache.")) localStorage.removeItem(key); } catch { /* ignore */ }
    };
    window.addEventListener(signedOutEvent, forget);
    const signedOut = () => setMe(null);
    window.addEventListener(signedOutEvent, signedOut);
    return () => { window.removeEventListener(signedOutEvent, signedOut); window.removeEventListener(signedOutEvent, forget); };
  }, []);

  if (me === undefined) return <Loading />;
  if (me === null) return <SignIn error={authError} />;
  return (
    <StoreProvider me={me}>
      <PendingProvider>
        <VoiceProvider><BrowserRouter><Shell /></BrowserRouter></VoiceProvider>
      </PendingProvider>
    </StoreProvider>
  );
}

function Shell() {
  const store = useStore();
  const [skipped, setSkipped] = useState(() => { try { return localStorage.getItem(SKIPPED_NAME_KEY) === "1"; } catch { return false; } });
  const [introSeen, setIntroSeen] = useState(() => { try { return localStorage.getItem(introKey(store.me.account)) === "1"; } catch { return false; } });
  if (!store.ready) return <Loading />;
  const askName = !store.you && !store.me.mePersonId && !skipped;
  const showIntro = store.me.storage === "device" && !introSeen;
  if (askName || showIntro) return <Onboarding askName={askName} showIntro={showIntro} onDone={() => { setSkipped(true); setIntroSeen(true); }} />;
  return (
    <>
      <Routes>
        <Route path="/" element={<Home />} />
        <Route path="/split" element={<SplitFlow />} />
        <Route path="/history" element={<History />} />
        <Route path="/history/:id" element={<CompletedSplit />} />
        <Route path="/people" element={<PeopleHub />} />
        <Route path="/awards" element={<Awards />} />
        <Route path="*" element={<Home />} />
      </Routes>
      <TabBar />
    </>
  );
}

const Loading = () => <div className="onboard"><span className="spinner center-self" /></div>;

const TABS = [
  { to: "/", label: "Home", icon: "home" },
  { to: "/history", label: "History", icon: "history" },
  { to: "/people", label: "People", icon: "people" },
  { to: "/awards", label: "Awards", icon: "trophy" },
] as const;

/** Four tabs with Scan raised in the middle, always one tap away. */
function TabBar() {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  if (pathname === "/split" || pathname.startsWith("/history/")) return null;
  const tab = (t: (typeof TABS)[number]) => {
    const active = t.to === "/" ? pathname === "/" : pathname.startsWith(t.to);
    return (
      <NavLink key={t.to} to={t.to} end={t.to === "/"}>
        <Icon name={t.icon} weight={active ? "fill" : "regular"} />{t.label}
        {active && <motion.span layoutId="tab-dot" className="tab-dot" transition={{ type: "spring", stiffness: 500, damping: 38 }} />}
      </NavLink>
    );
  };
  return (
    <nav className="tabbar" aria-label="Main">
      {tab(TABS[0])}{tab(TABS[1])}
      {/* Opening the camera belongs to Home, which starts it straight away when asked. */}
      <button type="button" className="scan-fab" aria-label="Scan a bill" onClick={() => navigate("/?scan=1")}><Icon name="camera" weight="fill" /></button>
      {tab(TABS[2])}{tab(TABS[3])}
    </nav>
  );
}
