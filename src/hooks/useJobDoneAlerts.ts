"use client";

import { JobDoneAlerts, type WatchedJob } from "@/lib/composer/jobAlerts";
import { fetchQuantumJobDetail } from "@/lib/quantum/client";
import { TERMINAL_JOB_STATUSES as TERMINAL, type JobDetail } from "@/types/job";
import { useQueries } from "@tanstack/react-query";
import { useEffect, useState } from "react";

// Sound and browser notification when a job submitted from the composer
// finishes while the tab is in the background (see lib/composer/jobAlerts.ts
// for when). Lives in the composer, not the run panel: the panel sits in a
// modal that closes, and its own polling pauses in a hidden tab, so this
// polls each watched job itself, in the background too, with the same query
// key as the run panel, the Compare cards and the Jobs page (shared cache).

let audio: AudioContext | null = null;

/**
 * Call from the click that submits a job. Asks for notification permission
 * the first time (no answer yet), and readies the sound: browsers only let a
 * page start audio after a user gesture, and the alert plays much later.
 */
export function primeJobAlerts(): void {
  try {
    if (typeof Notification !== "undefined" && Notification.permission === "default") {
      void Notification.requestPermission().catch(() => {});
    }
  } catch {
    // Not supported here: sound only.
  }
  try {
    audio ??= new AudioContext();
    if (audio.state === "suspended") void audio.resume().catch(() => {});
  } catch {
    audio = null;
  }
}

/** Two short rising tones, about a third of a second. */
function playChime(): void {
  if (!audio) return;
  try {
    const now = audio.currentTime;
    [880, 1320].forEach((freq, i) => {
      const osc = audio!.createOscillator();
      const gain = audio!.createGain();
      const start = now + i * 0.14;
      osc.type = "sine";
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.exponentialRampToValueAtTime(0.2, start + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.18);
      osc.connect(gain).connect(audio!.destination);
      osc.start(start);
      osc.stop(start + 0.2);
    });
  } catch {
    // No sound; the notification (if allowed) still shows.
  }
}

function showNotification(text: string): void {
  try {
    if (typeof Notification === "undefined" || Notification.permission !== "granted") return;
    const n = new Notification(text);
    n.onclick = () => {
      window.focus();
      n.close();
    };
  } catch {
    // Some mobile browsers only allow notifications from a service worker.
  }
}

export function useJobDoneAlerts() {
  const [alerts] = useState(() => new JobDoneAlerts());
  const [watched, setWatched] = useState<WatchedJob[]>([]);

  const details = useQueries({
    queries: watched.map((job) => ({
      queryKey: ["lr-job-detail", job.id],
      queryFn: () => fetchQuantumJobDetail(job.id),
      retry: 0,
      refetchInterval: (query: { state: { data?: JobDetail } }) => {
        const d = query.state.data;
        return d && (d.isInTerminalState || TERMINAL.has(d.status)) ? false : 3000;
      },
      refetchIntervalInBackground: true,
    })),
  });
  const statuses = details.map((d) => d.data?.status ?? "").join(",");

  useEffect(() => {
    const hidden = document.visibilityState === "hidden";
    statuses.split(",").forEach((status, i) => {
      const job = watched[i];
      if (!job) return;
      const text = alerts.update(job.id, status, hidden);
      if (text) {
        playChime();
        showNotification(text);
      }
    });
  }, [statuses, watched, alerts]);

  return {
    /** Start watching a job just submitted from the composer. */
    watch: (job: WatchedJob) => {
      alerts.watch(job);
      setWatched((prev) => [...prev.filter((j) => j.id !== job.id), job]);
    },
  };
}
