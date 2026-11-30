import { lazy, Suspense } from "react";
import { BrowserRouter, Route, Routes } from "react-router-dom";
import { AppShell } from "./components/shell";
import { Empty, Skeleton, ToastProvider } from "./components/ui";
import { ThemeProvider } from "./lib/theme";
import Overview from "./pages/Overview";

const MapView = lazy(() => import("./pages/MapView"));
const Queue = lazy(() => import("./pages/Queue"));
const IssueDetail = lazy(() => import("./pages/IssueDetail"));
const Intake = lazy(() => import("./pages/Intake"));
const Models = lazy(() => import("./pages/Models"));
const Settings = lazy(() => import("./pages/Settings"));

const Loading = () => (
  <div className="page">
    <Skeleton h={26} w={240} />
    <Skeleton h={320} style={{ marginTop: 22 }} />
  </div>
);

export default function App() {
  return (
    <ThemeProvider>
      <ToastProvider>
        <BrowserRouter>
          <Suspense fallback={<Loading />}>
            <Routes>
              <Route element={<AppShell />}>
                <Route index element={<Overview />} />
                <Route path="map" element={<MapView />} />
                <Route path="issues" element={<Queue />} />
                <Route path="issues/:code" element={<IssueDetail />} />
                <Route path="intake" element={<Intake />} />
                <Route path="models" element={<Models />} />
                <Route path="settings" element={<Settings />} />
                <Route path="*" element={<div className="page"><Empty title="Page not found" /></div>} />
              </Route>
            </Routes>
          </Suspense>
        </BrowserRouter>
      </ToastProvider>
    </ThemeProvider>
  );
}
