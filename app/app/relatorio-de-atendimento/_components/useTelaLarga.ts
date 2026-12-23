"use client";

import { useSyncExternalStore } from "react";

const CONSULTA = "(min-width: 1024px)";

function assinar(aviso: () => void) {
  if (typeof window === "undefined" || !window.matchMedia) return () => {};
  const mq = window.matchMedia(CONSULTA);
  mq.addEventListener("change", aviso);
  return () => mq.removeEventListener("change", aviso);
}

/** ≥1024px. No servidor (e sem matchMedia) vale `false`. */
export function useTelaLarga(): boolean {
  return useSyncExternalStore(
    assinar,
    () => (typeof window !== "undefined" && window.matchMedia ? window.matchMedia(CONSULTA).matches : false),
    () => false,
  );
}
