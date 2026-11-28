import { useMemo, type ReactNode } from "react";
import type { PhaseLayout } from "../../../lib/phaseLayout";
import { CanvasContext, useCanvas } from "../canvasContext";

/**
 * The layout switch's leaving subtree keeps reading the canvas context while it fades out, so it
 * would otherwise pick up the new layout mid-fade and morph into it instead of simply fading away.
 * This scope pins the layout to what the subtree was created with; everything else stays live, so
 * drags, ticks and selection changes still land in the leaving view until it's gone.
 */
export function CanvasLayoutScope({ layout, children }: { layout: PhaseLayout; children: ReactNode }) {
  const api = useCanvas();
  const value = useMemo(() => ({ ...api, layout }), [api, layout]);
  return <CanvasContext.Provider value={value}>{children}</CanvasContext.Provider>;
}

/**
 * One Unscheduled column's scope: a project's phase follows that project's rules, so the viewer
 * may edit some columns and only read others.
 */
export function CanvasColumnScope({ canEdit, children }: { canEdit: boolean; children: ReactNode }) {
  const api = useCanvas();
  const value = useMemo(() => (api.canEdit === canEdit ? api : { ...api, canEdit }), [api, canEdit]);
  return <CanvasContext.Provider value={value}>{children}</CanvasContext.Provider>;
}
