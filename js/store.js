// Keeps everything on the phone, so closing the page loses nothing.
const KEY = 'booth';

export const load = () => JSON.parse(localStorage.getItem(KEY));
export const save = state => localStorage.setItem(KEY, JSON.stringify(state));

/** The script URL and the key. They are only ever kept here. */
export const loadLink = () => ({ url: localStorage.getItem('url') ?? '', key: localStorage.getItem('key') ?? '' });
export const saveLink = ({ url, key }) => {
  localStorage.setItem('url', url);
  localStorage.setItem('key', key);
};
