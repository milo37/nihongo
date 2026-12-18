import { resendDevicePush } from '@common/libs/devicePush'

// #1045: add to home screen. The service worker (public/sw.js) has no fetch
// handler on purpose: pages, files and API calls always go to the network, so
// nothing is cached offline and a new release shows on the next load. Its
// comments stay short since the file is served as written. Without a title,
// a push notification is headed by the app name; tapping one focuses this
// site's open window (focus while the click still allows it) or opens one. Only production builds
// register it: dev and test builds run the mock API worker at the same scope.
export const registerHomeScreenWorker = (): void => {
  if (!__NIHONGO_PRODUCTION_BUILD__ || !('serviceWorker' in navigator)) return
  // A failed registration only loses home screen install; the page still works.
  navigator.serviceWorker
    .register('/sw.js', { scope: '/', updateViaCache: 'none' })
    // #1515: puts this device's push subscription back on the server.
    .then(resendDevicePush)
    .catch(() => undefined)
}
