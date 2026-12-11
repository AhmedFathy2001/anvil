'use client';

import { useEffect } from 'react';

/** The Discord proxy path that forwards to the media host (Developer Portal, Activities, URL Mappings). */
export const ACTIVITY_MEDIA_PREFIX = '/ext/media';

/**
 * Inside the Discord Activity (lib/discordActivity) the site is served from <app id>.discordsays.com,
 * and Discord's sandbox only lets a page load from that address (and Discord's own CDN). Uploaded
 * media lives on its own host, so there every link to it is pointed at a proxy path that Discord
 * forwards to that host. Anywhere else this does nothing.
 */
export default function ActivityMedia({ base }: { base: string | null }) {
  useEffect(() => {
    if (!base || !window.location.hostname.endsWith('.discordsays.com')) return;
    const from = base.replace(/\/+$/, '');
    const swap = (v: string | null) => (v && v.includes(from) ? v.split(from).join(ACTIVITY_MEDIA_PREFIX) : null);
    const fix = (el: Element) => {
      for (const attr of ['src', 'srcset', 'poster', 'href', 'style']) {
        const next = swap(el.getAttribute(attr));
        if (next != null) el.setAttribute(attr, next);
      }
    };
    const sweep = (root: ParentNode) => root.querySelectorAll('[src],[srcset],[poster],link[href],[style]').forEach(fix);
    sweep(document);
    const watch = new MutationObserver((changes) => {
      for (const c of changes) {
        if (c.type === 'attributes' && c.target instanceof Element) fix(c.target);
        c.addedNodes.forEach((n) => {
          if (n instanceof Element) {
            fix(n);
            sweep(n);
          }
        });
      }
    });
    watch.observe(document.documentElement, { subtree: true, childList: true, attributes: true, attributeFilter: ['src', 'srcset', 'poster', 'href', 'style'] });
    return () => watch.disconnect();
  }, [base]);
  return null;
}
