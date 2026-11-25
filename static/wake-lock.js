(() => {
  let screenLock = null
  let requestPending = null

  const requestScreenLock = () => {
    if (!('wakeLock' in navigator) || document.visibilityState !== 'visible') return
    if (screenLock && !screenLock.released) return
    if (requestPending) return

    requestPending = navigator.wakeLock.request('screen')
      .then((lock) => {
        screenLock = lock
        lock.addEventListener('release', () => {
          if (screenLock === lock) screenLock = null
        })
      })
      .catch(() => {})
      .finally(() => {
        requestPending = null
      })
  }

  document.addEventListener('visibilitychange', requestScreenLock)
  window.addEventListener('pageshow', requestScreenLock)
  requestScreenLock()
})()
