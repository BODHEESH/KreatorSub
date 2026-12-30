import { create } from 'zustand';

interface UiState {
  muted: boolean;
  setMuted: (m: boolean) => void;
  toast: { id: number; text: string } | null;
  say: (text: string) => void;
  /** Why we are asking a visitor to log in, or null. */
  loginFor: string | null;
  askLogin: (reason: string | null) => void;
}
export const useUi = create<UiState>((set) => ({
  muted: true, // browsers only allow muted autoplay until the person interacts
  setMuted: (muted) => set({ muted }),
  toast: null,
  say: (text) => set({ toast: { id: Date.now(), text } }),
  loginFor: null,
  askLogin: (loginFor) => set({ loginFor }),
}));
