type ScanState = { code: string; lastAt: number | null };
const empty = (): ScanState => ({ code: "", lastAt: null });

export function createScanner() {
  let state = empty();
  return {
    reset() {
      state = empty();
    },
    key(key: string, time: number) {
      const recent = state.lastAt !== null && time - state.lastAt < 30;
      if (key === "Enter") {
        const result = recent && state.code.length >= 6 ? state.code : null;
        state = empty();
        return result;
      }
      if (key === "Shift") return null;
      if (key.length !== 1 || /\s/u.test(key)) {
        state = empty();
        return null;
      }
      state = { code: recent ? (state.code + key).slice(-128) : key, lastAt: time };
      return null;
    },
  };
}
