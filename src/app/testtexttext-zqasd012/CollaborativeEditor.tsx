"use client";

import React, { useEffect, useRef, useState } from "react";
import Link from "next/link";
import * as Y from "yjs";
import type { MqttClient } from "mqtt";

const DOC_NAME = "testtexttext-zqasd012";
const TOPIC = `ashborn013/pages/${DOC_NAME}`;
const STORAGE_KEY = `ashborn013:${DOC_NAME}`;
const MQTT_URL = "wss://broker.emqx.io:8084/mqtt";

type Envelope =
  | { t: "p"; id: string }
  | { t: "u"; u: string }
  | { t: "s"; u: string };

function randomId() {
  return Math.random().toString(36).slice(2, 10);
}

function toBase64(bytes: Uint8Array) {
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function fromBase64(value: string) {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

export default function CollaborativeEditor() {
  const [text, setText] = useState("");
  const [status, setStatus] = useState<"connecting" | "online" | "offline">(
    "connecting"
  );
  const [peers, setPeers] = useState(1);
  const [copied, setCopied] = useState(false);

  const ydocRef = useRef<Y.Doc | null>(null);
  const ytextRef = useRef<Y.Text | null>(null);
  const clientRef = useRef<MqttClient | null>(null);
  const peerIdRef = useRef(randomId());
  const presenceRef = useRef<Record<string, number>>({});

  useEffect(() => {
    const ydoc = new Y.Doc();
    const ytext = ydoc.getText("content");
    ydocRef.current = ydoc;
    ytextRef.current = ytext;

    let disposed = false;
    let client: MqttClient | null = null;
    let lastStateSent = 0;
    let stateTimer: number | null = null;
    let storageTimer: number | null = null;

    const saveLocal = () => {
      try {
        localStorage.setItem(STORAGE_KEY, toBase64(Y.encodeStateAsUpdate(ydoc)));
      } catch {
        // Ignore storage failures (private mode, quota, etc.).
      }
    };

    const scheduleLocalSave = () => {
      if (storageTimer !== null) return;
      storageTimer = window.setTimeout(() => {
        storageTimer = null;
        saveLocal();
      }, 500);
    };

    try {
      const stored = localStorage.getItem(STORAGE_KEY);
      if (stored) Y.applyUpdate(ydoc, fromBase64(stored), "local-restore");
    } catch {
      // Ignore storage failures.
    }

    const activePeerCount = () => {
      const now = Date.now();
      const active = Object.entries(presenceRef.current).filter(
        ([, ts]) => now - ts < 15000
      );
      return Math.max(1, active.length);
    };

    const sendState = (force = false) => {
      const now = Date.now();
      if (!force && now - lastStateSent < 1500) return;
      if (!client || !client.connected) return;
      lastStateSent = now;
      const state = Y.encodeStateAsUpdate(ydoc);
      // Retained snapshot lets a later visitor recover the document even
      // when nobody else is currently online.
      client.publish(
        TOPIC,
        JSON.stringify({ t: "s", u: toBase64(state) } satisfies Envelope)
      );
    };

    const scheduleState = () => {
      if (stateTimer !== null) return;
      stateTimer = window.setTimeout(() => {
        stateTimer = null;
        sendState(true);
      }, 600);
    };

    const publishPresence = () => {
      if (!client || !client.connected) return;
      client.publish(
        TOPIC,
        JSON.stringify({ t: "p", id: peerIdRef.current } satisfies Envelope)
      );
      setPeers(activePeerCount());
    };

    const presenceTimer = window.setInterval(() => {
      if (!client || !client.connected) return;
      publishPresence();
      // Prune stale peers from the UI count.
      const now = Date.now();
      const kept: Record<string, number> = {};
      for (const [id, ts] of Object.entries(presenceRef.current)) {
        if (now - ts < 15000) kept[id] = ts;
      }
      presenceRef.current = kept;
      setPeers(activePeerCount());
    }, 5000);

    const syncText = () => setText(ytext.toString());
    ytext.observe(syncText);

    const init = async () => {
      const mqtt = await import("mqtt");
      if (disposed) return;

      client = mqtt.connect(MQTT_URL, {
        clientId: `ashborn_${randomId()}`,
        clean: true,
        reconnectPeriod: 3000,
        connectTimeout: 10000,
        keepalive: 30,
      });
      clientRef.current = client;

      client.on("connect", () => {
        if (disposed) return;
        setStatus("online");
        client?.subscribe(TOPIC, { qos: 0 });
        publishPresence();
        // Wait briefly for any retained snapshot before overwriting it.
        window.setTimeout(() => {
          if (!disposed) sendState(true);
        }, 1200);
      });

      client.on("reconnect", () => {
        if (!disposed) setStatus("connecting");
      });

      client.on("close", () => {
        if (!disposed) setStatus("offline");
      });

      client.on("error", () => {
        if (!disposed) setStatus("offline");
      });

      client.on("message", (_incomingTopic, payload) => {
        if (disposed) return;
        let message: Envelope;
        try {
          message = JSON.parse(payload.toString()) as Envelope;
        } catch {
          return;
        }

        if (message.t === "p") {
          if (message.id === peerIdRef.current) return;
          const isNew = !(message.id in presenceRef.current);
          presenceRef.current[message.id] = Date.now();
          setPeers(activePeerCount());
          // Help a newly seen peer catch up with our state.
          if (isNew) scheduleState();
          return;
        }

        if (message.t === "u" || message.t === "s") {
          try {
            const update = fromBase64(message.u);
            Y.applyUpdate(ydoc, update, "remote");
            scheduleState();
          } catch {
            // Ignore malformed updates.
          }
        }
      });

      ydoc.on("update", (update: Uint8Array, origin: unknown) => {
        if (origin !== "remote") {
          if (client?.connected) {
            client.publish(
              TOPIC,
              JSON.stringify({ t: "u", u: toBase64(update) } satisfies Envelope)
            );
          }
        }
        scheduleLocalSave();
        scheduleState();
      });
    };

    init().catch(() => {
      if (!disposed) setStatus("offline");
    });

    return () => {
      disposed = true;
      window.clearInterval(presenceTimer);
      if (stateTimer !== null) window.clearTimeout(stateTimer);
      if (storageTimer !== null) window.clearTimeout(storageTimer);
      saveLocal();
      ytext.unobserve(syncText);
      client?.end(true);
      clientRef.current = null;
      ydoc.destroy();
    };
  }, []);

  const handleChange = (event: React.ChangeEvent<HTMLTextAreaElement>) => {
    const next = event.target.value;
    setText(next);

    const ytext = ytextRef.current;
    if (!ytext) return;

    const prev = ytext.toString();
    if (next === prev) return;

    // Find the smallest changed region so concurrent remote edits are kept.
    let prefix = 0;
    const maxPrefix = Math.min(prev.length, next.length);
    while (prefix < maxPrefix && prev[prefix] === next[prefix]) prefix++;

    let suffix = 0;
    const maxSuffix = Math.min(prev.length - prefix, next.length - prefix);
    while (
      suffix < maxSuffix &&
      prev[prev.length - 1 - suffix] === next[next.length - 1 - suffix]
    ) {
      suffix++;
    }

    const deleteCount = prev.length - prefix - suffix;
    const insertText = next.slice(prefix, next.length - suffix);

    const doc = ydocRef.current;
    if (!doc) return;

    doc.transact(() => {
      if (deleteCount > 0) ytext.delete(prefix, deleteCount);
      if (insertText.length > 0) ytext.insert(prefix, insertText);
    }, "local");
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
    status === "online"
      ? "bg-emerald-500"
      : status === "connecting"
        ? "bg-amber-500"
        : "bg-rose-500";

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
            {status === "online"
              ? "Live"
              : status === "connecting"
                ? "Connecting…"
                : "Offline"}
          </span>
          <span className="text-zinc-700">|</span>
          <span>{peers} online</span>
          <button
            onClick={copyLink}
            className="ml-2 rounded-md border border-zinc-800 bg-zinc-900 px-2.5 py-1.5 text-zinc-300 hover:text-white hover:border-zinc-700 transition-colors"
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
            Changes sync in real time with everyone who has this link.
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
