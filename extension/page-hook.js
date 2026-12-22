// Runs in the page itself, where the extension's other script can't see network responses.
// When the site loads a play list, this passes along each play's details so personnel can be looked
// up and plays can be saved. When a collection is open, it also swaps the collection's plays into
// that list, so the site's own player runs them even when they come from different games.
(() => {
  'use strict';
  const OPEN = 'fk:open'; // sessionStorage: { id, gameId, back, plays }, written by content.js
  const GAME_PARAMS = new Set(['season', 'seasonType', 'weekSlug', 'gameId']);
  const parse = url => { try { return new URL(url, location.href); } catch { return null; } };
  const isList = url => !!parse(url)?.pathname.endsWith('/videos/filmroom/plays');
  const share = (data, swapped) => {
    if (Array.isArray(data?.plays)) window.postMessage({ filmKeys: 'plays', plays: data.plays, swapped }, location.origin);
  };

  // The open collection, if this request is for the page it was opened on, with no site filter added.
  // content.js decides when a collection is closed.
  function openCollection(url) {
    try {
      const open = JSON.parse(sessionStorage.getItem(OPEN));
      if (!open) return null;
      const params = parse(url).searchParams;
      if (open.plays?.length && params.get('gameId') === open.gameId && [...params].every(([k, v]) => !v || GAME_PARAMS.has(k))) return open;
    } catch {}
    return null;
  }

  function swapPlays(xhr, plays) {
    const proto = XMLHttpRequest.prototype;
    const real = name => Object.getOwnPropertyDescriptor(proto, name).get.call(xhr);
    const ready = () => xhr.readyState === 4 && xhr.status === 200;
    let text = null;
    const body = () => (text ??= JSON.stringify({ count: plays.length, plays }));
    Object.defineProperty(xhr, 'responseText', { configurable: true, get: () => ready() ? body() : real('responseText') });
    Object.defineProperty(xhr, 'response', {
      configurable: true,
      get: () => !ready() ? real('response') : xhr.responseType === 'json' ? JSON.parse(body()) : body(),
    });
  }

  const realFetch = window.fetch;
  window.fetch = function (...args) {
    const response = realFetch.apply(this, args);
    response.then(r => { if (r.ok && isList(r.url)) r.clone().json().then(d => share(d, false)).catch(() => {}); }, () => {});
    return response;
  };

  const realOpen = XMLHttpRequest.prototype.open;
  XMLHttpRequest.prototype.open = function (method, url, ...rest) {
    delete this.response; // in case this request object is being reused
    delete this.responseText;
    if (isList(url)) {
      const open = openCollection(url);
      if (open) swapPlays(this, open.plays);
      this.addEventListener('load', () => {
        try { share(this.responseType === 'json' ? this.response : JSON.parse(this.responseText), !!open); } catch {}
      }, { once: true });
    }
    return realOpen.call(this, method, url, ...rest);
  };
})();
