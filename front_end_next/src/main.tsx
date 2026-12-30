import React, { useEffect, useMemo } from "react";
import ReactDOM from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BrowserRouter } from "react-router-dom";
import App from "./app/App";
import { useSession } from "./core/auth/session";
import "./core/theme/theme";
import "./index.css";

function createQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: 15_000,
        gcTime: 5 * 60_000,
        retry: 1,
        refetchOnWindowFocus: false,
      },
      mutations: { retry: 0 },
    },
  });
}

function IdentityScopedProviders() {
  const userId = useSession((state) => state.user?.id ?? null);
  const authenticated = useSession((state) => state.authenticated);
  const identityKey = authenticated && userId ? userId : "anonymous";
  const queryClient = useMemo(createQueryClient, [identityKey]);

  useEffect(() => () => {
    // Late responses from a previous identity can only write to its detached cache.
    queryClient.clear();
  }, [queryClient]);

  return (
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <App />
      </BrowserRouter>
    </QueryClientProvider>
  );
}

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <IdentityScopedProviders />
  </React.StrictMode>,
);
