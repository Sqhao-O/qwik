import { event$ } from '@qwik.dev/core';
import { preloadRouteBundles } from './client-navigate';
import { prefetchRoute } from './prefetch-route';
import { getInterceptableHref, resolveLink } from './spa-init';
import { isSameOrigin, shouldPreload, toPath } from './utils';

const VISIBLE_LINK_PRIORITY = 0.5;
const INTENT_PRIORITY = 0.9;
const PLAIN_LINKS = 'a[href]:not([q\\:link])';

let prefetchedLinks = new WeakSet<Element>();
let intentLinks = new WeakSet<Element>();
let cleanupPrefetchObserver: (() => void) | undefined;

export const resetLinkPrefetchState = () => {
  prefetchedLinks = new WeakSet();
  intentLinks = new WeakSet();
};

export const refreshLinkPrefetchObserver = (manifestHash?: string) => {
  resetLinkPrefetchState();
  cleanupPrefetchObserver?.();
  cleanupPrefetchObserver = createLinkPrefetchObserver(manifestHash);
  if (isInterceptingLinks()) {
    markCurrentLinks(new URL(location.href));
  }
};

const isInterceptingLinks = () => !!document.querySelector('[data-q-intercept-links]');

// Lets plain links show the current page without rendering per location.
const markCurrentLinks = (current: URL) => {
  document.querySelectorAll('a[href]').forEach((link) => {
    const dest = resolveLink(link, current);
    if (dest?.origin === current.origin && dest.pathname === current.pathname) {
      link.setAttribute('aria-current', 'page');
    } else if (link.getAttribute('aria-current') === 'page') {
      link.removeAttribute('aria-current');
    }
  });
};

export const linkPrefetchInit = event$((_: Event, element: Element) => {
  const manifestHash =
    element.closest('[q\\:manifest-hash]')?.getAttribute('q:manifest-hash') || undefined;
  refreshLinkPrefetchObserver(manifestHash);
});

export const createLinkPrefetchObserver = (manifestHash?: string): (() => void) => {
  const anchors = Array.from(
    document.querySelectorAll<HTMLAnchorElement>('a[q\\:link][data-q-prefetch]')
  );
  const interceptLinks = isInterceptingLinks();
  if (interceptLinks) {
    const current = new URL(location.href);
    document.querySelectorAll<HTMLAnchorElement>(PLAIN_LINKS).forEach((link) => {
      if (getInterceptableHref(link, current)) {
        anchors.push(link);
      }
    });
  }

  // Like a Link's default `prefetchData="intent"`, for plain links.
  const prefetchOnIntent = (event: Event) => {
    const link = (event.target as Element | null)?.closest?.(PLAIN_LINKS);
    if (!link || intentLinks.has(link) || (navigator as any).connection?.saveData) {
      return;
    }
    const href = getInterceptableHref(link, new URL(location.href));
    if (href) {
      intentLinks.add(link);
      prefetchRoute(new URL(href), true, INTENT_PRIORITY, manifestHash);
    }
  };
  if (interceptLinks) {
    document.addEventListener('pointerover', prefetchOnIntent);
    document.addEventListener('focusin', prefetchOnIntent);
  }
  const removeIntentListeners = () => {
    document.removeEventListener('pointerover', prefetchOnIntent);
    document.removeEventListener('focusin', prefetchOnIntent);
  };

  const prefetchAnchor = (anchor: HTMLAnchorElement, observer?: IntersectionObserver) => {
    if (prefetchedLinks.has(anchor)) {
      return;
    }

    prefetchedLinks.add(anchor);
    observer?.unobserve(anchor);

    if ((navigator as any).connection?.saveData || !anchor.href) {
      return;
    }

    let url: URL;
    try {
      url = new URL(anchor.href);
    } catch {
      return;
    }

    const currentUrl = new URL(location.href);
    if (!isSameOrigin(url, currentUrl) || !shouldPreload(toPath(url), { url: currentUrl })) {
      return;
    }

    const mode = anchor.getAttribute('data-q-prefetch');
    if (mode === null) {
      // A plain link has no rendered route, so prefetchRoute resolves it.
      prefetchRoute(url, false, VISIBLE_LINK_PRIORITY);
      return;
    }
    const routeName = anchor.getAttribute('data-q-route');
    if (mode.includes('b') && routeName) {
      const newLayoutKeys = anchor.getAttribute('data-q-layouts')?.split(' ');
      preloadRouteBundles(routeName, VISIBLE_LINK_PRIORITY, newLayoutKeys);
    }
    if (mode.includes('d')) {
      prefetchRoute(url, true, 0.8, manifestHash, false);
    }
  };

  if (typeof IntersectionObserver === 'undefined') {
    anchors.forEach((anchor) => prefetchAnchor(anchor));
    return removeIntentListeners;
  }

  const observer = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      if (entry.isIntersecting) {
        prefetchAnchor(entry.target as HTMLAnchorElement, observer);
      }
    }
  });

  anchors.forEach((anchor) => observer.observe(anchor));

  return () => {
    observer.disconnect();
    removeIntentListeners();
  };
};
