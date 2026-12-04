import { RouteCache, type RouteSnapshot } from "./route-cache";

const cache = new RouteCache();
// Dedicated worker; no DOM, audio or renderer dependencies.
self.addEventListener("message", (event: MessageEvent<RouteSnapshot>) => {
  self.postMessage(cache.update(event.data));
});
