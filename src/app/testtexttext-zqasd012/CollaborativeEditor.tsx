"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";

const DOC_NAME = "testtexttext-zqasd012";
const KV_BUCKET = "PxtiRDRrZca5yYHwJPNTEh";
const KV_URL = `https://kvdb.io/${KV_BUCKET}/${DOC_NAME}`;
const POLL_INTERVAL_MS = 4000;
const SAVE_DEBOUNCE_MS = 800;

type SaveState = "loading" | "saved" | "saving" | "error";

export default function CollaborativeEditor() {
  const [text, setText] = useState("");
  const [saveState, setSaveState] = useState<SaveState>("loading");
  const [savedAt, setSavedAt] = useState<Date | null>(null);
  const [copied, setCopied] = useState(false);

  const textRef = useRef("");
  const loadedRef = useRef(false);
  const dirtyRef = useRef(false);
  const saveTimerRef = useRef<number | null>(null);
  const lastServerTextRef = useRef<string | null>(null);

  const fetchRemote = useCallback(async () => {
    try {
      const res = await fetch(`${KV_URL}?t=${Date.now()}`, {
        cache: "no-store",
      });
      if (!res.ok) return;
      const remote = await res.text();
      if (remote === lastServerTextRef.current || dirtyRef.current) return;
      lastServerTextRef.current = remote;
      textRef.current = remote;
      setText(remote);
    } catch {
      // Network hiccup; the next poll or save will retry.
    }
  }, []);

  useEffect(() => {
    let disposed = false;

    const load = async () => {
      try {
        const res = await fetch(`${KV_URL}?t=${Date.now()}`, {
          cache: "no-store",
        });
        const remote = res.ok ? await res.text() : "";
        if (disposed) return;
        lastServerTextRef.current = remote;
        textRef.current = remote;
        setText(remote);
        setSaveState("saved");
      } catch {
        if (!disposed) setSaveState("error");
      } finally {
        loadedRef.current = true;
      }
    };

    load();

    const poll = window.setInterval(async () => {
      if (disposed || !loadedRef.current || dirtyRef.current) return;
      await fetchRemote();
    }, POLL_INTERVAL_MS);

    return () => {
      disposed = true;
      window.clearInterval(poll);
      if (saveTimerRef.current !== null) window.clearTimeout(saveTimerRef.current);
    };
  }, [fetchRemote]);

  const save = useCallback(async (value: string) => {
    setSaveState("saving");
    try {
      const res = await fetch(KV_URL, {
        method: "PUT",
        headers: { "Content-Type": "text/plain; charset=utf-8" },
        body: value,
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      lastServerTextRef.current = value;
      dirtyRef.current = false;
      setSaveState("saved");
      setSavedAt(new Date());
    } catch {
      dirtyRef.current = true;
      setSaveState("error");
    }
  }, []);

  const scheduleSave = useCallback(
    (value: string) => {
      dirtyRef.current = true;
      setSaveState("saving");
      if (saveTimerRef.current !== null) window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = window.setTimeout(() => {
        saveTimerRef.current = null;
        void save(value);
      }, SAVE_DEBOUNCE_MS);
    },
    [save]
  );

  const handleChange = (event: React.ChangeEvent<HTMLTextAreaElement>) => {
    const value = event.target.value;
    textRef.current = value;
    setText(value);
    if (loadedRef.current) scheduleSave(value);
  };

  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(window.location.href);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  };

  const statusColor =
    saveState === "saved"
      ? "bg-emerald-500"
      : saveState === "saving" || saveState === "loading"
        ? "bg-amber-500"
        : "bg-rose-500";

  const statusLabel =
    saveState === "saved"
      ? savedAt
        ? "Saved"
        : "Loaded"
      : saveState === "saving"
        ? "Saving…"
        : saveState === "loading"
          ? "Loading…"
          : "Save failed";

  return (
    <main className="min-h-screen w-full bg-zinc-950 text-zinc-100 font-sans flex flex-col">
      <header className="w-full max-w-6xl mx-auto px-6 py-5 flex items-center justify-between gap-4">
        <Link
          href="/"
          className="text-sm font-medium text-zinc-400 hover:text-zinc-100 transition-colors"
        >
          ashborn013
        </Link>
        <div className="flex items-center gap-3 text-xs text-zinc-400">
          <span className="inline-flex items-center gap-1.5">
            <span className={`h-2 w-2 rounded-full ${statusColor}`} />
            {statusLabel}
          </span>
          <span className="text-zinc-700">|</span>
          <span className="hidden sm:inline text-zinc-500">
            {savedAt
              ? `Last saved ${savedAt.toLocaleTimeString()}`
              : "Shared document"}
          </span>
          <button
            onClick={copyLink}
            className="ml-1 rounded-md border border-zinc-800 bg-zinc-900 px-2.5 py-1.5 text-zinc-300 hover:text-white hover:border-zinc-700 transition-colors"
          >
            {copied ? "Copied!" : "Copy link"}
          </button>
        </div>
      </header>

      <section className="flex-1 w-full max-w-6xl mx-auto px-6 pb-6 flex flex-col">
        <div className="mb-3 flex items-baseline justify-between gap-4">
          <h1 className="text-lg font-semibold tracking-tight text-zinc-200">
            Shared text
          </h1>
          <p className="text-xs text-zinc-500">
            Edits are saved to the shared document and picked up by others.
          </p>
        </div>

        <textarea
          value={text}
          onChange={handleChange}
          spellCheck={false}
          placeholder="Start typing…"
          aria-label="Shared text"
          className="flex-1 w-full min-h-[60vh] resize-none rounded-xl border border-zinc-800 bg-zinc-900/60 p-5 font-mono text-sm leading-relaxed text-zinc-100 placeholder:text-zinc-600 outline-none focus:border-zinc-700 focus:ring-2 focus:ring-zinc-800"
        />
      </section>
    </main>
  );
}
