import { create } from "zustand";
import type { CoreXUser } from "../contracts/auth";
import { setAccessToken } from "../api/http";

interface SessionState {
  user: CoreXUser | null;
  authenticated: boolean;
  establish: (token: string, user: CoreXUser) => void;
  clear: () => void;
}

export const useSession = create<SessionState>((set) => ({
  user: null,
  authenticated: false,
  establish: (token, user) => {
    setAccessToken(token);
    set({ user, authenticated: true });
  },
  clear: () => {
    setAccessToken(null);
    set({ user: null, authenticated: false });
  },
}));
