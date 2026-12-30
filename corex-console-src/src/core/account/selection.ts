import { create } from "zustand";

interface AccountSelectionState {
  selectedAccountId: string | null;
  selectAccount: (accountId: string | null) => void;
}

export const useAccountSelection = create<AccountSelectionState>((set) => ({
  selectedAccountId: null,
  selectAccount: (selectedAccountId) => set({ selectedAccountId }),
}));
