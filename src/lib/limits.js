import { MAX_TASK_LENGTH, MAX_URL_LENGTH } from './constants';
import { isValidUrl } from './utils';

// How many characters a text must lose before it can be saved (0 = it fits).
// Counted the way it is saved: without the spaces around it.
export const charsOver = (text, max = MAX_TASK_LENGTH) => Math.max(0, text.trim().length - max);

// What the link box should do with the typed text: `url` is the address to
// save ('' = no link), `error` says why it can't be saved.
export const parseLink = (text) => {
  let url = text.trim();
  if (!url) return { url: '', error: null };
  if (!/^https?:\/\//i.test(url)) url = 'https://' + url.replace(/^(www\.)?/, '');
  // Chrome's URL parser lets spaces into the site name, so check that here
  const site = url.replace(/^https?:\/\//i, '').split(/[/?#]/)[0];
  if (/\s/.test(site) || !isValidUrl(url)) {
    return {
      url: null,
      error: 'That isn’t a web address, so it wasn’t saved. Try something like example.com.',
    };
  }
  if (url.length > MAX_URL_LENGTH) {
    return { url: null, error: 'That link is too long, so it wasn’t saved.' };
  }
  return { url, error: null };
};
