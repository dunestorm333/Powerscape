import { create } from "zustand";
import type { Zoom } from "../lib/timelineScale";

export interface Toast {
  id: number;
  message: string;
  tone?: "info" | "error";
  action?: { label: string; onClick: () => void };
}

interface UiState {
  zoom: Zoom;
  setZoom: (zoom: Zoom) => void;
  createProjectOpen: boolean;
  setCreateProjectOpen: (open: boolean) => void;
  /** Animation delay order for projects shifted by the last move. */
  shiftOrder: Map<number, number>;
  setShiftOrder: (ids: number[]) => void;
  toasts: Toast[];
  toast: (toast: Omit<Toast, "id">) => void;
  dismissToast: (id: number) => void;
}

let nextToastId = 1;

export const useUiStore = create<UiState>((set, get) => ({
  zoom: "month",
  setZoom: (zoom) => set({ zoom }),
  createProjectOpen: false,
  setCreateProjectOpen: (createProjectOpen) => set({ createProjectOpen }),
  shiftOrder: new Map(),
  setShiftOrder: (ids) => {
    set({ shiftOrder: new Map(ids.map((id, i) => [id, i])) });
    setTimeout(() => set({ shiftOrder: new Map() }), 1500);
  },
  toasts: [],
  toast: (toast) => {
    const id = nextToastId++;
    set({ toasts: [...get().toasts, { ...toast, id }] });
    setTimeout(() => get().dismissToast(id), toast.action ? 8000 : 4000);
  },
  dismissToast: (id) => set({ toasts: get().toasts.filter((t) => t.id !== id) }),
}));
