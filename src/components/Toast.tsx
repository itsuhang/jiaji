import { useEffect, useRef, useState } from "react";

export type ToastTone = "info" | "success" | "error";

interface ToastItem {
  id: number;
  message: string;
  tone: ToastTone;
}

let seq = 0;
let listener: ((item: ToastItem) => void) | null = null;

export function toast(message: string, tone: ToastTone = "info"): void {
  const item: ToastItem = { id: ++seq, message, tone };
  if (listener) listener(item);
  else if (typeof console !== "undefined") console.info(`[toast] ${message}`);
}

export function Toaster() {
  const [items, setItems] = useState<ToastItem[]>([]);
  const timers = useRef<number[]>([]);

  useEffect(() => {
    listener = (item) => {
      setItems((prev) => [...prev.slice(-2), item]);
      const timer = window.setTimeout(() => {
        setItems((prev) => prev.filter((t) => t.id !== item.id));
      }, item.tone === "error" ? 4200 : 2400);
      timers.current.push(timer);
    };
    return () => {
      listener = null;
      timers.current.forEach((t) => window.clearTimeout(t));
      timers.current = [];
    };
  }, []);

  return (
    <div className="toaster" role="status" aria-live="polite">
      {items.map((item) => (
        <div key={item.id} className={`toast toast-${item.tone}`}>
          {item.message}
        </div>
      ))}
    </div>
  );
}
