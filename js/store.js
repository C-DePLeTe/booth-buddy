// Keeps everything on the phone, so closing the page loses nothing.
const KEY = 'booth';

export const load = () => JSON.parse(localStorage.getItem(KEY));
export const save = state => localStorage.setItem(KEY, JSON.stringify(state));

/** Numbers every send of this phone, so the script can tell when an old one arrives late. */
export function nextSend() {
  const phone = localStorage.getItem('phone') ?? Math.random().toString(36).slice(2);
  const number = Number(localStorage.getItem('sends') ?? 0) + 1;
  localStorage.setItem('phone', phone);
  localStorage.setItem('sends', number);
  return { phone, number };
}

/** The script URL and the key. They are only ever kept here. */
export const loadLink = () => ({ url: localStorage.getItem('url') ?? '', key: localStorage.getItem('key') ?? '' });
export const saveLink = ({ url, key }) => {
  localStorage.setItem('url', url);
  localStorage.setItem('key', key);
};
