import { MutationCache, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { RouterProvider } from "@tanstack/react-router";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { ApiError } from "./api/client";
import { invalidateActivity } from "./queries/useActivity";
import { meQuery } from "./queries/useAuth";
import { invalidateMentionCandidates } from "./queries/useComments";
import { createAppRouter } from "./router";
import "./styles/index.css";

const queryClient: QueryClient = new QueryClient({
  // Any write (or undo) can add an activity entry, and can change who a task's comments can mention
  // (members, subscribers, owners): refresh the open activity logs and mention pickers after each one.
  mutationCache: new MutationCache({
    onSettled: () => {
      void invalidateActivity(queryClient);
      void invalidateMentionCandidates(queryClient);
    },
  }),
  defaultOptions: {
    queries: {
      staleTime: 15_000,
      retry: (count, err) => !(err instanceof ApiError && err.status < 500) && count < 2,
    },
  },
});

const router = createAppRouter(queryClient);

// A 401 anywhere means the session ended (logout elsewhere, expiry, deactivation).
queryClient.getQueryCache().subscribe((event) => {
  const err = event.query.state.error;
  if (event.type === "updated" && err instanceof ApiError && err.status === 401 && event.query.queryKey[0] !== "me") {
    queryClient.setQueryData(meQuery.queryKey, null);
    void router.navigate({ to: "/login" });
  }
});

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  </StrictMode>,
);
