// Trage hier deine eigenen Client IDs ein, damit Freunde sie nicht selbst eingeben müssen.
// Client IDs sind nicht geheim – sie dürfen öffentlich im Repo stehen.
// (Werte aus den ⚙️ Einstellungen im Browser haben Vorrang.)
export const DEFAULTS = {
  spotifyClientId: "",
  googleClientId: "",
};

const KEY = "plconv.settings";

export function loadSettings() {
  let saved = {};
  try { saved = JSON.parse(localStorage.getItem(KEY)) || {}; } catch {}
  return {
    spotifyClientId: saved.spotifyClientId || DEFAULTS.spotifyClientId,
    googleClientId: saved.googleClientId || DEFAULTS.googleClientId,
  };
}

export function saveSettings(s) {
  localStorage.setItem(KEY, JSON.stringify(s));
}
