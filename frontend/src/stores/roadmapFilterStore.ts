import { create } from "zustand";
import { NO_ROADMAP_FILTERS, type RoadmapFilterState } from "../lib/roadmapFilters";

interface RoadmapFilterStore {
  filters: RoadmapFilterState;
  setFilters: (filters: RoadmapFilterState) => void;
}

/** The roadmap's filter selections. They live for the session (in memory, so they survive leaving the roadmap but not a reload). */
export const useRoadmapFilters = create<RoadmapFilterStore>((set) => ({
  filters: NO_ROADMAP_FILTERS,
  setFilters: (filters) => set({ filters }),
}));
