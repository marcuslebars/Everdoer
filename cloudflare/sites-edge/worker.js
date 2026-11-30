/**
 * Everdoer sites edge (docs/custom-domains.md). Runs on the everdoer.com zone for every proxied
 * hostname — in practice the businesses' own domains (Cloudflare for SaaS custom hostnames) plus
 * our CNAME target. Railway only knows our own hostnames, so a business domain is forwarded to the
 * app as /s/_domain with the domain in x-everdoer-site-host, signed with EDGE_KEY.
 *
 * Bindings (set by `npm run job:cloudflare-sites-setup`):
 *   ORIGIN      https://app.everdoer.com (our app)
 *   OWN_ZONE    everdoer.com — our own hostnames pass through untouched
 *   EDGE_KEY    secret shared with the app (SITES_EDGE_KEY)
 */
export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const host = url.hostname.toLowerCase();

    // Our own hostnames: never rewritten (if one is ever proxied, it behaves as before).
    if (host === env.OWN_ZONE || host.endsWith(`.${env.OWN_ZONE}`)) {
      if (host.startsWith("sites.") || host.startsWith("sites-origin.")) {
        return new Response("Everdoer sites", { status: 200, headers: { "content-type": "text/plain" } });
      }
      return fetch(request);
    }

    // Certificate validation (Cloudflare's HTTP DCV, at issue and every renewal) must reach
    // Cloudflare untouched: never redirect or forward these.
    if (url.pathname.startsWith("/.well-known/")) {
      return fetch(request);
    }
    if (url.protocol === "http:") {
      return Response.redirect(`https://${host}${url.pathname}${url.search}`, 301);
    }
    if (url.pathname === "/robots.txt") {
      return new Response(`User-agent: *\nAllow: /\nSitemap: https://${host}/sitemap.xml\n`, {
        headers: { "content-type": "text/plain", "cache-control": "public, max-age=3600" },
      });
    }
    // The home page, its service, town and owner pages (one path segment), its sitemap, and its
    // posts (/posts/<post> and /posts/feed.xml). The app itself is never served here.
    const page =
      url.pathname === "/"
        ? ""
        : (url.pathname.match(/^\/([a-z0-9-]{1,64}|sitemap\.xml|posts\/(?:[a-z0-9-]{1,64}|feed\.xml))\/?$/) || [])[1];
    // Any other address: the app may have a redirect or a page-not-found page for it. Obvious
    // probes (/wp-login.php, /.env…) and odd paths still go straight home without asking.
    const other =
      page === undefined && url.pathname.length <= 500 && /^\/[^?#]+$/.test(url.pathname) && !/(\.php|\.env|\.git|wp-|\/cgi-bin|\.asp|\.jsp)/i.test(url.pathname) ? url.pathname : null;
    if (page === undefined && other === null) {
      return Response.redirect(`https://${host}/${url.search}`, 301);
    }
    if (request.method !== "GET" && request.method !== "HEAD") {
      return new Response("Method not allowed", { status: 405, headers: { allow: "GET, HEAD" } });
    }

    const upstream = new URL(other !== null ? "/s/_domain/path.lookup" : page ? `/s/_domain/${page}` : "/s/_domain", env.ORIGIN);
    if (other !== null) upstream.search = `?p=${encodeURIComponent(other)}`;
    else upstream.search = url.search;
    const headers = new Headers({
      "x-everdoer-site-host": host,
      "x-everdoer-edge-key": env.EDGE_KEY,
      accept: request.headers.get("accept") ?? "text/html",
      "user-agent": request.headers.get("user-agent") ?? "",
    });
    const etag = request.headers.get("if-none-match");
    if (etag) headers.set("if-none-match", etag);
    const ip = request.headers.get("cf-connecting-ip");
    if (ip) headers.set("x-forwarded-for", ip);
    // Every business domain is the same upstream URL: never let a cache share it between them.
    // `cache: "no-store"` keeps the subrequest out of Cloudflare's cache entirely. (cf.cacheTtl: 0
    // did NOT: it cached the page as already stale, revalidated it on every visit, and swapped the
    // app's "private, no-cache" for the zone's 4-hour browser cache.)
    const res = await fetch(upstream, { method: request.method, headers, redirect: "manual", cache: "no-store" });
    // A path the site doesn't have (often an old site's page): send it home, as before, unless the
    // owner has their own page-not-found page (the app marks it).
    if ((page || other !== null) && page !== "sitemap.xml" && page !== "posts/feed.xml" && res.status === 404 && !res.headers.get("x-everdoer-not-found-page")) {
      return Response.redirect(`https://${host}/${url.search}`, 301);
    }
    // The owner's redirects come back as 301s to their own domain: pass them straight on.
    const out = new Response(res.body, res);
    out.headers.delete("x-everdoer-not-found-page");
    // The app's own caching rule, or "always check" if a response ever arrives without one.
    out.headers.set("cache-control", res.headers.get("cache-control") || "private, no-cache");
    out.headers.delete("set-cookie");
    out.headers.set("x-served-by", "everdoer-sites-edge");
    return out;
  },
};
