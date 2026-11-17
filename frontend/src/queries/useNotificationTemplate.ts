import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { NotificationSettingsEdit } from "@powerscape/shared";
import { endpoints } from "../api/endpoints";
import { meQuery } from "./useAuth";

export const notificationTemplateKey = ["notification-template"] as const;

/** The workspace notification template (system admins). */
export function useNotificationTemplate(enabled = true) {
  return useQuery({ queryKey: notificationTemplateKey, queryFn: endpoints.notificationTemplate, enabled, staleTime: 60_000 });
}

export function useUpdateNotificationTemplate() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (edit: NotificationSettingsEdit) => endpoints.updateNotificationTemplate(edit),
    onSuccess: (template) => {
      qc.setQueryData(notificationTemplateKey, template);
      // Everyone's effective settings follow the template, the admin's own included.
      void qc.invalidateQueries({ queryKey: meQuery.queryKey });
    },
  });
}
