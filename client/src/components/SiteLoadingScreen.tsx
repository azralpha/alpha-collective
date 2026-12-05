import { useEffect, useState } from "react";
import { useIsFetching } from "@tanstack/react-query";

const MINIMUM_BOOT_DURATION_MS = 450;
const COMPLETE_HOLD_DURATION_MS = 320;
const MAX_LOADING_OVERLAY_MS = 8_000;

export default function SiteLoadingScreen() {
  const initialFetchCount = useIsFetching({
    predicate: query => query.state.data === undefined,
  });
  const [booting, setBooting] = useState(true);
  const [visible, setVisible] = useState(true);
  const [progress, setProgress] = useState(0);
  const isLoading = booting || initialFetchCount > 0;

  useEffect(() => {
    const timer = window.setTimeout(() => setBooting(false), MINIMUM_BOOT_DURATION_MS);
    return () => window.clearTimeout(timer);
  }, []);

  useEffect(() => {
    if (!isLoading) {
      setProgress(100);
      const timer = window.setTimeout(() => setVisible(false), COMPLETE_HOLD_DURATION_MS);
      return () => window.clearTimeout(timer);
    }

    setVisible(true);
    setProgress(current => (current >= 95 ? 0 : current));
    const timer = window.setInterval(() => {
      setProgress(current => Math.min(95, current + Math.max(1, Math.ceil((95 - current) * 0.055))));
    }, 70);
    const safetyTimer = window.setTimeout(() => {
      setProgress(100);
      setVisible(false);
    }, MAX_LOADING_OVERLAY_MS);
    return () => {
      window.clearInterval(timer);
      window.clearTimeout(safetyTimer);
    };
  }, [isLoading]);

  if (!visible) return null;

  return (
    <div className="site-loading-screen" role="status" aria-live="polite" aria-label="Loading your Alpha Market dashboard">
      <section className="site-loading-card">
        <h1>Alpha Market</h1>
        <p className="site-loading-subtitle">Loading your Alpha Market dashboard<span aria-hidden="true">…</span></p>
        <div className="site-loading-spinner" aria-hidden="true">
          <img src="/brand/alpha-market-logo.jpg?v=6447069" alt="" />
        </div>
        <div
          className="site-loading-progress-track"
          role="progressbar"
          aria-label="Loading progress"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={progress}
        >
          <span className="site-loading-progress-fill" style={{ width: `${progress}%` }} />
        </div>
        <p className="site-loading-percentage" aria-live="off">{progress}%</p>
      </section>
    </div>
  );
}
