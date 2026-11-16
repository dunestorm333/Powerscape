import { useMutation } from "@tanstack/react-query";
import { endpoints } from "../api/endpoints";

/** Admin: check the mail setup with a test email to the admin's own address (Phase 6.23). */
export function useSendTestEmail() {
  return useMutation({ mutationFn: endpoints.sendTestEmail });
}