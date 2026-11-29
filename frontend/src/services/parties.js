// Parties this browser created. The host key for each lives in localStorage as host:<code>.
const KEY = 'host:rooms';

export function myParties() {
  try { return JSON.parse(localStorage.getItem(KEY) || '[]'); } catch { return []; }
}

export function rememberParty(code, hostToken, name) {
  localStorage.setItem(`host:${code}`, hostToken);
  localStorage.setItem('host:latest', code);
  const list = [{ code, name, at: Date.now() }, ...myParties().filter((p) => p.code !== code)].slice(0, 12);
  localStorage.setItem(KEY, JSON.stringify(list));
}
