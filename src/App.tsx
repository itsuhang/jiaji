import { useEffect, useState } from "react";
import { Route, Switch, useLocation } from "wouter";
import { BottomNav } from "./components/BottomNav";
import { Icon } from "./components/Icon";
import { Toaster } from "./components/Toast";
import { resumeUnfinishedNotes } from "./lib/pipeline";
import { initStore } from "./lib/store";
import { HomePage } from "./pages/HomePage";
import { NotePage } from "./pages/NotePage";
import { RecordPage } from "./pages/RecordPage";
import { SettingsPage } from "./pages/SettingsPage";

const NAV_PATHS = ["/", "/record", "/settings"];

function ScrollToTop() {
  const [location] = useLocation();
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [location]);
  return null;
}

export function App() {
  const [ready, setReady] = useState(false);
  const [fatal, setFatal] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        await initStore();
        if (cancelled) return;
        setReady(true);
        resumeUnfinishedNotes();
      } catch (err) {
        if (!cancelled) setFatal(err instanceof Error ? err.message : "无法打开本地数据库");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  if (fatal) {
    return (
      <div className="boot-screen">
        <Icon name="alert" size={28} />
        <h1>无法打开本地存储</h1>
        <p>{fatal}</p>
        <p>请确认浏览器没有禁用 IndexedDB（无痕模式可能不可用）。</p>
      </div>
    );
  }

  if (!ready) {
    return (
      <div className="boot-screen">
        <Icon name="loader" size={28} />
        <p>正在打开家记…</p>
      </div>
    );
  }

  return (
    <>
      <ScrollToTop />
      <AppRoutes />
      <Toaster />
    </>
  );
}

function AppRoutes() {
  const [location] = useLocation();
  const showNav = NAV_PATHS.includes(location);
  return (
    <div className={`app-shell${showNav ? " has-nav" : ""}`}>
      <main className="app-main">
        <Switch>
          <Route path="/" component={HomePage} />
          <Route path="/record" component={RecordPage} />
          <Route path="/note/:id" component={NotePage} />
          <Route path="/settings" component={SettingsPage} />
          <Route>
            <div className="page">
              <div className="empty-soft">
                <Icon name="search" size={24} />
                <h3>页面不存在</h3>
                <p>回到首页看看吧。</p>
              </div>
            </div>
          </Route>
        </Switch>
      </main>
      {showNav && <BottomNav />}
    </div>
  );
}
