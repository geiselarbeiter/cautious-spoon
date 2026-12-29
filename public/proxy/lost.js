window.parent.postMessage({ simadaLost: true, controlled: Boolean(navigator.serviceWorker?.controller) }, location.origin);
